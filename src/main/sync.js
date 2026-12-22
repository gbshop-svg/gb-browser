// Synchronisation GB Browser ↔ GB SHOP — canal A (métadonnées uniquement, 22/12).
//
// Ce module tape sur les endpoints /api/gb/devices et /api/gb/profile-sync que GB SHOP expose
// depuis la migration 0026. Il ne synchronise JAMAIS cookies, mots de passe, tokens Google/Vinted,
// proxy avec identifiants ou contenu du dossier Chromium. Pour le transfert complet avec session
// active, voir handoff.js (Phase 3).
//
// Stockage du jeton d'appareil : safeStorage d'Electron (Keychain macOS / DPAPI Windows),
// blob chiffré dans un fichier dédié, jamais dans store.json.

const https = require('https');
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { safeStorage } = require('electron');

// ── Champs synchronisables ──────────────────────────────────────────────────────────
// Miroir strict de la whitelist côté API (src/lib/gb-profile-sync.ts). Toute clé de profil
// absente d'ici reste locale — en particulier proxy, proxyTest, fp, dir, prudence, lastOpened.
const SYNC_FIELDS = [
  'name', 'notes', 'tags', 'dotbAccountId', 'dotbAccountLabel',
  'status', 'startUrl', 'keepAlive', 'dotbAuto', 'autoWarm', 'createdAt',
];

function pickPayload(p) {
  const out = {};
  for (const k of SYNC_FIELDS) if (p[k] !== undefined) out[k] = p[k];
  return out;
}

// ── État interne du module ───────────────────────────────────────────────────────────
let cfg = null;             // injecté par configure()
let tokenCache = null;      // '' (pas appairé) | 'gbdev_...' (en mémoire pour la session)
let tokenExpiresAt = null;  // ISO
let lastError = null;       // dernier message d'erreur pour l'UI
const pushTimers = new Map(); // profile.id → setTimeout — debounce des updates
const PUSH_DEBOUNCE_MS = 1500;

// ── Configuration (appelée depuis index.js au démarrage) ─────────────────────────────
function configure({ store, save, log, tokenFile }) {
  cfg = { store, save, log, tokenFile };
}

function getStore() { return cfg.store; }
function logInfo(m) { cfg.log(m, 'info'); }
function logWarn(m) { cfg.log(m, 'warn'); }
function logError(m) { cfg.log(m, 'error'); }

// ── Lecture / écriture du jeton via safeStorage ──────────────────────────────────────
function loadToken() {
  if (tokenCache !== null) return tokenCache;
  try {
    if (!safeStorage.isEncryptionAvailable()) {
      lastError = 'safeStorage indisponible (Keychain / DPAPI refuse)';
      tokenCache = '';
      return '';
    }
    if (!fs.existsSync(cfg.tokenFile)) { tokenCache = ''; return ''; }
    const buf = fs.readFileSync(cfg.tokenFile);
    const plain = safeStorage.decryptString(buf);
    const parsed = JSON.parse(plain);
    if (!parsed.token || !parsed.token.startsWith('gbdev_')) { tokenCache = ''; return ''; }
    tokenCache = parsed.token;
    tokenExpiresAt = parsed.expiresAt || null;
    return tokenCache;
  } catch (e) {
    lastError = 'Lecture du jeton échouée : ' + e.message;
    tokenCache = '';
    return '';
  }
}

function saveToken(token, expiresAt) {
  if (!safeStorage.isEncryptionAvailable()) throw new Error('Stockage sécurisé indisponible');
  const plain = JSON.stringify({ token, expiresAt });
  const enc = safeStorage.encryptString(plain);
  const tmp = cfg.tokenFile + '.tmp';
  fs.writeFileSync(tmp, enc, { mode: 0o600 });
  fs.renameSync(tmp, cfg.tokenFile);
  tokenCache = token;
  tokenExpiresAt = expiresAt;
}

function clearToken() {
  try { if (fs.existsSync(cfg.tokenFile)) fs.unlinkSync(cfg.tokenFile); } catch {}
  tokenCache = '';
  tokenExpiresAt = null;
}

// ── Identité de l'appareil (device_id + kind + label) ────────────────────────────────
function deviceKind() {
  if (process.platform === 'darwin') return 'mac';
  if (process.platform === 'win32') return 'windows';
  return 'linux';
}

function ensureDeviceIdentity() {
  const st = getStore();
  if (!st.settings.device) st.settings.device = {};
  if (!st.settings.device.id) {
    st.settings.device.id = crypto.randomUUID();
  }
  st.settings.device.kind = deviceKind();
  if (!st.settings.device.label) {
    const os = require('os');
    st.settings.device.label = `${st.settings.device.kind === 'mac' ? 'Mac' : st.settings.device.kind === 'windows' ? 'PC' : 'Linux'} ${os.hostname()}`.slice(0, 80);
  }
  cfg.save();
  return st.settings.device;
}

// ── Transport HTTP vers GB SHOP ──────────────────────────────────────────────────────
function apiBase() {
  return (getStore().settings.gbUrl || 'https://app.groupebarbaray.com').replace(/\/+$/, '');
}

function request({ path: p, method = 'GET', body = null, auth = 'device', timeout = 60000 }) {
  return new Promise((resolve) => {
    const base = apiBase();
    const url = new URL(base + p);
    const payload = body ? Buffer.from(JSON.stringify(body)) : null;
    const headers = { Accept: 'application/json' };
    if (payload) { headers['Content-Type'] = 'application/json'; headers['Content-Length'] = String(payload.length); }

    if (auth === 'device') {
      const t = loadToken();
      if (!t) return resolve({ ok: false, status: 0, error: 'non appairé' });
      headers.Authorization = 'Bearer ' + t;
    } else if (auth === 'user') {
      const k = getStore().settings.gbKey;
      if (!k) return resolve({ ok: false, status: 0, error: 'clé utilisateur GB SHOP manquante' });
      headers.Authorization = 'Bearer ' + k;
    }

    const lib = url.protocol === 'https:' ? https : http;
    const req = lib.request({
      hostname: url.hostname, port: url.port || (url.protocol === 'https:' ? 443 : 80),
      path: url.pathname + url.search, method, headers,
    }, (res) => {
      let data = '';
      res.on('data', (c) => { data += c; });
      res.on('end', () => {
        let parsed = null; try { parsed = JSON.parse(data); } catch {}
        const ok = res.statusCode >= 200 && res.statusCode < 300;
        if (!ok && res.statusCode === 401) {
          // Token invalide / révoqué / expiré. On vide le cache pour forcer un re-appairage.
          clearToken();
          lastError = parsed?.error || 'Appareil non autorisé (ré-appairez)';
        }
        resolve({ ok, status: res.statusCode, data: parsed });
      });
    });
    req.setTimeout(timeout, () => { req.destroy(new Error("timeout")); });
    req.on('error', (e) => resolve({ ok: false, status: 0, error: e.message }));
    if (payload) req.write(payload);
    req.end();
  });
}

// ── API publique ─────────────────────────────────────────────────────────────────────

function state() {
  const dev = ensureDeviceIdentity();
  loadToken();    // warm le cache
  return {
    paired: !!tokenCache,
    device: { id: dev.id, kind: dev.kind, label: dev.label },
    tokenExpiresAt,
    lastError,
    safeStorageAvailable: safeStorage.isEncryptionAvailable(),
  };
}

async function pair(opts = {}) {
  const dev = ensureDeviceIdentity();
  if (opts.label) { dev.label = String(opts.label).slice(0, 80); cfg.save(); }
  const res = await request({
    path: '/api/gb/devices', method: 'POST',
    body: { deviceId: dev.id, kind: dev.kind, label: dev.label },
    auth: 'user',
  });
  if (!res.ok) { lastError = res.data?.error || res.error || `HTTP ${res.status}`; return { ok: false, error: lastError }; }
  const { token, expiresAt } = res.data;
  saveToken(token, expiresAt);
  lastError = null;
  logInfo(`Sync : appareil appairé (${dev.label}), jeton valide jusqu'au ${new Date(expiresAt).toLocaleDateString('fr-FR')}`);
  return { ok: true, expiresAt };
}

async function unpair() {
  clearToken();
  lastError = null;
  logInfo('Sync : appareil désappairé localement (le jeton reste valide côté serveur jusqu\'à révocation explicite depuis « Mes appareils »)');
  return { ok: true };
}

/** Push NEW d'un profil (si pas encore de syncId) ou UPDATE (sinon). Debouncé par profile.id. */
function schedulePush(p) {
  if (!loadToken()) return;    // pas appairé → on ne tente rien
  const prev = pushTimers.get(p.id);
  if (prev) clearTimeout(prev);
  const h = setTimeout(() => { pushTimers.delete(p.id); void doPush(p); }, PUSH_DEBOUNCE_MS);
  pushTimers.set(p.id, h);
}

async function doPush(p) {
  const payload = pickPayload(p);
  if (!p.sync || !p.sync.syncId) {
    // Création
    const res = await request({ path: '/api/gb/profile-sync', method: 'POST', body: { payload } });
    if (!res.ok) { markProfileSyncError(p, res); return; }
    const r = res.data.profile;
    p.sync = { syncId: r.syncId, syncCode: r.syncCode, rev: r.revision, state: 'synced', lastPushAt: new Date().toISOString() };
    cfg.save();
    logInfo(`Sync : profil ${p.name} poussé (${r.syncCode})`);
    return;
  }
  // Update avec contrôle optimiste
  const res = await request({
    path: `/api/gb/profile-sync/${p.sync.syncId}`, method: 'PUT',
    body: { baseRev: p.sync.rev, payload },
  });
  if (res.status === 409 && res.data?.conflict) {
    p.sync.state = 'conflict';
    p.sync.cloudPayload = res.data.current.payload;
    p.sync.cloudRev = res.data.current.revision;
    cfg.save();
    logWarn(`Sync : conflit sur ${p.name} (révision locale ${p.sync.rev}, cloud ${res.data.current.revision})`);
    return;
  }
  if (!res.ok) { markProfileSyncError(p, res); return; }
  p.sync.rev = res.data.profile.revision;
  p.sync.state = 'synced';
  p.sync.lastPushAt = new Date().toISOString();
  cfg.save();
}

function markProfileSyncError(p, res) {
  if (!p.sync) p.sync = {};
  p.sync.state = 'error';
  p.sync.lastError = res.data?.error || res.error || `HTTP ${res.status}`;
  cfg.save();
  logWarn(`Sync : échec push ${p.name} — ${p.sync.lastError}`);
}

async function listAvailable() {
  const res = await request({ path: '/api/gb/profile-sync/available' });
  if (!res.ok) return { ok: false, error: res.data?.error || res.error, profiles: [] };
  return { ok: true, profiles: res.data.profiles };
}

/**
 * Import d'un profil cloud → crée un profil local via newProfileObj.
 * Le proxy reste vide, le fingerprint est régénéré (différent device = différente empreinte),
 * le statut passe à "à configurer". L'utilisateur doit renseigner le proxy à la main avant usage.
 */
async function importProfile(syncId, newProfileObj) {
  const res = await request({ path: `/api/gb/profile-sync/${syncId}/import`, method: 'POST' });
  if (!res.ok) return { ok: false, error: res.data?.error || res.error };
  const r = res.data.profile;

  const st = getStore();
  st.counter += 1;
  const local = newProfileObj(st.counter, r.payload);
  local.sync = {
    syncId: r.syncId, syncCode: r.syncCode, rev: r.revision,
    state: 'pending_config', importedAt: new Date().toISOString(),
  };
  // Le proxy n'est jamais synchronisé : on force vide, statut explicite "à configurer".
  local.proxy = '';
  local.proxyTest = null;
  st.profiles.push(local);
  cfg.save();
  logInfo(`Sync : profil ${r.syncCode} importé localement (${local.name}) — proxy à configurer`);
  return { ok: true, profile: local };
}

async function importMany(syncIds, newProfileObj) {
  const results = [];
  for (const id of syncIds) results.push({ syncId: id, ...(await importProfile(id, newProfileObj)) });
  return { ok: true, results };
}

/** Delta : les profils cloud qui ont bougé depuis la dernière synchro connue. */
async function pullUpdates(sinceIso) {
  const since = sinceIso || new Date(Date.now() - 7 * 86400_000).toISOString();
  const res = await request({ path: `/api/gb/profile-sync/updates?since=${encodeURIComponent(since)}` });
  if (!res.ok) return { ok: false, error: res.data?.error || res.error };
  const st = getStore();
  for (const r of res.data.profiles || []) {
    const local = st.profiles.find((x) => x.sync && x.sync.syncId === r.syncId);
    if (!local) continue;
    // On applique le payload cloud seulement si le local n'a pas de modif en attente plus récente.
    if (local.sync.state !== 'dirty' && local.sync.rev < r.revision) {
      for (const k of SYNC_FIELDS) if (r.payload[k] !== undefined) local[k] = r.payload[k];
      local.sync.rev = r.revision;
      local.sync.state = 'synced';
    }
  }
  cfg.save();
  return { ok: true, serverTime: res.data.serverTime };
}

async function listDevices() {
  const res = await request({ path: '/api/gb/devices', auth: 'user' });
  if (!res.ok) return { ok: false, error: res.data?.error || res.error, devices: [] };
  return { ok: true, devices: res.data.devices };
}

async function revokeDevice(tokenId) {
  const res = await request({ path: `/api/gb/devices/${tokenId}`, method: 'DELETE', auth: 'user' });
  if (!res.ok) return { ok: false, error: res.data?.error || res.error };
  return { ok: true };
}

async function softDelete(syncId) {
  const res = await request({ path: `/api/gb/profile-sync/${syncId}`, method: 'DELETE' });
  if (!res.ok) return { ok: false, error: res.data?.error || res.error };
  return { ok: true };
}

// ── Résolution de conflit ────────────────────────────────────────────────────────────
async function resolveConflict(profileId, pick, newProfileObj) {
  const st = getStore();
  const p = st.profiles.find((x) => x.id === profileId);
  if (!p || !p.sync || p.sync.state !== 'conflict') return { ok: false, error: 'pas de conflit' };

  if (pick === 'local') {
    // On force push en bumpant notre baseRev au niveau cloud, puis on pousse notre payload.
    p.sync.rev = p.sync.cloudRev;
    delete p.sync.cloudPayload; delete p.sync.cloudRev;
    p.sync.state = 'dirty';
    cfg.save();
    await doPush(p);
    return { ok: true };
  }
  if (pick === 'cloud') {
    // On applique le payload cloud, on passe à sa rev.
    const cp = p.sync.cloudPayload || {};
    for (const k of SYNC_FIELDS) if (cp[k] !== undefined) p[k] = cp[k];
    p.sync.rev = p.sync.cloudRev;
    delete p.sync.cloudPayload; delete p.sync.cloudRev;
    p.sync.state = 'synced';
    cfg.save();
    return { ok: true };
  }
  return { ok: false, error: 'pick doit être local|cloud' };
}

module.exports = {
  configure, state, pair, unpair,
  schedulePush, listAvailable, importProfile, importMany,
  pullUpdates, listDevices, revokeDevice, softDelete, resolveConflict,
  SYNC_FIELDS,
  request, // 22/12 : exposé pour que handoff.js réutilise l'auth deviceToken
};
