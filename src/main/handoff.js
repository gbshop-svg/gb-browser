// Transfert de profil complet (canal B) : GB Browser ↔ GB Browser via GB SHOP relais chiffré.
// v2.9.60 (22/12) : ajout gzip du plaintext + upload/download chunked (5 MB) pour passer Cloudflare Tunnel.
//
// Crypto :
//   • X25519 ECDH pour l'échange de clés (clés privées ne quittent jamais l'appareil)
//   • HKDF-SHA256 pour dériver la clé AES-256 depuis le secret partagé
//   • AES-256-GCM pour chiffrer le blob (authentifié : toute modification détectée au déchiffrement)
//   • Code de vérification : 4 chiffres dérivés du secret partagé, affichés sur les deux appareils
//
// Transport : plaintext gzippé AVANT chiffrement (gain 50-70% sur un profil Chromium : SQLite+JSON).
//             Upload chunked en morceaux de 5 MB pour passer sous les limites de reverse-proxy
//             (Cloudflare Tunnel notamment : ~100 MB par requête).

const https = require('https');
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const zlib = require('zlib');

// ── Configuration (injecté par index.js) ─────────────────────────────────────────────
let cfg = null;
let waitingState = null;           // { handoffId, privateKey, publicKey, expiresAt } quand on attend un transfert
let activeTransfers = new Map();    // handoffId → { profileId, privateKey, sharedSecret } quand on envoie

const CHUNK_SIZE = 5 * 1024 * 1024; // 5 MB — safe sous toutes les limites de reverse-proxy courantes

function configure({ store, save, log, request, readSourceCookies, importCookiesForProfile }) {
  cfg = { store, save, log, request, readSourceCookies, importCookiesForProfile };
}
function getStore() { return cfg.store; }
function logInfo(m) { cfg.log(m, 'info'); }
function logWarn(m) { cfg.log(m, 'warn'); }
function logError(m) { cfg.log(m, 'error'); }

// ── Primitives crypto ────────────────────────────────────────────────────────────────

/** Génère une paire de clés X25519. */
function generateKeyPair() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('x25519');
  return {
    privateKey,
    publicKey,
    publicKeyB64: publicKey.export({ type: 'spki', format: 'der' }).slice(-32).toString('base64url'),
    publicKeyRaw: publicKey.export({ type: 'spki', format: 'der' }).slice(-32),
  };
}

/** Importe une clé publique X25519 depuis 32 octets bruts. */
function importPublicKey(rawBytes) {
  // X25519 SPKI prefix (12 octets) + 32 octets de pubkey
  const spkiPrefix = Buffer.from('302a300506032b656e032100', 'hex');
  const spki = Buffer.concat([spkiPrefix, rawBytes]);
  return crypto.createPublicKey({ key: spki, format: 'der', type: 'spki' });
}

/** Calcule le secret ECDH partagé (32 octets). */
function computeSharedSecret(privateKey, otherPublicKey) {
  return crypto.diffieHellman({ privateKey, publicKey: otherPublicKey });
}

/** Dérive la clé AES-256 et le code de vérification du secret partagé via HKDF-SHA256. */
function deriveKeys(sharedSecret) {
  // HKDF : expand sur 36 octets = 32 pour AES-256 + 4 pour verif_code
  const info = Buffer.from('gb-handoff-v1');
  const salt = Buffer.alloc(32, 0);
  const derived = Buffer.from(crypto.hkdfSync('sha256', sharedSecret, salt, info, 36));
  const aesKey = derived.slice(0, 32);
  // 4 octets en chiffres : lire comme uint32 BE, modulo 10000, zero-pad
  const codeNum = derived.readUInt32BE(32) % 10000;
  const verifCode = String(codeNum).padStart(4, '0');
  return { aesKey, verifCode };
}

/** Chiffre un blob avec AES-256-GCM. Retourne nonce||ciphertext||authTag (buffer). */
function encryptBlob(aesKey, plaintext) {
  const nonce = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', aesKey, nonce);
  const ct1 = cipher.update(plaintext);
  const ct2 = cipher.final();
  const tag = cipher.getAuthTag();
  return Buffer.concat([nonce, ct1, ct2, tag]);
}

/** Déchiffre un blob AES-256-GCM. Throw si l'authentification échoue (tamper détecté). */
function decryptBlob(aesKey, packed) {
  if (packed.length < 12 + 16) throw new Error('ciphertext trop court');
  const nonce = packed.slice(0, 12);
  const tag = packed.slice(packed.length - 16);
  const ct = packed.slice(12, packed.length - 16);
  const decipher = crypto.createDecipheriv('aes-256-gcm', aesKey, nonce);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ct), decipher.final()]);
}

// ── Packaging du dossier Chromium ────────────────────────────────────────────────────
// On empaquette en TAR (format propriétaire minimal, pas de dépendance externe). Chaque entrée :
//   [4 octets pathLen BE][path UTF-8][8 octets fileSize BE][file bytes]
// Terminé par une entrée pathLen=0. Simple, auto-descriptif, streamable.

const SKIP_DIRS = new Set([
  'Cache', 'Code Cache', 'GPUCache', 'Service Worker',
  'ShaderCache', 'GrShaderCache', 'blob_storage',
  'Session Storage', 'IndexedDB',  // trop gros, régénéré au besoin
]);

function* walkDir(root) {
  const stack = [''];
  while (stack.length) {
    const rel = stack.pop();
    const abs = path.join(root, rel);
    let entries;
    try { entries = fs.readdirSync(abs, { withFileTypes: true }); } catch { continue; }
    for (const ent of entries) {
      const relChild = rel ? rel + '/' + ent.name : ent.name;
      if (ent.isDirectory()) {
        if (SKIP_DIRS.has(ent.name)) continue;
        stack.push(relChild);
      } else if (ent.isFile()) {
        yield relChild;
      }
    }
  }
}

function packDir(root) {
  const parts = [];
  for (const rel of walkDir(root)) {
    try {
      const data = fs.readFileSync(path.join(root, rel));
      const pathBuf = Buffer.from(rel, 'utf8');
      const pathLen = Buffer.alloc(4); pathLen.writeUInt32BE(pathBuf.length, 0);
      const fileLen = Buffer.alloc(8); fileLen.writeBigUInt64BE(BigInt(data.length), 0);
      parts.push(pathLen, pathBuf, fileLen, data);
    } catch { /* fichier verrouillé ou disparu entre readdir et readFile : on passe */ }
  }
  const terminator = Buffer.alloc(4); // pathLen=0
  parts.push(terminator);
  return Buffer.concat(parts);
}

function unpackDir(root, blob) {
  fs.mkdirSync(root, { recursive: true });
  let off = 0;
  while (off < blob.length - 4) {
    const pathLen = blob.readUInt32BE(off); off += 4;
    if (pathLen === 0) break;
    const relPath = blob.slice(off, off + pathLen).toString('utf8'); off += pathLen;
    const fileLen = Number(blob.readBigUInt64BE(off)); off += 8;
    const data = blob.slice(off, off + fileLen); off += fileLen;
    const abs = path.join(root, relPath);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, data);
  }
}

// ── Packaging complet du profil (dir + proxy + metadata) ─────────────────────────────
//
// Format v1 (non compressé) : [4 octets metaLen BE][metaJSON][tarBuf]
// Format v2 (gzippé) :        'GBP2' (4 octets magic) + gzip([4 octets metaLen BE][metaJSON][tarBuf])
//
// v2 réduit typiquement le ciphertext final de 50-70 % (SQLite, JSON, LevelDB sont très compressibles).

const PACK_V2_MAGIC = Buffer.from('GBP2', 'ascii');
const PACK_V3_MAGIC = Buffer.from('GBP3', 'ascii'); // bundle multi-profils

const PROFILE_SYNC_FIELDS = [
  'name', 'notes', 'tags', 'dotbAccountId', 'dotbAccountLabel',
  'status', 'startUrl', 'keepAlive', 'dotbAuto', 'autoWarm',
];

/** Prend un profil local et retourne le plaintext à chiffrer : magic + gzip(metadata + dir).
 *  v3 (22/12 pm) : les cookies du profil source sont déchiffrés via readSourceCookies (Brave headless
 *  avec extension cookie-reader) et stockés en clair dans les métadonnées. À la réception,
 *  la cible les ré-injecte via CDP Storage.setCookies → Chromium les re-chiffre avec sa clé locale
 *  (DPAPI Windows / Keychain Linux). Résultat : la session Google / Vinted reste active après transfert. */
async function packProfile(p) {
  const meta = { version: 2, proxy: p.proxy || '', fields: {} };
  for (const k of PROFILE_SYNC_FIELDS) if (p[k] !== undefined) meta.fields[k] = p[k];

  // Déchiffre les cookies via Brave (si disponible) — permet au Windows de ré-injecter avec sa propre clé
  if (cfg.readSourceCookies && fs.existsSync(p.dir)) {
    try {
      logInfo('Handoff : relecture des cookies déchiffrés via Brave headless…');
      const cookies = await cfg.readSourceCookies(p.dir, 'Default');
      if (Array.isArray(cookies) && cookies.length) {
        meta.cookies = cookies;
        const vinted = cookies.filter((c) => /(^|\.)vinted\./.test(c.domain)).length;
        const google = cookies.filter((c) => /(^|\.)google\./.test(c.domain)).length;
        logInfo(`Handoff : ${cookies.length} cookies capturés (${google} Google, ${vinted} Vinted)`);
      } else {
        const diag = cookies === null ? 'null'
          : cookies === undefined ? 'undefined'
          : Array.isArray(cookies) ? `array vide (${cookies.length})`
          : `type ${typeof cookies} — ${JSON.stringify(cookies).slice(0, 100)}`;
        logWarn(`Handoff : readSourceCookies a retourné ${diag} — profil transféré sans session (reconnexion requise)`);
      }
    } catch (e) {
      logWarn(`Handoff : lecture des cookies source échouée (${e.message}) — le profil sera transféré sans session, à reconnecter côté cible`);
    }
  } else {
    logWarn(`Handoff : fonction readSourceCookies non configurée (${!!cfg.readSourceCookies}) ou profil dir absent (${!fs.existsSync(p.dir)})`);
  }

  const metaBuf = Buffer.from(JSON.stringify(meta), 'utf8');
  const metaLen = Buffer.alloc(4); metaLen.writeUInt32BE(metaBuf.length, 0);
  const dirBuf = fs.existsSync(p.dir) ? packDir(p.dir) : Buffer.alloc(4);
  const uncompressed = Buffer.concat([metaLen, metaBuf, dirBuf]);
  const gz = zlib.gzipSync(uncompressed, { level: 6 }); // level 6 = bon compromis vitesse/ratio
  return Buffer.concat([PACK_V2_MAGIC, gz]);
}

/** Inverse de packProfile. Détecte v1/v2 par le magic. Retourne { meta, extractDir(toPath) }. */
function unpackProfile(blob) {
  let payload;
  if (blob.length >= 4 && blob.slice(0, 4).equals(PACK_V2_MAGIC)) {
    // v2 : magic + gzip
    payload = zlib.gunzipSync(blob.slice(4));
  } else {
    // v1 : plaintext direct (rétrocompat au cas où un vieux Mac envoie)
    payload = blob;
  }
  const metaLen = payload.readUInt32BE(0);
  const meta = JSON.parse(payload.slice(4, 4 + metaLen).toString('utf8'));
  const dirBlob = payload.slice(4 + metaLen);
  return { meta, extractDir: (toPath) => unpackDir(toPath, dirBlob) };
}

/** Prend N profils et retourne un bundle unique (V3). Chaque profil est gzippé individuellement
 * pour éviter de tenir toute la payload non-compressée en mémoire à la fois. */
async function packProfiles(profiles) {
  const perProfile = [];
  for (const p of profiles) {
    const meta = { version: 2, name: p.name, proxy: p.proxy || '', fields: {} };
    for (const k of PROFILE_SYNC_FIELDS) if (p[k] !== undefined) meta.fields[k] = p[k];
    if (cfg.readSourceCookies && fs.existsSync(p.dir)) {
      try {
        logInfo(`Handoff : relecture des cookies de ${p.name}…`);
        const cookies = await cfg.readSourceCookies(p.dir, 'Default');
        if (Array.isArray(cookies) && cookies.length) {
          meta.cookies = cookies;
          const vinted = cookies.filter((c) => /(^|\.)vinted\./.test(c.domain)).length;
          const google = cookies.filter((c) => /(^|\.)google\./.test(c.domain)).length;
          logInfo(`Handoff : ${cookies.length} cookies capturés pour ${p.name} (${google} Google, ${vinted} Vinted)`);
        }
      } catch (e) {
        logWarn(`Handoff : lecture cookies de ${p.name} échouée (${e.message})`);
      }
    }
    const metaBuf = Buffer.from(JSON.stringify(meta), 'utf8');
    const metaLen = Buffer.alloc(4); metaLen.writeUInt32BE(metaBuf.length, 0);
    // Gzip chaque dossier individuellement pour que la payload V3 soit déjà compressée
    const dirBuf = fs.existsSync(p.dir) ? zlib.gzipSync(packDir(p.dir), { level: 6 }) : Buffer.alloc(0);
    const dirLen = Buffer.alloc(4); dirLen.writeUInt32BE(dirBuf.length, 0);
    perProfile.push(Buffer.concat([metaLen, metaBuf, dirLen, dirBuf]));
  }
  const nbBuf = Buffer.alloc(4); nbBuf.writeUInt32BE(profiles.length, 0);
  // Le bundle final n'est PAS re-gzippé (déjà compressé profil par profil)
  const body = Buffer.concat([nbBuf, ...perProfile]);
  return Buffer.concat([PACK_V3_MAGIC, body]);
}

/** Déballe un bundle V3 ou un V2 simple. Retourne toujours un array [{meta, extractDir}]. */
function unpackProfiles(blob) {
  if (blob.length >= 4 && blob.slice(0, 4).equals(PACK_V3_MAGIC)) {
    // V3 : chaque dossier est déjà gzippé individuellement (pas de gunzip global)
    const payload = blob.slice(4);
    const nb = payload.readUInt32BE(0);
    let off = 4;
    const out = [];
    for (let i = 0; i < nb; i++) {
      const metaLen = payload.readUInt32BE(off); off += 4;
      const meta = JSON.parse(payload.slice(off, off + metaLen).toString('utf8'));
      off += metaLen;
      const dirLen = payload.readUInt32BE(off); off += 4;
      const dirGz = payload.slice(off, off + dirLen);
      off += dirLen;
      // Décompresse à la volée lors de l'extraction (économise la RAM si gros bundle)
      out.push({ meta, extractDir: (toPath) => {
        if (dirGz.length === 0) return;
        const dirBlob = zlib.gunzipSync(dirGz);
        unpackDir(toPath, dirBlob);
      }});
    }
    return out;
  }
  // Fallback V2 : un seul profil
  return [unpackProfile(blob)];
}

// ── API publique ─────────────────────────────────────────────────────────────────────

/** La cible (par ex. Windows VPS) se met en attente : publie sa pubkey vers GB SHOP. */
async function startWaiting() {
  if (waitingState) return { ok: false, error: 'déjà en attente — annulez d\'abord' };
  const { privateKey, publicKeyRaw } = generateKeyPair();
  const res = await cfg.request({
    path: '/api/gb/profile-handoff/wait', method: 'POST',
    body: { targetPubkey: publicKeyRaw.toString('base64url') },
  });
  if (!res.ok) return { ok: false, error: res.data?.error || res.error };
  waitingState = { handoffId: res.data.handoffId, privateKey, publicKeyRaw, expiresAt: res.data.expiresAt };
  logInfo(`Handoff : en attente d'un transfert entrant (${res.data.handoffId.slice(0, 8)}…)`);
  return { ok: true, handoffId: res.data.handoffId, expiresAt: res.data.expiresAt };
}

async function cancelWaiting() {
  if (!waitingState) return { ok: true };
  await cfg.request({ path: `/api/gb/profile-handoff/${waitingState.handoffId}`, method: 'DELETE' });
  waitingState = null;
  return { ok: true };
}

/** La source liste les cibles actuellement en attente dans l'organisation. */
async function listWaitingTargets() {
  const res = await cfg.request({ path: '/api/gb/profile-handoff/waiting' });
  if (!res.ok) return { ok: false, error: res.data?.error || res.error, targets: [] };
  return { ok: true, targets: res.data.targets };
}

/**
 * La source empaquette N profils dans un seul bundle, le chiffre et le pousse vers la cible.
 * Côté cible : 1 seule acceptation → N profils créés d'un coup.
 */
async function transferManyTo(profileIds, target) {
  const st = getStore();
  const profiles = profileIds.map((id) => st.profiles.find((x) => x.id === id)).filter(Boolean);
  if (!profiles.length) return { ok: false, error: 'aucun profil trouvé' };

  const { privateKey: srcPriv, publicKeyRaw: srcPubRaw } = generateKeyPair();
  const tgtPubRaw = Buffer.from(target.targetPubkey, 'base64url');
  const tgtPub = importPublicKey(tgtPubRaw);
  const shared = computeSharedSecret(srcPriv, tgtPub);
  const { aesKey, verifCode } = deriveKeys(shared);

  logInfo(`Handoff : empaquetage multi (${profiles.length} profils)…`);
  const plaintext = await packProfiles(profiles);
  logInfo(`Handoff : empaquetage multi terminé (${(plaintext.length / 1024 / 1024).toFixed(1)} Mo compressés), chiffrement…`);
  const ciphertext = encryptBlob(aesKey, plaintext);

  activeTransfers.set(target.id, {
    profileId: profiles[0].id, target, srcPubRaw, ciphertext, verifCode,
    multi: true, count: profiles.length,
  });
  return { ok: true, handoffId: target.id, verifCode, size: ciphertext.length, count: profiles.length };
}

/**
 * La source empaquette un profil, le chiffre, et le pousse vers une cible donnée.
 * Retourne le verif_code à afficher — l'utilisateur vérifie qu'il correspond à celui affiché sur la cible.
 */
async function transferTo(profileId, target) {
  const st = getStore();
  const p = st.profiles.find((x) => x.id === profileId);
  if (!p) return { ok: false, error: 'profil introuvable' };

  // Clé éphémère source
  const { privateKey: srcPriv, publicKeyRaw: srcPubRaw } = generateKeyPair();
  // Clé publique de la cible depuis l'API
  const tgtPubRaw = Buffer.from(target.targetPubkey, 'base64url');
  const tgtPub = importPublicKey(tgtPubRaw);
  const shared = computeSharedSecret(srcPriv, tgtPub);
  const { aesKey, verifCode } = deriveKeys(shared);

  logInfo(`Handoff : empaquetage de ${p.name} (gzip + cookies portables)…`);
  const plaintext = await packProfile(p);
  logInfo(`Handoff : empaquetage terminé (${(plaintext.length / 1024 / 1024).toFixed(1)} Mo compressés), chiffrement…`);
  const ciphertext = encryptBlob(aesKey, plaintext);

  // La vérification se fait ici : on garde le handoff en "staging" côté client,
  // on affiche le verifCode, et on n'envoie les chunks qu'après confirmation de l'utilisateur.
  activeTransfers.set(target.id, {
    profileId, target, srcPubRaw, ciphertext, verifCode,
  });
  return { ok: true, handoffId: target.id, verifCode, size: ciphertext.length };
}

/** Confirme et envoie réellement le ciphertext à GB SHOP (chunks de 5 MB + finalize). */
async function confirmTransfer(handoffId) {
  const stg = activeTransfers.get(handoffId);
  if (!stg) return { ok: false, error: 'transfert introuvable (déjà confirmé ou annulé ?)' };
  activeTransfers.delete(handoffId);

  const totalSize = stg.ciphertext.length;
  const totalChunks = Math.max(1, Math.ceil(totalSize / CHUNK_SIZE));

  // Étape 1 : init — déclare taille + nombre de chunks, verrouille le handoff pour ce device source
  const init = await cfg.request({
    path: `/api/gb/profile-handoff/${handoffId}/init`, method: 'POST',
    body: {
      sourcePubkey: stg.srcPubRaw.toString('base64url'),
      totalSize,
      totalChunks,
    },
  });
  if (!init.ok) return { ok: false, error: init.data?.error || init.error || 'init échoué' };
  logInfo(`Handoff : init OK, ${totalChunks} chunk(s) à envoyer (${(totalSize / 1024 / 1024).toFixed(1)} Mo)`);

  // Étape 2 : upload parallélisé des chunks (3 à la fois) avec retry 3x + timeout 5min
  // L'ordre d'arrivée des chunks n'importe pas car append_chunk utilise chunk_index comme PK.
  const CHUNK_TIMEOUT_MS = 300000;
  const MAX_RETRY = 3;
  const PARALLEL = 3; // nombre de chunks envoyés simultanément
  let chunksSent = 0;
  let anyError = null;

  async function sendOneChunk(i) {
    if (anyError) return; // abort si un chunk a déjà fail définitivement
    const chunk = stg.ciphertext.slice(i * CHUNK_SIZE, (i + 1) * CHUNK_SIZE);
    let lastErr = null;
    for (let attempt = 1; attempt <= MAX_RETRY; attempt++) {
      const r = await cfg.request({
        path: `/api/gb/profile-handoff/${handoffId}/chunk?index=${i}`, method: 'POST',
        body: { data: chunk.toString('base64url') },
        timeout: CHUNK_TIMEOUT_MS,
      });
      if (r.ok) {
        chunksSent++;
        logInfo(`Handoff : chunk ${i + 1}/${totalChunks} envoyé (${(chunk.length / 1024 / 1024).toFixed(1)} Mo) — ${chunksSent}/${totalChunks} OK`);
        return;
      }
      lastErr = r.data?.error || r.error || 'erreur inconnue';
      if (attempt < MAX_RETRY) {
        logInfo(`Handoff : chunk ${i + 1}/${totalChunks} échec ${attempt}/${MAX_RETRY} (${lastErr}) — retry dans ${attempt * 2}s`);
        await new Promise((r) => setTimeout(r, attempt * 2000));
      }
    }
    anyError = anyError || `chunk ${i + 1}/${totalChunks} : ${lastErr} (après ${MAX_RETRY} tentatives)`;
  }

  // Pool d'envoi : garde toujours PARALLEL workers actifs tant qu'il reste des chunks
  const indices = Array.from({ length: totalChunks }, (_, i) => i);
  let nextIndex = 0;
  async function worker() {
    while (nextIndex < totalChunks && !anyError) {
      const myIdx = nextIndex++;
      await sendOneChunk(myIdx);
    }
  }
  await Promise.all(Array.from({ length: Math.min(PARALLEL, totalChunks) }, () => worker()));
  if (anyError) return { ok: false, error: anyError, chunksSent };

  // Étape 3 : finalize — scelle avec verifCode, rend le handoff visible à la cible
  const fin = await cfg.request({
    path: `/api/gb/profile-handoff/${handoffId}/finalize`, method: 'POST',
    body: { verifCode: stg.verifCode },
    timeout: 180000, // finalize fait un string_agg sur tous les chunks, peut être lent
  });
  if (!fin.ok) return { ok: false, error: fin.data?.error || fin.error || 'finalize échoué' };
  logInfo(`Handoff : transfert complet (${handoffId.slice(0, 8)}…), ${(totalSize / 1024 / 1024).toFixed(1)} Mo chiffrés envoyés`);
  return { ok: true };
}

async function cancelTransfer(handoffId) {
  activeTransfers.delete(handoffId);
  return { ok: true };
}

/** La cible interroge "y a-t-il un transfert prêt pour moi ?" */
async function listPending() {
  const res = await cfg.request({ path: '/api/gb/profile-handoff/pending' });
  if (!res.ok) return { ok: false, error: res.data?.error || res.error, handoffs: [] };
  // On ne récupère que les méta — l'utilisateur confirme le verif_code avant qu'on télécharge le ciphertext.
  return { ok: true, handoffs: res.data.handoffs };
}

/**
 * La cible accepte un transfert : télécharge (chunked), déchiffre, dégzippe, reconstruit le dir, crée un profil.
 * L'utilisateur doit avoir vérifié visuellement que le verif_code affiché par la source correspond
 * à celui affiché ici AVANT d'appeler cette fonction.
 */
async function acceptPending(handoffId, newProfileObj) {
  if (!waitingState || waitingState.handoffId !== handoffId) {
    return { ok: false, error: 'pas en attente pour ce handoff' };
  }

  // Récupère les métadonnées
  const meta = await cfg.request({ path: '/api/gb/profile-handoff/pending' });
  if (!meta.ok) return { ok: false, error: meta.data?.error || meta.error };
  const hoff = (meta.data.handoffs || []).find((h) => h.id === handoffId);
  if (!hoff) return { ok: false, error: 'handoff disparu' };

  // Dérive la même clé AES via ECDH (notre privée + source pubkey)
  const srcPub = importPublicKey(Buffer.from(hoff.sourcePubkey, 'base64url'));
  const shared = computeSharedSecret(waitingState.privateKey, srcPub);
  const { aesKey, verifCode } = deriveKeys(shared);

  // Vérif : le verifCode qu'on vient de calculer doit correspondre à celui annoncé par le serveur.
  // Si pas, MITM potentiel — on refuse.
  if (verifCode !== hoff.verifCode) {
    return { ok: false, error: 'code de vérification incohérent — transfert annulé pour sécurité' };
  }

  // Download chunked : la cible interroge chunk par chunk
  const totalSize = hoff.ciphertextSize;
  const totalChunks = Math.max(1, Math.ceil(totalSize / CHUNK_SIZE));
  const pieces = [];
  for (let i = 0; i < totalChunks; i++) {
    const r = await cfg.request({
      path: `/api/gb/profile-handoff/${handoffId}/chunk?index=${i}`, method: 'GET',
    });
    if (!r.ok || !r.data?.data) return { ok: false, error: `download chunk ${i + 1}/${totalChunks} : ${r.data?.error || r.error}` };
    pieces.push(Buffer.from(r.data.data, 'base64url'));
    logInfo(`Handoff : chunk ${i + 1}/${totalChunks} reçu`);
  }
  const ciphertext = Buffer.concat(pieces);
  if (ciphertext.length !== totalSize) {
    return { ok: false, error: `taille ciphertext reçue (${ciphertext.length}) ≠ annoncée (${totalSize})` };
  }

  let plaintext;
  try {
    plaintext = decryptBlob(aesKey, ciphertext);
  } catch (e) {
    return { ok: false, error: 'déchiffrement échoué : ' + e.message };
  }

  let bundle;
  try {
    bundle = unpackProfiles(plaintext);
  } catch (e) {
    return { ok: false, error: 'décompression/parse échoué : ' + e.message };
  }

  const st = getStore();
  const created = [];
  for (const item of bundle) {
    const { meta: profileMeta, extractDir } = item;
    st.counter += 1;
    const local = newProfileObj(st.counter, profileMeta.fields || {});
    local.proxy = profileMeta.proxy || '';
    extractDir(local.dir);
    st.profiles.push(local);
    created.push({ local, cookies: profileMeta.cookies });
  }
  cfg.save();

  // Ré-injection des cookies pour chaque profil importé
  for (const { local, cookies } of created) {
    if (Array.isArray(cookies) && cookies.length && cfg.importCookiesForProfile) {
      const google = cookies.filter((c) => /(^|\.)google\./.test(c.domain)).length;
      const vinted = cookies.filter((c) => /(^|\.)vinted\./.test(c.domain)).length;
      logInfo(`Handoff : ré-injection de ${cookies.length} cookies pour ${local.name} (${google} Google, ${vinted} Vinted)…`);
      cfg.importCookiesForProfile(local.id, cookies)
        .then((r) => {
          if (r && r.ok) logInfo(`Handoff : cookies réinjectés dans ${local.name} (session restaurée)`);
          else logWarn(`Handoff : ré-injection cookies pour ${local.name} échouée — ${r?.error || 'erreur inconnue'}`);
        })
        .catch((e) => logWarn(`Handoff : ré-injection cookies : ${e.message}`));
    }
  }

  // Marque consommé côté GB SHOP
  await cfg.request({ path: `/api/gb/profile-handoff/${handoffId}/consume`, method: 'POST' });
  waitingState = null;
  if (created.length === 1) {
    logInfo(`Handoff : profil "${created[0].local.name}" reçu et prêt (session complète, proxy transféré)`);
  } else {
    logInfo(`Handoff : ${created.length} profils reçus et prêts — ${created.map((c) => c.local.name).join(', ')}`);
  }
  // Auto re-startWaiting pour permettre les bundles séquentiels (si batch > taille max).
  setTimeout(() => {
    startWaiting().then((r) => {
      if (r && r.ok) logInfo(`Handoff : prêt pour un prochain bundle (batch continu)`);
    }).catch(() => {});
  }, 800);
  return {
    ok: true,
    profile: created[0].local,                              // rétrocompat (ancien renderer)
    profiles: created.map((c) => c.local),                  // nouvelle API : tous les profils créés
    count: created.length,
  };
}

function state() {
  return {
    waiting: !!waitingState,
    waitingExpiresAt: waitingState?.expiresAt || null,
    pendingTransfersCount: activeTransfers.size,
  };
}

module.exports = {
  configure, state,
  startWaiting, cancelWaiting, listPending, acceptPending,
  listWaitingTargets, transferTo, transferManyTo, confirmTransfer, cancelTransfer,
};
