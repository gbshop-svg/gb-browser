// GB Browser — gestionnaire de profils (chaque profil = un Brave isolé)
const { app, BrowserWindow, ipcMain, dialog, shell, net, clipboard, nativeTheme, Notification, screen, safeStorage, Tray, Menu, nativeImage } = require('electron');
const os = require('os');
const path = require('path');
const fs = require('fs');
const http = require('http');
const crypto = require('crypto');
const { spawn } = require('child_process');
const browsers = require('./browsers');
const proxy = require('./proxy');
const exts = require('./extensions');
const sync = require('./sync');
const handoff = require('./handoff');
const { CDP } = require('./cdp');
const warm = require('./warm');
const FP = require('./fingerprint');
const { Guardian } = require('./guardian');
const { VintedWatch } = require('./vinted-watch');
const soins = require('./soins');
const dotbauto = require('./dotbauto');
const winicon = require('./winicon');
const optimize = require('./optimize');
const { Discord, LoadWatch, validUrl: validHook, DEFAULT_CATS, catOf } = require('./discord');
const { History } = require('./history');
const { Repair } = require('./repair');
const menage = require('./menage');
const { lire: lireRecours } = require('./recours');

app.disableHardwareAcceleration();

// Dossier de données fixe (le même en mode « start.bat » et une fois installé en .exe)
if (!app.commandLine.hasSwitch('user-data-dir')) app.setPath('userData', path.join(app.getPath('appData'), 'gb-browser'));

// Fichiers à passer à Brave : hors de l'archive app.asar une fois installé
const assetPath = (...p) => path.join(__dirname, '../../assets', ...p).replace(/app\.asar([\\/])/, 'app.asar.unpacked$1');

if (!app.requestSingleInstanceLock()) {
  app.quit();
  process.exit(0);
}

// ── Dossiers ──────────────────────────────────────────
const DATA_DIR = path.join(app.getPath('userData'), 'GBBrowser');
const DEFAULT_PROFILES_DIR = path.join(DATA_DIR, 'profiles');
const EXT_DIR = path.join(DATA_DIR, 'extensions');
const STORE_FILE = path.join(DATA_DIR, 'store.json');
const DEVICE_TOKEN_FILE = path.join(DATA_DIR, 'device-token.enc'); // 22/12 : jeton d'appareil chiffré via safeStorage (Keychain Mac / DPAPI Windows)
const LOG_FILE = path.join(app.getPath('userData'), 'gb-debug.log');
[DATA_DIR, DEFAULT_PROFILES_DIR, EXT_DIR].forEach((d) => fs.mkdirSync(d, { recursive: true }));

const BASE_PORT = 10000;
const DOTB_API = 'https://dotb.io/api/public/v1';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const rand = (a, b) => a + Math.random() * (b - a);

// ── Journal ───────────────────────────────────────────
let logs = [];
function log(msg, level = 'info') {
  const entry = { t: new Date().toISOString(), level, msg };
  logs.push(entry);
  if (logs.length > 1000) logs.shift();
  try { fs.appendFileSync(LOG_FILE, `${entry.t} | ${level} | ${msg}\n`); } catch {}
  send('gb:log', entry);
}

// ── Stockage ──────────────────────────────────────────
const DEFAULT_SETTINGS = {
  browserPath: '',
  profilesDir: DEFAULT_PROFILES_DIR,
  startUrl: 'https://www.google.fr/',
  startUrls: ['https://www.google.fr/'],
  gbUrl: 'https://app.groupebarbaray.com',
  dotbToken: '',
  theme: 'light',
  proxyTimeout: 8,
  warmIntensity: 'court',
  warmParallel: 2,          // 31/12 : max N warms simultanés sur la machine (file d'attente locale). Télécommande SaaS « Warmer la sélection ».
  closeWelcome: true,
  scalencyDir: process.platform === 'win32' ? 'C:\\Profiles' : '',
  fpEnabled: true,
  notify: true,
  ecoRam: true,
  closeToTray: true,        // la croix laisse GB tourner près de l'horloge
  uiPriority: false,        // GB Browser passe avant les navigateurs (page Optimisation)
  lightMode: false,         // mode léger : fenêtres cachées au ralenti (sauf DotB auto / warm / sourcing) et navigateurs en priorité basse
  allow3pCookies: true,
  memorySaver: true,
  autoUpdate: true,
  morningCheck: { enabled: true, hour: 8 },
  autoStart: true,          // GB Browser se lance avec Windows et rouvre les profils
  nightlyRestart: true,
  nightShein: true,         // 00h–07h : comptes Vinted fermés, profil « Sourcing SHEIN » ouvert (si un profil est marqué Sourcing)
  autoRaise: true,
  dotbRange: '2h',          // messages / likes traités par DotB : new | 2h | 24h | 3d | 7d          // monte le prix des annonces Vinted en ligne quand SHEIN augmente (8h–21h)     // redémarrage des profils ouverts chaque nuit vers 4 h (RAM)
  pubAlert: { normal: 40, fragile: 15 },
  autoPrudence: true,
  autoWarm: { from: 9, to: 21 },
  // 2.9.90 : page de contestation Vinted + modèle de recours modifiable par l'utilisateur dans Paramètres.
  // Chaque compte n'a droit qu'à UN SEUL recours : flow semi-auto = GB Browser pré-remplit, l'utilisateur relit et envoie.
  recoursUrl: 'https://www.vinted.fr/inbox',
  recoursTemplate: '', // vide = texte neutre écrit pour chaque compte (texteRecours) ; sinon le texte écrit dans Paramètres
};

function newProfileObj(num, data = {}, dir) {
  const id = crypto.randomBytes(6).toString('hex');
  return {
    id,
    num,
    name: data.name || `Profil ${num}`,
    notes: data.notes || '',
    tags: data.tags || [],
    group: data.group || '',
    status: data.status || 'none',
    proxy: data.proxy || '',
    proxyTest: null,
    dotbAccountId: data.dotbAccountId || null,
    dotbAccountLabel: data.dotbAccountLabel || '',
    startUrl: data.startUrl || '',
    keepAlive: !!data.keepAlive,
    dotbAuto: !!data.dotbAuto,
    autoWarm: !!data.autoWarm,
    dir: dir || path.join(store ? store.settings.profilesDir : DEFAULT_PROFILES_DIR, `P${String(num).padStart(3, '0')}-${id}`),
    createdAt: new Date().toISOString(),
    lastOpened: null,
    sync: null, // 22/12 : état de synchronisation ({ syncId, syncCode, rev, state, ... }) — null tant que non poussé
    // 2.9.90 : ban à vie + recours (28/12, Raphaël : « que ça supprime pas automatiquement tu vois »)
    // Un profil banni ne se relance JAMAIS automatiquement (économie RAM Windows), reste visible avec badge rouge,
    // bouton « Envoyer le recours » qui lance le profil en mode recours only (pas DotB, pas warm).
    banned: !!data.banned,                     // vrai = compte Vinted banni à vie, ne se relance pas
    banReason: data.banReason || null,         // motif (ex: "activité frauduleuse")
    banDate: data.banDate || null,             // date du ban (iso)
    banSource: data.banSource || null,         // 'saas' (auto via /api/gb/accounts) ou 'manual' (bouton dans l'UI)
    recoursStatus: data.recoursStatus || null, // null | 'pending' | 'sent' | 'rejected' | 'accepted'
    recoursSentAt: data.recoursSentAt || null, // date d'envoi du recours
    // 2.9.91 : déclenchement du recours depuis le SaaS (Raphaël : « quand je fasse envoyé la demande
    // ça le fasse direct sur le VPS »). Le SaaS pousse l'URL exacte de la conversation Vinted + le
    // texte édité par l'utilisateur dans le dashboard Recours. GB Browser ouvre la conv, clique « Faire
    // appel » et pré-remplit le texte. Jamais d'envoi auto : le clic Envoyer reste à l'utilisateur.
    currentRecoursText: data.currentRecoursText || null,   // texte du recours (généré/édité côté SaaS)
    currentRecoursUrl: data.currentRecoursUrl || null,     // URL de la conv Vinted de blocage (ex: /inbox/{uuid})
    currentRecoursMotif: data.currentRecoursMotif || null, // motif choisi dans le SaaS (contrefaçon, autre, ...)
    recoursRequestedAt: data.recoursRequestedAt || null,   // date de la demande côté SaaS (déduplication)
    recoursHandledAt: data.recoursHandledAt || null,       // date à laquelle GB Browser a lancé le flow
  };
}

let store = null;
function loadStore() {
  let s = null;
  try { s = JSON.parse(fs.readFileSync(STORE_FILE, 'utf8')); } catch {}
  if (!s) s = { counter: 0, profiles: [], extensions: [], settings: {} };
  s.settings = { ...DEFAULT_SETTINGS, ...(s.settings || {}) };
  // Migration : on n'ouvre plus Vinted directement au lancement d'un profil
  if (JSON.stringify(s.settings.startUrls) === JSON.stringify(['https://www.vinted.fr/about?d=j#d=j', 'https://www.vinted.fr/'])) s.settings.startUrls = ['https://www.google.fr/'];
  if (/vinted\.fr\/?$/.test(s.settings.startUrl || '')) s.settings.startUrl = 'https://www.google.fr/';
  // 2.8.5 : le warm « court » devient le réglage par défaut (une seule fois, l'utilisateur peut rechanger)
  if (!s.settings.warmCourtV285) { s.settings.warmIntensity = 'court'; s.settings.warmCourtV285 = true; }
  s.extensions = s.extensions || [];
  // Migration v2.0 : réserve de proxies -> proxy par profil
  const pool = s.proxies || [];
  for (const p of s.profiles) {
    if (p.proxyId) {
      const px = pool.find((x) => x.id === p.proxyId);
      p.proxy = px ? px.raw : '';
      delete p.proxyId;
    }
    if (!p.dir) p.dir = path.join(DEFAULT_PROFILES_DIR, p.id);
    if (p.proxyTest === undefined) p.proxyTest = null;
  }
  delete s.proxies;
  return s;
}
store = loadStore();

// Écriture regroupée : plusieurs save() rapprochés = une seule écriture disque (400 ms max d'attente).
// flushSave() écrit tout de suite ; appelé à la fermeture de GB et de Windows.
let saveTimer = null;
function flushSave() {
  if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
  const tmp = STORE_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(store));
  fs.renameSync(tmp, STORE_FILE);
}
function save() {
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    // Fichier verrouillé un instant (antivirus…) : on réessaie
    try { flushSave(); } catch (e) { log(`Sauvegarde : ${e.message} — nouvel essai`, 'warn'); setTimeout(save, 2000); }
  }, 400);
}
flushSave();
process.on('exit', () => { if (saveTimer) try { flushSave(); } catch {} });

// 22/12 : Configuration de la synchronisation GB Browser ↔ GB SHOP (canal A — métadonnées uniquement)
sync.configure({ store, save, log: (m, lvl) => log(m, lvl), tokenFile: DEVICE_TOKEN_FILE });
handoff.configure({ store, save, log: (m, lvl) => log(m, lvl), request: sync.request, readSourceCookies, importCookiesForProfile: (id, cookies) => importCookies(id, cookies) }); // 22/12 : transfert E2EE (canal B)

const portOf = (p) => BASE_PORT + p.num;
const findProfile = (id) => store.profiles.find((p) => p.id === id);
const pcode = (p) => 'P' + String(p.num).padStart(3, '0');

// ── État partagé avec l'interface ─────────────────────
let mainWindow = null;
const openSet = new Set();
const launching = new Set();
const busy = new Map();       // id -> texte (warm, import…)
const running = new Map();    // id -> { child, relay }

function send(ch, data) {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(ch, data);
}

function publicState({ withLogs = true } = {}) {
  const b = browsers.detect(store.settings.browserPath);
  const { dotbToken, gbKey, discordHook, ...settings } = store.settings;
  return {
    profiles: store.profiles.map((p) => {
      const px = proxy.parseProxy(p.proxy);
      return {
        ...p,
        port: portOf(p),
        open: openSet.has(p.id),
        launching: launching.has(p.id),
        busy: busy.get(p.id) || '',
        warmClock: warmClocks.get(p.id) || null, // chrono du warm chronométré (début + durée)
        px: px ? { scheme: px.scheme, host: px.host, port: px.port, user: px.user, auth: px.auth, label: proxy.label(px) } : null,
        relay: !!(running.get(p.id) && running.get(p.id).relay),
        health: computeHealth(p),
        shared: (() => { const x = sharedWith(p); return { ip: x.ip, ipWith: x.ipShared.map((q) => pcode(q)), fpWith: x.fpShared.map((q) => pcode(q)) }; })(),
        pubToday: p.dotbAccountId ? pubToday(p) : null,
        prudenceOn: prudenceActive(p),
      };
    }),
    extensions: store.extensions,
    dotbExtId: DOTB_EXT_ID,
    accounts: (store.accounts || []).map(({ password, ...a }) => ({ ...a, hasPassword: !!password })),
    planDays: PLAN_DAYS,
    reports: (store.reports || []).slice(-7),
    realIp,
    update: updateState,
    morningRunning,
    lot: lot && { on: lot.on, geste: lot.geste, label: lot.label, total: lot.total, n: lot.n, now: lot.now, bad: lot.bad },
    repairs: repair.last,
    file: [...openQueue],
    ramP: ramCache.data,
    autosBad: Object.fromEntries(Object.entries(autosBad).filter(([id]) => openSet.has(id)).map(([id, l]) => [id, autosDe(l)])),
    oublies: oublies.filter((id) => openSet.has(id)),
    dotbInstalling,
    dotbActivity: store.dotbActivity || {},
    dotbOverview: store.dotbOverview || null,
    settings: { ...settings, hasDotbToken: !!dotbToken, hasGbKey: !!gbKey, hasDiscord: !!discordHook, discordCats: { ...DEFAULT_CATS, ...(settings.discordCats || {}) }, gbLink: gbLinkState, systemDark: nativeTheme.shouldUseDarkColors },
    browser: b,
    relays: [...running.values()].filter((r) => r.relay).length,
    ...(withLogs ? { logs } : {}), // les lignes du journal arrivent déjà une par une (gb:log)
    dataDir: DATA_DIR,
    version: app.getVersion(),
  };
}
// 2.9.94 (Raphaël : « ça bug de ouf genre, améliore tout ça ») — anti-lag :
// on throttle les refresh d'UI à 200 ms au lieu de 30 ms (gain : /7 sur la fréquence des send),
// et on garde une version sérialisée du dernier state envoyé pour sauter les updates identiques
// (très fréquent quand plusieurs save() se succèdent sans rien changer de visible).
// Fenêtre réduite ou cachée : rien n'est calculé, l'interface est mise à jour quand elle revient.
let bcTimer = null, lastStateHash = '', bcMissed = false;
const uiHidden = () => !mainWindow || mainWindow.isDestroyed() || mainWindow.isMinimized() || !mainWindow.isVisible();
const broadcast = () => {
  if (uiHidden()) { bcMissed = true; return; }
  if (bcTimer) return;
  bcTimer = setTimeout(() => {
    bcTimer = null;
    if (uiHidden()) { bcMissed = true; return; }
    const s = publicState({ withLogs: false });
    const j = JSON.stringify(s);
    if (j === lastStateHash) return; // aucun changement visible → on évite un rerender inutile
    lastStateHash = j;
    send('gb:state', s);
  }, 400);
};
// Broadcast immédiat pour les gestes utilisateur (clic Ouvrir/Fermer) — pas de throttle.
const broadcastNow = () => {
  if (bcTimer) { clearTimeout(bcTimer); bcTimer = null; }
  const s = publicState({ withLogs: false });
  lastStateHash = JSON.stringify(s);
  send('gb:state', s);
};

// ── Détection des profils ouverts ─────────────────────
function portAlive(port) {
  return new Promise((resolve) => {
    const req = http.get({ host: '127.0.0.1', port, path: '/json/version', timeout: 600 }, (res) => {
      res.resume();
      resolve(res.statusCode === 200);
    });
    req.on('timeout', () => { req.destroy(); resolve(false); });
    req.on('error', () => resolve(false));
  });
}

async function waitAlive(port, ms = 25000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await portAlive(port)) return true;
    await sleep(500);
  }
  return false;
}

// Profils ouverts ou en cours de lancement : contrôlés à chaque passage. Profils fermés : toutes les 30 s
// (sous Windows, tester un port fermé est lent, et le faire pour tous les profils toutes les 3 s coûte cher).
let polling = false, lastFullPoll = 0;
const missedPolls = new Map(); // id -> contrôles ratés d'affilée
async function poll() {
  if (polling) return;
  polling = true;
  try {
    let changed = false;
    const full = Date.now() - lastFullPoll >= 30000;
    if (full) lastFullPoll = Date.now();
    const list = full ? store.profiles : store.profiles.filter((p) => openSet.has(p.id) || launching.has(p.id) || running.has(p.id));
    await Promise.all(list.map(async (p) => {
      const alive = await portAlive(portOf(p));
      // PC chargé : un navigateur ouvert peut répondre trop tard. S'il tourne encore, il faut 4 échecs
      // d'affilée avant de le dire fermé (sinon son relais proxy était coupé alors qu'il était ouvert).
      if (alive) missedPolls.delete(p.id);
      else if (openSet.has(p.id)) {
        const r = running.get(p.id);
        const exited = !!(r && r.child && (r.child.exitCode !== null || r.child.signalCode !== null));
        const n = (missedPolls.get(p.id) || 0) + 1;
        if (!exited && !userClosed.has(p.id) && n < 4) { missedPolls.set(p.id, n); return; }
        missedPolls.delete(p.id);
      }
      if (alive && !openSet.has(p.id)) {
        openSet.add(p.id); launching.delete(p.id); changed = true;
        // Profil ouvert (même avant cette version) : mémorisé pour être rouvert au démarrage de Windows
        if (!noDotbSessions.has(p.id) && !headlessIds.has(p.id) && !(store.keepOpen || []).includes(p.id)) { store.keepOpen = [...(store.keepOpen || []), p.id]; save(); }
      }
      if (!alive && openSet.has(p.id)) {
        openSet.delete(p.id);
        changed = true;
        const r = running.get(p.id);
        if (r && r.relay) r.relay.stop();
        running.delete(p.id);
        if (visible.has(p.id)) log(`${pcode(p)} fermé`);
        onProfileGone(p.id).catch(() => {});
      }
    }));
    if (changed) { broadcast(); gbPushSoon(); }
  } finally { polling = false; }
}

// ── Lancement d'un profil ─────────────────────────────
// Profil Sourcing SHEIN : Microsoft Edge normal (réglage « sourcingEdge », actif par défaut), dossier à part
// pour ne pas mélanger avec le dossier Brave existant (on peut revenir à Brave à tout moment).
const sourcingEdge = (p) => !!(p && p.sourcing && store.settings.sourcingEdge !== false && browsers.detectEdge());
const udir = (p) => (sourcingEdge(p) ? p.dir + '-edge' : p.dir);
// Choix du navigateur : Brave (par défaut) ou Chrome (réglage global browserEngine)
function browserFor(p) {
  if (sourcingEdge(p)) return browsers.detectEdge();
  const engine = store.settings.browserEngine || 'brave';
  const custom = store.settings.browserPath;
  // Si un chemin personnalisé est donné, on l'utilise tel quel
  if (custom) return browsers.detect(custom);
  // Sinon on force le navigateur choisi dans les paramètres
  const b = browsers.detect();
  if (!b) return null;
  if (engine === 'chrome') {
    // Cherche Chrome dans les candidats
    const all = [b]; // detect() retourne le premier trouvé
    // On re-détecte en cherchant spécifiquement Chrome
    const found = browsers.detect();
    // Forcer la détection Chrome
    const os_ = require('os');
    const fs_ = require('fs');
    const path_ = require('path');
    const home = os_.homedir();
    let chromePath = null;
    if (process.platform === 'win32') {
      const pf = process.env['PROGRAMFILES'] || 'C:\\Program Files';
      const pf86 = process.env['PROGRAMFILES(X86)'] || 'C:\\Program Files (x86)';
      const la = process.env['LOCALAPPDATA'] || path_.join(home, 'AppData', 'Local');
      for (const base of [pf, pf86, la]) {
        const p_ = path_.join(base, 'Google', 'Chrome', 'Application', 'chrome.exe');
        if (fs_.existsSync(p_)) { chromePath = p_; break; }
      }
    } else if (process.platform === 'darwin') {
      const p_ = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
      if (fs_.existsSync(p_)) chromePath = p_;
    } else {
      for (const p_ of ['/usr/bin/google-chrome', '/usr/bin/chromium']) {
        if (fs_.existsSync(p_)) { chromePath = p_; break; }
      }
    }
    if (chromePath) return { name: 'Chrome', path: chromePath };
    // Chrome introuvable, on tombe sur Brave
    return b;
  }
  return b;
}

function buildArgs(p, extra = [], { disableFeatures = [], locale } = {}) {
  const loc = locale || FP.localeFor('FR');
  const feats = [...disableFeatures];
  const eco = store.settings.ecoRam !== false ? [
    '--process-per-site',                       // un seul processus par site (gros gain de RAM)
    '--disk-cache-size=104857600',              // cache disque limité à 100 Mo
    '--disable-background-timer-throttling=false',
  ].filter((a) => !a.endsWith('=false')) : [];
  if (store.settings.ecoRam !== false) feats.push('Translate', 'MediaRouter', 'OptimizationHints', 'OptimizationGuideModelDownloading', 'AutofillServerCommunication');
  // v7 (27/12 23h50) : désactive l'émission des Client Hints HTTP headers (Sec-CH-UA...)
  // Brave envoyait "Sec-CH-UA: Brave;v=159" à chaque requête → fingerprint-scan.com Bot Score 100/100.
  // On fusionne avec les autres disable-features via feats pour éviter d'avoir plusieurs --disable-features.
  feats.push('UserAgentClientHint', 'UserAgentClientHintFullVersionList', 'UserAgentClientHintsGREASEUpdate');
  // v2.9.87 (28/12 — ERR_BLOCKED_BY_CLIENT DotB sur Chrome 128+) : combo d'approches pour forcer
  // --load-extension malgré les restrictions Chrome 128+. Policy registry est posée par prepareSession()
  // en amont ; ici on complète par les flags command line :
  //  - --allowlisted-extension-id=<ID1>,<ID2>... : whitelist explicite par ID (contourne certaines protections)
  //  - --extensions-on-chrome-urls : permet aux extensions d'injecter sur chrome:// URLs (utile pour DotB)
  //  - --disable-features=ExtensionManifestV2Disabled : restaure le support MV2 si DotB est en MV2
  const engine = store.settings.browserEngine || 'brave';
  const chromeExtArgs = [];
  if (engine === 'chrome' && !sourcingEdge(p)) {
    const extIds = store.extensions.filter((e) => e.enabled && e.webstoreId).map((e) => e.webstoreId);
    if (extIds.length) chromeExtArgs.push(`--allowlisted-extension-id=${extIds.join(',')}`);
    chromeExtArgs.push('--extensions-on-chrome-urls');
    feats.push('ExtensionManifestV2Disabled');
  }
  return [
    `--user-data-dir=${udir(p)}`,
    `--remote-debugging-port=${portOf(p)}`,
    '--no-first-run',
    '--no-default-browser-check',
    '--password-store=basic', // 22/12 : rend le dossier Chromium portable entre appareils (handoff) sans encryption liée au Keychain/DPAPI
    // Le warm tourne dans une fenêtre en arrière-plan : elle doit continuer à s'afficher, défiler et cliquer
    // (mode léger : seulement les profils qui en ont besoin ; les autres ralentissent quand ils sont cachés)
    ...(store.settings.lightMode && !p.dotbAuto && !p.sourcing && !noDotbSessions.has(p.id) ? [] : ['--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding']),
    '--disable-session-crashed-bubble',
    '--hide-crash-restore-bubble',
    `--lang=${loc.lang}`,
    `--accept-lang=${loc.accept}`,
    ...eco,
    ...chromeExtArgs,
    ...(feats.length ? [`--disable-features=${[...new Set(feats)].join(',')}`] : []),
    ...extra,
  ];
}

// v2.9.87 (28/12 — Chrome 128+ ignore --load-extension) : pose une Enterprise Policy Windows via registre
// qui whitelist les extensions de GB Browser. ExtensionInstallAllowlist indique à Chrome que ces IDs sont
// explicitement autorisés, ce qui permet à --load-extension de passer. La policy est posée dans HKCU donc
// n'affecte que l'utilisateur courant du VPS Windows, pas tout le système. Elle reste en place après GB
// Browser quit (bénin — autorise seulement nos propres extensions).
// v2.9.88 (28/12 14h — Raphaël, test manuel Chrome Web Store validé) : DotB est publiée sur le Chrome
// Web Store sous l'ID ancgmmmephcjikpmffmfinnlpamekedn, et l'install manuelle via
// https://chromewebstore.google.com/detail/dotb-automate-your-wardrobe/<ID> fonctionne parfaitement
// (extension signée Google = Chrome l'accepte sans dev mode ni restriction).
// On ajoute donc ExtensionInstallForcelist qui force Chrome à télécharger et installer automatiquement
// toute extension dont on connaît le webstoreId. Chrome tire les .crx signés depuis clients2.google.com
// (URL d'update officielle du Web Store). Résultat : au premier lancement de n'importe quel profil
// Chrome, DotB (et les autres extensions GB publiées) sont installées automatiquement, sans intervention
// manuelle sur les 34 profils. Chrome affiche "Géré par votre organisation" — c'est bénin, c'est la
// policy qui force l'install des extensions légitimes du Web Store.
// Les extensions GB sans webstoreId (ex : gb-helper locale pour le memory saver) continuent par
// --load-extension et bénéficient de l'ExtensionInstallAllowlist pour être autorisées en dev mode.
// Sur Mac/Linux, Chrome lit les policies ailleurs et le use case Vinted multi-comptes y est plus rare, on
// garde l'approche Preferences-only (déjà en place dans prepareSession).
const CHROME_WEBSTORE_UPDATE_URL = 'https://clients2.google.com/service/update2/crx';
let chromePolicyApplied = false;
async function ensureChromeExtensionPolicy() {
  if (process.platform !== 'win32') return;
  if (chromePolicyApplied) return;
  const engine = store.settings.browserEngine || 'brave';
  if (engine !== 'chrome') return;
  const extIds = store.extensions.filter((e) => e.enabled && e.webstoreId).map((e) => e.webstoreId);
  if (!extIds.length) return;
  try {
    const { spawnSync } = require('child_process');
    const base = 'HKCU\\Software\\Policies\\Google\\Chrome';
    // ExtensionInstallAllowlist : liste d'IDs explicitement autorisés (contourne le blocage dev mode
    // pour les extensions déjà présentes dans le profil ou chargées via --load-extension)
    spawnSync('reg', ['delete', `${base}\\ExtensionInstallAllowlist`, '/f'], { windowsHide: true });
    spawnSync('reg', ['add', `${base}\\ExtensionInstallAllowlist`, '/f'], { windowsHide: true });
    extIds.forEach((id, i) => {
      spawnSync('reg', ['add', `${base}\\ExtensionInstallAllowlist`, '/v', String(i + 1), '/t', 'REG_SZ', '/d', id, '/f'], { windowsHide: true });
    });
    // v2.9.88 : ExtensionInstallForcelist = force install depuis Chrome Web Store pour chaque webstoreId.
    // Format du value : "<extension_id>;<update_url>". Chrome télécharge le .crx signé et l'installe au
    // démarrage, sans dev mode ni intervention user. Marche pour TOUS les 34 profils d'un coup.
    spawnSync('reg', ['delete', `${base}\\ExtensionInstallForcelist`, '/f'], { windowsHide: true });
    spawnSync('reg', ['add', `${base}\\ExtensionInstallForcelist`, '/f'], { windowsHide: true });
    extIds.forEach((id, i) => {
      const value = `${id};${CHROME_WEBSTORE_UPDATE_URL}`;
      spawnSync('reg', ['add', `${base}\\ExtensionInstallForcelist`, '/v', String(i + 1), '/t', 'REG_SZ', '/d', value, '/f'], { windowsHide: true });
    });
    // ExtensionAllowedTypes : autorise les types "extension" (pas themes, pas hosted_app etc.)
    spawnSync('reg', ['delete', `${base}\\ExtensionAllowedTypes`, '/f'], { windowsHide: true });
    spawnSync('reg', ['add', `${base}\\ExtensionAllowedTypes`, '/f'], { windowsHide: true });
    spawnSync('reg', ['add', `${base}\\ExtensionAllowedTypes`, '/v', '1', '/t', 'REG_SZ', '/d', 'extension', '/f'], { windowsHide: true });
    // DeveloperToolsAvailability : autorise DevTools (1 = toujours)
    spawnSync('reg', ['add', base, '/v', 'DeveloperToolsAvailability', '/t', 'REG_DWORD', '/d', '1', '/f'], { windowsHide: true });
    chromePolicyApplied = true;
    log(`Policy Chrome écrite — ${extIds.length} extensions auto-installées depuis le Web Store (DotB & co)`);
  } catch (e) {
    log(`Policy Chrome : écriture échouée — ${e.message}`, 'warn');
  }
}

// v2.9.88 : helper pour désactiver la Policy (utile quand l'utilisateur revient sur Brave et ne veut plus
// voir "Géré par votre organisation" sur son Chrome personnel). Appelé depuis l'UI Paramètres si besoin.
async function clearChromeExtensionPolicy() {
  if (process.platform !== 'win32') return;
  try {
    const { spawnSync } = require('child_process');
    const base = 'HKCU\\Software\\Policies\\Google\\Chrome';
    for (const sub of ['ExtensionInstallAllowlist', 'ExtensionInstallForcelist', 'ExtensionAllowedTypes']) {
      spawnSync('reg', ['delete', `${base}\\${sub}`, '/f'], { windowsHide: true });
    }
    spawnSync('reg', ['delete', base, '/v', 'DeveloperToolsAvailability', '/f'], { windowsHide: true });
    chromePolicyApplied = false;
    log('Policy Chrome retirée');
  } catch (e) {
    log(`Policy Chrome : suppression échouée — ${e.message}`, 'warn');
  }
}

// ── Empreinte : générée une fois par profil, cohérente avec le vrai PC ──
let realHw = null;
async function realHardware() {
  if (realHw) return realHw;
  const d = screen.getPrimaryDisplay();
  let vendor = 'intel';
  try {
    const info = await app.getGPUInfo('basic');
    const dev = (info.gpuDevice || []).find((g) => g.active) || (info.gpuDevice || [])[0];
    if (dev) vendor = FP.vendorFromId(dev.vendorId);
  } catch {}
  realHw = {
    width: Math.round(d.size.width * d.scaleFactor) >= d.size.width ? d.size.width : d.size.width,
    height: d.size.height,
    gpuVendor: vendor,
    cores: os.cpus().length,
  };
  return realHw;
}
async function ensureFingerprint(p) {
  // v7 (27/12 23h50, Raphaël, Bot Score 100/100 sur fingerprint-scan.com) : migration forcée de
  // TOUS les profils v3/v4/v5/v6 vers v7, car v6 laissait fuiter "Brave" via userAgentData.brands
  // synchrone + headers Sec-CH-UA HTTP. Sans migration, les comptes existants garderaient leur
  // ancien fingerprint vulnérable (seuls les NOUVEAUX profils bénéficieraient des fixes v7).
  // Les profils v7+ restent stables, aucune régénération inutile.
  if (p.fp && p.fp.v >= 7) return p.fp;
  const oldV = p.fp && p.fp.v ? p.fp.v : 'absent';
  p.fp = FP.generate(p.id + ':' + p.createdAt, { ...(await realHardware()), platform: process.platform });
  save();
  log(`${pcode(p)} : empreinte créée (v${p.fp.v}, ancien v${oldV}) — ${p.fp.mac ? 'vrai Mac (écran et carte graphique réels)' : `écran ${p.fp.screen.width}×${p.fp.screen.height}`}, ${p.fp.cores} cœurs, ${p.fp.memory} Go${p.fp.gpu ? ', ' + (p.fp.gpu.renderer.replace(/^ANGLE \(|, D3D11\)$/g, '').split(',')[1] || '').trim() : ''}`);
  return p.fp;
}

// ── Notifications Windows ─────────────────────────────
// Lien Discord chiffré par le système (DPAPI / Trousseau), lu une seule fois
let hookCache = null;
function discordUrl() {
  const raw = store.settings.discordHook;
  if (!raw) return '';
  if (hookCache && hookCache.raw === raw) return hookCache.url;
  let url = '';
  try { url = safeStorage.decryptString(Buffer.from(raw, 'base64')); } catch {}
  hookCache = { raw, url: validHook(url) ? url : '' };
  return hookCache.url;
}
const discord = new Discord({ getUrl: discordUrl, getCats: () => store.settings.discordCats, machine: os.hostname(), log: (m, l) => log(m, l) });

function notify(title, body) {
  try { alertOut(title, body); } catch {}
  if (store.settings.notify === false) return;
  try {
    if (!Notification.isSupported()) return;
    const n = new Notification({ title, body, icon: assetPath('icon.png') });
    n.on('click', () => { if (mainWindow) { if (mainWindow.isMinimized()) mainWindow.restore(); mainWindow.show(); mainWindow.focus(); } });
    n.show();
  } catch {}
}

// N'ouvre que les pages demandées : pas de restauration de l'ancienne session (about:blank, warm…)
// 10/12 : fuite WebRTC vue sur IPFighter (vraie IP de la box au lieu du proxy). Le switch --force-webrtc-ip-handling-policy
// n'a plus d'effet sur Chrome récent (testé sur Chrome 158) ; la préférence du profil, elle, bloque tout le trafic WebRTC hors proxy.
function lockWebrtc(p) {
  // Toujours (proxy renseigné dans GB ou non : un proxy réglé ailleurs passait à côté)
  const prof = path.join(udir(p), 'Default');
  const prefFile = path.join(prof, 'Preferences');
  try {
    fs.mkdirSync(prof, { recursive: true });
    let prefs = {};
    if (fs.existsSync(prefFile)) prefs = JSON.parse(fs.readFileSync(prefFile, 'utf8'));
    prefs.webrtc = { ...(prefs.webrtc || {}), ip_handling_policy: 'disable_non_proxied_udp', multiple_routes_enabled: false, nonproxied_udp_enabled: false };
    fs.writeFileSync(prefFile, JSON.stringify(prefs));
  } catch (e) { log(`${pcode(p)} : blocage WebRTC — ${e.message}`, 'warn'); }
}

function prepareSession(p, locale) {
  const prof = path.join(udir(p), 'Default');
  try {
    for (const f of ['Sessions', 'Current Session', 'Current Tabs', 'Last Session', 'Last Tabs']) {
      fs.rmSync(path.join(prof, f), { recursive: true, force: true });
    }
    const prefFile = path.join(prof, 'Preferences');
    fs.mkdirSync(prof, { recursive: true });
    let prefs = {};
    if (fs.existsSync(prefFile)) prefs = JSON.parse(fs.readFileSync(prefFile, 'utf8'));
    prefs.session = { ...(prefs.session || {}), restore_on_startup: 5 };
    // 2.9.10 : langues du profil = celles envoyées par --accept-lang (GB Analyseur 20/11 : Edge annonçait « fr » seul
    // sur la 1re page d'une fenêtre puis « fr-FR,fr,en-US,en » ensuite — incohérence visible par les sites).
    if (locale && locale.accept) prefs.intl = { ...(prefs.intl || {}), accept_languages: locale.accept, selected_languages: locale.accept };
    prefs.profile = prefs.profile || {};
    prefs.profile.exit_type = 'Normal';
    prefs.profile.exited_cleanly = true;
    if (store.settings.allow3pCookies !== false) {
      // Autorise les cookies tiers (Brave/Chrome les bloquent par défaut) : le warm en récolte plus
      prefs.profile.cookie_controls_mode = 0;
      prefs.profile.block_third_party_cookies = false;
      prefs.profile.default_content_setting_values = { ...(prefs.profile.default_content_setting_values || {}), cookies: 1 };
    }
    // v2.9.86 (28/12 — Raphaël, ERR_BLOCKED_BY_CLIENT sur chrome-extension://.../dotb.html côté Chrome) :
    // Chrome 127+ ignore silencieusement --load-extension pour un utilisateur normal → DotB (et toutes les
    // extensions GB) ne se chargent pas. Google exige que « Mode développeur » soit ON dans chrome://extensions/
    // pour autoriser --load-extension. On force la préférence correspondante dans le profil Chrome.
    // Sur Brave (ou profil Sourcing Edge), ce flag n'est pas requis — on ne le pose que pour Chrome.
    const engine = store.settings.browserEngine || 'brave';
    const isChrome = engine === 'chrome' && !sourcingEdge(p);
    if (isChrome) {
      prefs.extensions = prefs.extensions || {};
      prefs.extensions.ui = { ...(prefs.extensions.ui || {}), developer_mode: true };
    }
    // Boucliers Brave coupés sur Vinted (et DotB) : la page se comporte comme chez un utilisateur normal,
    // et Brave ne brouille pas l'empreinte que GB applique déjà. Ils restent actifs sur les autres sites (warm).
    const isBrave = engine === 'brave' && !sourcingEdge(p);
    if (isBrave && store.settings.shieldsOffVinted !== false) {
      const cs = prefs.profile.content_settings = prefs.profile.content_settings || {};
      const ex = cs.exceptions = cs.exceptions || {};
      const sh = ex.braveShields = ex.braveShields || {};
      const now = String(Date.now() * 1000 + 11644473600000000);
      for (const host of ['www.vinted.fr', 'vinted.fr', 'dotb.io', 'www.dotb.io']) sh[`*://${host}/*,*`] = { last_modified: now, setting: 2 };
    }
    // Boucliers coupés partout (option) : Brave se comporte comme un navigateur classique, rien n'est bloqué
    // (cookies, pubs, mesures d'audience) — le warm récolte un maximum de cookies.
    if (isBrave) {
      const cs = prefs.profile.content_settings = prefs.profile.content_settings || {};
      const ex = cs.exceptions = cs.exceptions || {};
      const sh = ex.braveShields = ex.braveShields || {};
      if (store.settings.shieldsOffAll !== false) sh['*,*'] = { last_modified: String(Date.now() * 1000 + 11644473600000000), setting: 2 };
      else delete sh['*,*'];
    }
    // Économiseur de mémoire de Brave : met en veille les onglets inactifs (sauf Vinted et DotB, protégés par l'extension GB)
    const ms = store.settings.memorySaver !== false ? 1 : 0;
    prefs.performance_tuning = {
      ...(prefs.performance_tuning || {}),
      high_efficiency_mode: { ...((prefs.performance_tuning || {}).high_efficiency_mode || {}), state: ms },
      memory_saver_mode: { ...((prefs.performance_tuning || {}).memory_saver_mode || {}), state: ms },
    };
    fs.writeFileSync(prefFile, JSON.stringify(prefs));
  } catch (e) { log(`${pcode(p)} : préparation de session — ${e.message}`, 'warn'); }
}

const headlessIds = new Set(); // lancements invisibles (import, vérification) : jamais rouverts au démarrage
const noDotbSessions = new Set(); // profils ouverts par le warm : sans DotB (sinon DotB et le warm se gênent)
// 2.9.45 : petit message dans le journal pendant l'attente entre deux lancements
function busyNote(msg) { try { log(msg, 'info'); } catch {} }

// 2.9.92 : trouve l'adresse de la conversation Vinted de blocage pour un profil banni.
// Navigue vers /inbox, scanne les conversations système (Vinted Team / Support), trouve celle qui parle
// du blocage définitif (« compte bloqué », « suspendu », « décision définitive », « permanently ») et renvoie son URL.
// Fonctionne sur le profil déjà ouvert ; si fermé, l'ouvre en mode recours only sans navigation.
async function findBlockingConvUrl(id) {
  const p = findProfile(id);
  if (!p) throw new Error('Profil introuvable');
  if (!(await portAlive(portOf(p)))) {
    const r = await openProfile(id, { recoursOnly: true, url: 'https://www.vinted.fr/inbox' });
    if (!r.ok) throw new Error(r.error || 'Ouverture impossible');
    await sleep(12000); // laisse l'inbox charger
  }
  const c = await CDP.forPort(portOf(p));
  try {
    const { targetInfos } = await c.send('Target.getTargets');
    const pages = targetInfos.filter((t) => t.type === 'page' && /vinted\./i.test(t.url || ''));
    if (!pages.length) throw new Error('Aucun onglet Vinted');
    // Si on n'est pas sur /inbox, on y va dans l'onglet actif
    let target = pages.find((t) => /\/inbox/.test(t.url || '')) || pages[0];
    if (!/\/inbox/.test(target.url || '')) {
      const { sessionId } = await c.send('Target.attachToTarget', { targetId: target.targetId, flatten: true });
      await c.send('Page.navigate', { url: 'https://www.vinted.fr/inbox' }, sessionId).catch(() => {});
      await c.send('Target.detachFromTarget', { sessionId }).catch(() => {});
      await sleep(5000);
    }
    const { sessionId } = await c.send('Target.attachToTarget', { targetId: target.targetId, flatten: true });
    // Script : parcourt les liens vers des conversations, cherche ceux dont l'aperçu mentionne un blocage définitif.
    // Priorité au plus récent en haut de la liste. Marche sur l'inbox Vinted actuel ; tolère les variantes de wording.
    const expr = `(() => {
      try {
        // Les liens vers une conv ressemblent à /inbox/{uuid} ; on prend ceux visibles dans la liste de gauche
        const re = /\\/inbox\\/[0-9a-f-]{20,}/i;
        const links = [...document.querySelectorAll('a[href]')].filter((a) => re.test(a.getAttribute('href') || ''));
        if (!links.length) return { error: 'pas de conversation dans l inbox (deconnecte ?)' };
        // Mots-clés qui identifient un blocage définitif. Accents optionnels pour tolérer les variations.
        // Anglais/allemand/espagnol/italien ajoutés au cas où le compte a changé de langue.
        const norm = (s) => s.normalize('NFD').replace(/[\\u0300-\\u036f]/g, '').toLowerCase();
        const banWords = ['compte bloque', 'compte suspendu', 'compte desactive', 'bloque definitivement', 'definitivement bloque', 'suspendu definitivement', 'activite frauduleuse', 'account blocked', 'account suspended', 'permanently blocked', 'permanently suspended', 'konto gesperrt', 'konto deaktiviert', 'cuenta bloqueada', 'cuenta suspendida', 'account bloccato'];
        const sysWords = ['vinted team', 'vinted support', 'equipe vinted', 'equipo vinted', 'vinted-team'];
        // Pour chaque conv, on prend le texte de son conteneur parent (nom + aperçu du dernier message)
        const scored = links.map((a) => {
          let ctx = a;
          for (let k = 0; k < 5 && ctx.parentElement; k++) ctx = ctx.parentElement;
          const raw = (ctx.textContent || '').trim().replace(/\\s+/g, ' ');
          const t = norm(raw);
          const href = a.getAttribute('href');
          const match = banWords.some((w) => t.includes(w));
          const sys = sysWords.some((w) => t.includes(w));
          const y = a.getBoundingClientRect().top;
          return { href, txt: raw.slice(0, 200), match, sys, y };
        }).filter((x) => x.match);
        if (!scored.length) return { error: 'aucune conv ne mentionne un blocage' };
        // Préfère une conv Vinted Team (sys) ; sinon la plus haute dans la liste
        scored.sort((a, b) => (Number(b.sys) - Number(a.sys)) || (a.y - b.y));
        const best = scored[0];
        const abs = new URL(best.href, location.origin).toString();
        return { url: abs, preview: best.txt, isSystem: best.sys };
      } catch (e) { return { error: e.message }; }
    })()`;
    const r = await c.send('Runtime.evaluate', { expression: expr, returnByValue: true }, sessionId);
    await c.send('Target.detachFromTarget', { sessionId }).catch(() => {});
    const v = r && r.result && r.result.value;
    if (!v) throw new Error('réponse illisible');
    if (v.error) throw new Error(v.error);
    if (!v.url) throw new Error('URL non trouvée');
    log(`${pcode(p)} : conversation de blocage trouvée (${v.isSystem ? 'système' : 'autre'}) — ${v.url}`, 'success');
    return v.url;
  } finally {
    c.close();
  }
}

// 2.9.92 : orchestration complète d'un recours — ouvre le profil (recours only), trouve la conv de blocage
// si l'URL n'est pas déjà connue, navigue vers la conv, puis pré-remplit le formulaire. Fire-and-forget.
const recoursEnCours = new Set(); // deux clics de suite : un seul parcours
async function runRecoursFlow(id) {
  if (recoursEnCours.has(id)) return;
  recoursEnCours.add(id);
  try { await recoursFlow(id); } finally { recoursEnCours.delete(id); }
}
const CONV = /vinted\.[a-z.]+\/inbox\/([0-9a-z-]{6,})/i;
/** Où en est l'utilisateur ? Sur le formulaire, ou dans un message ouvert. */
const surRecours = (p, quoi) => withPage(p, async (_, pages) => pages.some((x) => (quoi === 'formulaire' ? PAGE_RECOURS : CONV).test(x.url || ''))).catch(() => false);
async function recoursFlow(id) {
  const p = findProfile(id);
  if (!p) throw new Error('Profil introuvable');
  setTimeout(() => guetterRecours(id).catch(() => {}), 20000);
  // 1) Ouvre le profil si fermé — démarre sur /inbox par défaut (on y cherchera la conv si besoin)
  if (!(await portAlive(portOf(p)))) {
    const openUrl = p.currentRecoursUrl || 'https://www.vinted.fr/inbox';
    const res = await openProfile(id, { recoursOnly: true, url: openUrl });
    if (!res.ok) throw new Error(res.error || 'Ouverture impossible');
    await sleep(15000); // laisse la page charger entièrement
  }
  // L'utilisateur est allé plus vite (formulaire ou message déjà ouvert) : on ne le ramène JAMAIS en arrière
  if (await surRecours(p, 'formulaire')) { guetterRecours(id).catch(() => {}); return; }
  // 2) Si on n'a pas l'URL de la conv, on la cherche dans l'inbox
  if (!p.currentRecoursUrl && !(await surRecours(p, 'message'))) {
    log(`${pcode(p)} : recherche de la conv de blocage dans /inbox…`, 'info');
    try {
      const url = await findBlockingConvUrl(id);
      p.currentRecoursUrl = url;
      save(); broadcast();
      if (await surRecours(p, 'formulaire') || await surRecours(p, 'message')) { guetterRecours(id).catch(() => {}); return; } // il a navigué pendant la recherche
      // 3) Navigue vers la conv trouvée
      const c = await CDP.forPort(portOf(p));
      try {
        const { targetInfos } = await c.send('Target.getTargets');
        const t = targetInfos.find((x) => x.type === 'page' && /vinted\./i.test(x.url || ''));
        if (t) {
          const { sessionId } = await c.send('Target.attachToTarget', { targetId: t.targetId, flatten: true });
          await c.send('Page.navigate', { url }, sessionId).catch(() => {});
          await c.send('Target.detachFromTarget', { sessionId }).catch(() => {});
          await sleep(7000);
        }
      } finally { c.close(); }
    } catch (e) {
      log(`${pcode(p)} : conv de blocage non trouvée (${e.message}) — rédige à la main depuis l'inbox`, 'warn');
      return;
    }
  }
  // 4) Pré-remplit (clique Faire appel, sélectionne le motif, colle le texte)
  await sleep(2000);
  if (await surRecours(p, 'formulaire')) { guetterRecours(id).catch(() => {}); return; }
  const v = await prefillRecours(id).catch(() => null); // la page peut changer pendant le clic : le guet prend la suite
  if (!v || !(v.filled || v.deja)) guetterRecours(id).catch(() => {});
}

/** Texte neutre : le blocage, sa date, et ce que Vinted doit expliquer. N'affirme rien sur les articles ni sur les outils utilisés. */
function texteRecours(p) {
  // l'ancien modèle parlait de vide-greniers et de seconde main : jamais réutilisé, même enregistré
  const perso = String(store.settings.recoursTemplate || '').trim();
  if (perso && !/vide-grenier, braderies et chez des particuliers/.test(perso)) return perso;
  const compte = (p.vinted && p.vinted.login) || p.name, d = p.banDate && !Number.isNaN(Date.parse(p.banDate)) && p.banSource === 'saas' ? new Date(p.banDate).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Europe/Paris' }) : '';
  const motif = p.banSource === 'saas' && p.banReason ? ` Le motif indiqué est : « ${p.banReason} ».` : '';
  return ['Bonjour,', `Je conteste le blocage définitif de mon compte ${compte}${d ? `, notifié le ${d}` : ''}.${motif}`,
    'Je vous demande de réexaminer cette décision et de rétablir mon compte si aucun contenu illicite ni aucune infraction précise n’est établi.',
    'Le règlement européen sur les services numériques (UE 2022/2065) vous oblige à justifier votre décision. L’article 17 prévoit un exposé des motifs clair et spécifique. Merci donc de m’indiquer : les annonces concernées, les faits et circonstances retenus, la clause de vos conditions ou la loi appliquée, et si des moyens automatisés ont été utilisés pour détecter ou décider.',
    'L’article 14 vous impose d’appliquer vos restrictions de manière diligente, objective et proportionnée. L’article 20 impose que ma réclamation soit traitée de manière non arbitraire, et pas uniquement par des moyens automatisés. Sans faits précis ni preuves, un blocage définitif me paraît arbitraire et disproportionné.',
    'Je demande que mon dossier soit examiné par une personne et que la réponse soit motivée. À défaut, je me réserve la possibilité de saisir un organe de règlement extrajudiciaire des litiges, comme le prévoit l’article 21.', 'Merci pour votre réponse.'].join('\n\n');
}
const PAGE_RECOURS = /vinted\.[a-z.]+\/dsa\/notice_appeal/i;
/** L'utilisateur clique lui-même « Faire appel » : dès que le formulaire s'ouvre (10 min max), le texte s'y met. */
const guetRecours = new Set();
async function texteConv(c, t) {
  const { sessionId } = await c.send('Target.attachToTarget', { targetId: t.targetId, flatten: true });
  const r = await c.send('Runtime.evaluate', { expression: "JSON.stringify({ u: location.href, t: (document.querySelector('main') || document.body).innerText.slice(0, 20000) })", returnByValue: true }, sessionId, 10000).catch(() => null);
  await c.send('Target.detachFromTarget', { sessionId }).catch(() => {});
  try { return JSON.parse(r.result.value); } catch { return { u: '', t: '' }; }
}
async function noterConv(p, c, t) {
  const v = await texteConv(c, t), m = CONV.exec(v.u);
  if (!m || v.t.length < 80 || !/bloqu|suspend|d[ée]sactiv|blocked/i.test(v.t)) return;
  p.recoursConv = `https://www.vinted.fr/inbox/${m[1]}`; p.recoursAvant = v.t; save();
}
async function guetterRecours(id) {
  if (guetRecours.has(id)) return;
  guetRecours.add(id);
  try {
    for (const fin = Date.now() + 600e3; Date.now() < fin; await sleep(3000)) {
      const p = findProfile(id);
      if (!p || p.recoursStatus === 'sent' || !(await portAlive(portOf(p)))) return;
      const ici = await withPage(p, async (c, pages) => {
        const f = pages.find((x) => PAGE_RECOURS.test(x.url));
        if (f) { const m = /conversation_id=([0-9a-z-]{6,})/i.exec(f.url); if (m && !(p.recoursConv || '').includes(m[1])) { if (p.recoursConv) p.recoursAvant = null; p.recoursConv = `https://www.vinted.fr/inbox/${m[1]}`; save(); } return true; }
        const v = pages.find((x) => CONV.test(x.url));
        if (v) await noterConv(p, c, v); // le message du ban, tel qu'il est avant le recours
        return false;
      }).catch(() => false);
      if (ici) { await sleep(1500); const v = await prefillRecours(id).catch(() => null); if (v && (v.filled || v.deja)) return; }
    }
  } finally { guetRecours.delete(id); }
}

// ── Suivi des recours envoyés : une vérification par nuit, après la fermeture des comptes ──
/** Rangé : plus dans la liste ni sur le site, jamais rouvert. Rien n'est effacé tant que l'utilisateur ne clique pas « Supprimer ». */
function rangerProfil(p) {
  p.archived = true; p.archivedAt = new Date().toISOString(); p.recoursStatus = 'rejected';
  store.keepOpen = (store.keepOpen || []).filter((x) => x !== p.id); store.nightClosed = (store.nightClosed || []).filter((x) => x !== p.id);
  if (openSet.has(p.id)) closeProfile(p.id, { quiet: true }).catch(() => {});
}
async function ouvrirReponse(p) {
  if (!(await portAlive(portOf(p)))) {
    const r = await openProfile(p.id, { recoursOnly: true, url: p.recoursConv || 'https://www.vinted.fr/inbox' });
    if (!r.ok) throw new Error(r.error || 'ouverture impossible');
    await waitAlive(portOf(p), 20000);
  } else if (p.recoursConv) await withPage(p, (c) => c.send('Target.createTarget', { url: p.recoursConv }));
}
async function verifierRecours(p) {
  const dejaOuvert = openSet.has(p.id);
  try {
    if (!p.recoursConv) p.recoursConv = await findBlockingConvUrl(p.id).catch(() => null);
    await ouvrirReponse(p);
    let v = { u: '', t: '' };
    for (let i = 0; i < 10; i++) {
      await sleep(3000);
      v = await withPage(p, async (c, pages) => { const t = pages.find((x) => CONV.test(x.url || '')); return t ? texteConv(c, t) : { u: '', t: '' }; }).catch(() => v);
      if (CONV.test(v.u) && v.t.length > 200 && i >= 2) break;
    }
    p.recoursVuAt = new Date().toISOString();
    if (!CONV.test(v.u) || v.t.length < 80) { p.recoursNote = 'Message pas lisible : ouvre-le pour vérifier'; return 'illisible'; }
    const x = lireRecours(v.t, p.recoursAvant || '', p.recoursTexte || texteRecours(p)), qui = `${pcode(p)} ${p.name}`;
    p.recoursNote = x.extrait || '';
    if (x.etat === 'accepte') {
      Object.assign(p, { banned: false, banIgnore: new Date().toISOString(), banSource: null, banReason: null, recoursStatus: 'accepted' });
      notify('Recours accepté', `${qui} est débloqué par Vinted. Le profil est réactivé, tu peux le rouvrir.\n« ${x.extrait} »`);
    } else if (x.etat === 'refuse') {
      rangerProfil(p);
      notify('Recours refusé', `${qui} : Vinted garde le compte bloqué. Le profil est rangé dans « Terminés », il ne s’ouvrira plus.\n« ${x.extrait} »`);
    } else if (x.etat === 'a_lire' && p.recoursLu !== x.extrait) {
      p.recoursLu = x.extrait; // la même réponse n'est signalée qu'une fois
      notify('Recours : réponse à lire', `${qui} : ouvre « Voir la réponse » dans GB Browser.\n« ${x.extrait} »`);
    }
    if (!p.recoursAvant) p.recoursAvant = v.t; // recours envoyé avant cette version : le point de départ est aujourd'hui
    return x.etat;
  } finally {
    save(); broadcast();
    if (!dejaOuvert) { await closeProfile(p.id, { quiet: true }).catch(() => {}); }
  }
}
let suiviBusy = false;
async function suiviRecours() {
  if (suiviBusy) return { ok: false, error: 'Vérification déjà en cours' };
  suiviBusy = true;
  const l = store.profiles.filter((p) => p.banned && !p.archived && p.recoursStatus === 'sent'), n = {};
  try {
    for (const p of l) {
      if (busy.has(p.id) || launching.has(p.id)) continue;
      const e = await verifierRecours(p).catch((err) => { log(`${pcode(p)} : vérification du recours impossible (${err.message})`, 'warn'); return 'illisible'; });
      n[e] = (n[e] || 0) + 1;
      await sleep(5000);
    }
    if (l.length) log(`Recours vérifiés : ${l.length} · ${['accepte', 'refuse', 'a_lire', 'attente', 'illisible'].filter((k) => n[k]).map((k) => `${n[k]} ${{ accepte: 'accepté(s)', refuse: 'refusé(s)', a_lire: 'à lire', attente: 'sans réponse', illisible: 'pas lisible(s)' }[k]}`).join(', ')}`, 'info');
    return { ok: true, total: l.length, ...n };
  } finally { suiviBusy = false; }
}

// 2.9.90/91 : pré-remplissage du formulaire « Faire appel » de Vinted.
// Priorité au texte custom poussé par le SaaS (currentRecoursText, personnalisé par compte) sur le template global.
// Si on est sur une conv Vinted (/inbox/{uuid}) et que le bouton « Faire appel » n'a pas encore été cliqué,
// le script le trouve et le clique pour ouvrir le formulaire, PUIS pré-remplit.
// Jamais d'envoi automatique — l'utilisateur relit et clique Envoyer lui-même (un seul recours par compte).
async function prefillRecours(id) {
  const p = findProfile(id);
  if (!p || !(await portAlive(portOf(p)))) throw new Error('Profil fermé');
  // Priorité : texte poussé par le SaaS pour ce compte, sinon motif → mapping, sinon template global.
  const text = (p.currentRecoursText || texteRecours(p)).trim();
  if (!text) throw new Error('Pas de texte de recours disponible (SaaS ou Paramètres)');
  const motif = p.currentRecoursMotif || null; // 'contrefacon', 'automatisation', 'article', 'autre', ou null
  const c = await CDP.forPort(portOf(p));
  try {
    const { targetInfos } = await c.send('Target.getTargets');
    const pages = targetInfos.filter((t) => t.type === 'page' && /vinted\./i.test(t.url || ''));
    if (!pages.length) throw new Error('Aucun onglet Vinted ouvert');
    { const v = pages.find((t) => CONV.test(t.url || '')); if (v && !pages.some((t) => PAGE_RECOURS.test(t.url || ''))) await noterConv(p, c, v).catch(() => {}); }
    // Préfère une conv /inbox/{uuid} si plusieurs onglets Vinted ouverts
    const target = pages.find((t) => PAGE_RECOURS.test(t.url || '')) || pages.find((t) => /\/inbox\//.test(t.url || '')) || pages[0];
    const { sessionId } = await c.send('Target.attachToTarget', { targetId: target.targetId, flatten: true });
    // Script :
    //  1) essaie d'ouvrir le formulaire via un bouton « Faire appel » / « Make an appeal » / « Contester » si présent
    //  2) attend un peu que le formulaire se monte
    //  3) sélectionne le motif approprié (radio ou bouton) si possible
    //  4) pré-remplit le textarea le plus grand avec le texte
    const expr = `(async () => {
      try {
        const txt = ${JSON.stringify(text)};
        const wantedMotif = ${JSON.stringify(motif)};
        const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
        const isVisible = (el) => {
          if (!el) return false;
          const r = el.getBoundingClientRect();
          return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== 'hidden' && getComputedStyle(el).display !== 'none';
        };
        // 1) Bouton « Faire appel »
        let appealClicked = false;
        const surFormulaire = /\\/dsa\\/notice_appeal/i.test(location.pathname); // déjà sur le formulaire : AUCUN clic, un bouton « Contester » l'enverrait
        const appealRe = /faire\\s*appel|make\\s*an?\\s*appeal|contester|appeal|dispute|einspruch/i;
        const clickables = [...document.querySelectorAll('button, a, [role="button"]')].filter(isVisible);
        const appealBtn = !surFormulaire && !clickables.some((b) => b.type === 'submit' && appealRe.test(b.textContent || '')) && clickables.find((b) => appealRe.test((b.textContent || '').trim()));
        if (appealBtn) { appealBtn.click(); appealClicked = true; await sleep(1500); }
        // 2) Motif — tente de matcher un bouton/radio par son libellé
        let motifSet = false;
        if (wantedMotif && !surFormulaire) {
          const motifRegex = {
            contrefacon: /contrefa[cç]on|counterfeit|f[aä]lschung/i,
            automatisation: /automatisation|automation|bot/i,
            article: /article\\s*(pas|non)\\s*conforme|not\\s*(as\\s*)?described|artikel\\s*entspricht/i,
            autre: /^autre$|^other$|^sonstige$/i,
          }[wantedMotif];
          if (motifRegex) {
            const choices = [...document.querySelectorAll('button, [role="button"], label, [role="radio"]')].filter(isVisible);
            const match = choices.find((b) => motifRegex.test((b.textContent || '').trim()));
            if (match) { match.click(); motifSet = true; await sleep(400); }
          }
        }
        // 3) Textarea : le plus grand et visible, qui n'est pas déjà bien rempli
        const areas = [...document.querySelectorAll('textarea, [contenteditable="true"]')].filter((t) => {
          if (!isVisible(t)) return false;
          const r = t.getBoundingClientRect();
          return r.width > 100 && r.height > (surFormulaire ? 10 : 50); // champ d'une ou deux lignes sur le formulaire Vinted
        }).sort((a, b) => (b.offsetHeight * b.offsetWidth) - (a.offsetHeight * a.offsetWidth));
        let filled = false, deja = false;
        if (areas.length) {
          const ta = areas[0];
          const current = ta.value !== undefined ? ta.value : ta.textContent;
          deja = !!current && current.trim().length >= 20; // du texte écrit à la main n'est jamais remplacé
          if (!deja) {
            if (ta.tagName === 'TEXTAREA') {
              const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set;
              setter.call(ta, txt);
            } else { ta.textContent = txt; }
            ta.dispatchEvent(new Event('input', { bubbles: true }));
            ta.dispatchEvent(new Event('change', { bubbles: true }));
            ta.focus();
            filled = true;
          }
        }
        return { appealClicked, motifSet, filled, deja, areas: areas.length, url: location.href };
      } catch (e) { return { error: e.message }; }
    })()`;
    const r = await c.send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true }, sessionId);
    await c.send('Target.detachFromTarget', { sessionId }).catch(() => {});
    const v = r && r.result && r.result.value;
    if (v && v.error) throw new Error(v.error);
    const bits = [];
    if (v && v.appealClicked) bits.push('bouton « Faire appel » cliqué');
    if (v && v.motifSet) bits.push(`motif « ${motif} » sélectionné`);
    if (v && v.filled) bits.push('texte pré-rempli');
    if (bits.length) log(`${pcode(p)} : ${bits.join(', ')}. Relis tout, puis envoie toi-même`, 'success');
    else log(`${pcode(p)} : rien à pré-remplir sur cette page (va sur la conv de blocage puis clique « Pré-remplir »)`, 'warn');
    return v;
  } finally {
    c.close();
  }
}

async function openProfile(id, { force = false, url = null, headless = false, noDotb = false, recoursOnly = false } = {}) {
  const p = findProfile(id);
  if (!p) return { ok: false, error: 'Profil introuvable' };
  if (!force && (openSet.has(id) || launching.has(id))) return { ok: true };
  // 2.9.90 : un profil banni à vie ne se lance QUE pour envoyer son recours (ni auto-restart, ni warm, ni DotB).
  // L'utilisateur voit le badge rouge « Recours à faire » et clique lui-même le bouton d'envoi.
  if (p.banned && !recoursOnly) {
    log(`${pcode(p)} : profil banni à vie — lancement ignoré (clique « Envoyer le recours » pour ouvrir en mode recours)`, 'warn');
    return { ok: false, error: 'Profil banni à vie — ouvrir en mode recours seulement' };
  }
  // En mode recours : pas de DotB, ouverture sur la conv Vinted du blocage (priorité à l'URL du SaaS
  // si fournie), puis pré-remplissage avec le texte custom ou le template global.
  if (recoursOnly) {
    noDotb = true;
    noDotbSessions.add(id);
    url = url || p.currentRecoursUrl || store.settings.recoursUrl || 'https://www.vinted.fr/inbox';
  }

  const b = browserFor(p);
  if (!b) {
    log(`${(store.settings.browserEngine || 'brave') === 'chrome' ? 'Chrome' : 'Brave'} introuvable — indique le chemin dans Paramètres`, 'error');
    return { ok: false, error: `${(store.settings.browserEngine || 'brave') === 'chrome' ? 'Chrome' : 'Brave'} introuvable. Installe-le ou indique le chemin dans Paramètres.` };
  }

  if (force) {
    log(`${pcode(p)} : ouverture forcée (fermeture des processus restants, suppression des verrous)`, 'warn');
    await closeProfile(id, { quiet: true });
    await browsers.killByUserDataDir(udir(p));
    await sleep(800);
    browsers.removeLocks(udir(p));
  }

  fs.mkdirSync(udir(p), { recursive: true });
  const extra = [];
  const disableFeaturesProxy = []; // flags features liées au verrou anti-fuite IPv6 (ajoutés si proxy actif)

  // Proxy
  let relay = null;
  const parsed = proxy.parseProxy(p.proxy);
  if (p.proxy && !parsed) return { ok: false, error: `${pcode(p)} : proxy illisible (${p.proxy})` };
  if (parsed) {
    if (parsed.auth) {
      try { relay = await proxy.startRelay(parsed); } catch (e) { return { ok: false, error: `Relais proxy impossible : ${e.message}` }; }
      extra.push(`--proxy-server=http://127.0.0.1:${relay.port}`);
    } else {
      extra.push(`--proxy-server=${parsed.scheme}://${parsed.host}:${parsed.port}`);
    }
    extra.push('--proxy-bypass-list=<-loopback>');
    extra.push('--force-webrtc-ip-handling-policy=disable_non_proxied_udp');
    // 19/12 (Raphaël, fuite IPv6 Orange visible sur iphey.com même avec proxy) : verrous anti-contournement.
    // QUIC (UDP) et DNS-over-HTTPS peuvent ouvrir des connexions directes IPv6 qui court-circuitent le proxy HTTP.
    // 23/12 : --disable-background-networking RETIRÉ car cause des crashes aléatoires de Brave sur certains sites
    // (orange.fr, carrefour.fr). Les proxies IPv4-only (IPRoyal) ne risquent pas de fuite IPv6, ce flag est superflu.
    extra.push('--disable-quic');
    extra.push('--dns-prefetch-disable');
    disableFeaturesProxy.push('DnsOverHttps', 'DnsOverHttpsUpgrade', 'AsyncDns');
  }

  // Extensions
  const disableFeatures = [...disableFeaturesProxy];
  if (p.sourcing) noDotb = true; // profil Sourcing SHEIN : pas de DotB
  if (noDotb) noDotbSessions.add(id); else noDotbSessions.delete(id);
  if (headless) headlessIds.add(id); else headlessIds.delete(id);
  for (const e of store.extensions) if (e.enabled && fs.existsSync(e.path)) exts.fixDefaultLocale(e.path); // 2.9.48 : « default_locale » manquant
  const extPaths = store.extensions.filter((e) => e.enabled && fs.existsSync(e.path) && !(noDotb && e.webstoreId === DOTB_EXT_ID) && (!e.gbSourcing || p.sourcing)).map((e) => e.path);
  if (store.settings.memorySaver !== false && !headless) extPaths.push(assetPath('gb-helper'));
  if (extPaths.length) {
    extra.push(`--load-extension=${extPaths.join(',')}`);
    disableFeatures.push('DisableLoadExtensionCommandLineSwitch');
  }

  // Langue alignée sur le pays du proxy (testé si besoin)
  if (parsed && !headless) {
    const t = p.proxyTest;
    if (!t || !t.ok || !t.timezone || Date.now() - Date.parse(t.at || 0) > 12 * 3600e3) {
      const res = await proxy.testProxy(parsed, store.settings.proxyTimeout);
      p.proxyTest = { ...res, at: new Date().toISOString() };
      recordIp(p, res);
      save();
      if (!res.ok) {
        log(`${pcode(p)} : proxy hors ligne (${res.error}) — le profil s’ouvre quand même mais n’aura pas Internet`, 'warn');
        notify('Proxy hors ligne', `${pcode(p)} ${p.name} : ${res.error}`);
      } else regle('Proxy de nouveau en ligne', `${pcode(p)} ${p.name} : le proxy répond.`);
    }
  }
  const geo = parsed && p.proxyTest && p.proxyTest.ok ? p.proxyTest : null;
  const locale = FP.localeFor(geo ? geo.countryCode : 'FR');

  // Pages à ouvrir : ouvertes par GB après la mise en place de l'empreinte
  // Profil Sourcing SHEIN : il s'ouvre sur SHEIN, jamais sur Vinted
  // 10/12 (Raphaël : « il faut vraiment Google ») : à l'ouverture normale, jamais Vinted en direct — Google d'abord.
  // Vinted ne s'ouvre que via une action explicite (DotB, warm, préparation création de compte, « ouvrir l'URL »).
  const noVinted = (l) => (l || []).filter((u) => u && !/(^|\/\/|\.)vinted\./i.test(u));
  const pages = url ? [url] : p.sourcing ? ['https://fr.shein.com/']
    : (() => { const l = noVinted([...(p.startUrl ? [p.startUrl] : []), ...(store.settings.startUrls || [])]); return l.length ? [...new Set(l)] : ['https://www.google.fr/']; })();
  if (headless) { extra.push('--headless=new'); extra.push(url || 'about:blank'); }
  else { extra.push('about:blank'); prepareSession(p, locale); }
  lockWebrtc(p); // après prepareSession (qui réécrit les préférences)
  // v2.9.87 : si Chrome, pose la policy registry Windows pour whitelister les extensions GB (une seule fois par session)
  await ensureChromeExtensionPolicy();

  launching.add(id);
  broadcast();
  if (!headless) log(`${pcode(p)} ${p.name} : ouverture (${b.name}${sourcingEdge(p) ? ' sans empreinte modifiée' : ''}, port ${portOf(p)}${parsed ? ', proxy ' + proxy.label(parsed) : ', IP réelle'})`);

  let child;
  try {
    child = spawn(b.path, buildArgs(p, extra, { disableFeatures, locale }), { detached: false, stdio: 'ignore' });
  } catch (e) {
    launching.delete(id);
    if (relay) relay.stop();
    broadcast();
    log(`${pcode(p)} : échec du lancement — ${e.message}`, 'error');
    return { ok: false, error: e.message };
  }
  child.on('error', (e) => {
    launching.delete(id);
    log(`${pcode(p)} : échec du lancement — ${e.message}`, 'error');
    broadcast();
  });
  running.set(id, { child, relay });
  if (store.settings.lightMode) optimize.setPriority(child.pid, 'PRIORITY_BELOW_NORMAL'); // le reste du PC passe avant
  if (!headless && !noDotb && !(store.keepOpen || []).includes(id)) { store.keepOpen = [...(store.keepOpen || []), id]; save(); }
  if (!headless) {
    child.on('exit', (code, signal) => { lastExit.set(id, { code, signal, at: Date.now() }); });
    p.lastOpened = new Date().toISOString();
    save();
    visible.add(id);
    userClosed.delete(id);
    afterLaunch(id, pages, geo).catch((e) => log(`${pcode(p)} : démarrage — ${e.message}`, 'warn'));
    [3000, 8000, 20000].forEach((ms) => setTimeout(() => applyTaskbarIcon(id).catch(() => {}), ms));
  }

  setTimeout(() => { if (launching.delete(id)) broadcast(); }, 20000);
  if (!headless) {
    guardWelcomeTabs(id).catch(() => {});
    setTimeout(() => refreshVinted(id), 12000);
    setTimeout(() => refreshVinted(id), 40000);
  }
  setTimeout(poll, 1500);
  setTimeout(poll, 4000);
  return { ok: true };
}

const guardians = new Map();   // id -> Guardian
const vintedWatches = new Map(); // id -> VintedWatch (mouchard rate-limit Vinted, 31/12)
// Cooldown rate-limit Vinted : quand VintedWatch voit la page officielle « You are rate limited »,
// on pose une pause de 10 min sur ce profil pendant laquelle DotB et le warm ne se lancent pas.
// 31/12 (Raphaël) : 2 h était trop long en pratique — 10 min suffisent côté Vinted.
const vintedRateLimit = new Map(); // id -> expireAt (timestamp)
const RATE_COOLDOWN_MS = 10 * 60_000;
// 31/12 — File d'attente des warms (Raphaël, télécommande multi-profils « Warmer la sélection ») :
// max N warms simultanés par machine (défaut 2). Au-delà, les demandes attendent leur tour.
// Évite que 10 warms lancés en même temps multiplient les requêtes Vinted et déclenchent le rate-limit.
const warmInFlight = new Set();   // ids des profils en warm maintenant
const warmQueue = [];              // [{ id, options }] en attente
function maxParallelWarm() { return Math.max(1, Math.min(10, store.settings.warmParallel || 2)); }
function launchNextQueuedWarm() {
  while (warmInFlight.size < maxParallelWarm() && warmQueue.length) {
    const next = warmQueue.shift();
    runQueuedWarm(next.id, next.options).catch(() => {});
  }
}
async function runQueuedWarm(id, options) {
  warmInFlight.add(id);
  try { await warmProfile(id, options); }
  catch (e) { const p = findProfile(id); log(`${p ? pcode(p) : id} : warm ignoré — ${e.message}`, 'warn'); }
  finally { warmInFlight.delete(id); launchNextQueuedWarm(); }
}
/** Enfile un warm, ou le lance tout de suite si un slot est libre. Retourne le statut rapporté au SaaS. */
function enqueueWarm(id, options) {
  if (warmInFlight.has(id)) return { ok: false, result: 'déjà en warm' };
  if (warmQueue.some((q) => q.id === id)) return { ok: false, result: 'déjà en file d\'attente' };
  if (warmInFlight.size < maxParallelWarm()) {
    runQueuedWarm(id, options).catch(() => {});
    return { ok: true, result: `warm lancé (${options.minutes || 10} min)` };
  }
  warmQueue.push({ id, options });
  return { ok: true, result: `warm en file d'attente (${options.minutes || 10} min — position ${warmQueue.length}, ${warmInFlight.size} en cours)` };
}
const visible = new Set();     // profils ouverts avec fenêtre (pas les lancements en arrière-plan)
const userClosed = new Set();  // fermetures demandées (pas des plantages)
const crashLog = new Map();    // id -> [horodatages des relances]
const lastExit = new Map();
const managedTargets = new Set(); // onglets ouverts par GB : jamais fermés par le nettoyage des pages de bienvenue    // id -> { code, signal } du processus Brave lancé par GB

// ── Icône Vinted dans la barre des tâches (Windows) : un groupe par profil, logo Vinted + nom du profil ──
let vintedIco = null;
async function iconFile() {
  if (vintedIco && fs.existsSync(vintedIco)) return vintedIco;
  const dest = path.join(app.getPath('userData'), 'icons', 'vinted.ico');
  vintedIco = await winicon.fetchIcon('https://www.vinted.fr/favicon.ico', dest)
    || await winicon.fetchIcon('https://www.vinted.fr/apple-touch-icon.png', dest)
    || (fs.existsSync(assetPath('icon.ico')) ? assetPath('icon.ico') : null);
  return vintedIco;
}
async function applyTaskbarIcon(id) {
  if (process.platform !== 'win32') return;
  const p = findProfile(id), r = running.get(id);
  if (!p || !r || !r.child || !r.child.pid) return;
  // Profil Sourcing SHEIN : son propre logo (loupe + étiquette), même si le logo Vinted est désactivé
  const srcIco = p.sourcing && fs.existsSync(assetPath('sourcing.ico')) ? assetPath('sourcing.ico') : null;
  if (!srcIco && store.settings.vintedIcon === false) return;
  const ico = srcIco || await iconFile();
  if (!ico) return;
  const b = browserFor(p);
  winicon.apply(r.child.pid, { ico, appId: `GB.Profil.${p.num}`, name: `${pcode(p)} ${p.name}`, cmd: b && b.path ? `"${b.path}" --user-data-dir="${udir(p)}"` : '' });
}

async function afterLaunch(id, pages, geo) {
  const p = findProfile(id);
  if (!(await waitAlive(portOf(p), 30000))) throw new Error('le navigateur ne répond pas');
  // 1) Empreinte + fuseau horaire, appliqués avant toute page
  //    (pas pour le profil Sourcing sous Edge : on garde la vraie empreinte d'un Edge normal)
  //    Le blocage WebRTC (vraie IP) s'applique TOUJOURS, même empreinte désactivée ou profil Sourcing.
  {
    const withFp = store.settings.fpEnabled !== false && !sourcingEdge(p);
    try {
      const script = withFp ? FP.injectionScript(await ensureFingerprint(p), { rtcRelay: true }) : FP.rtcScript();
      const g = await new Guardian(portOf(p), { script, timezone: withFp ? geo && geo.timezone : null }).start();
      guardians.set(id, g);
    } catch (e) { log(`${pcode(p)} : empreinte / blocage WebRTC non appliqués — ${e.message}`, 'error'); }
  }
  // 1bis) Mouchard rate-limit Vinted : scanne les pages vinted.fr, logge le texte exact
  // et — si la page officielle « You are rate limited » est vue — stoppe DotB,
  // pose un cooldown de 10 min et notifie.
  try {
    const vw = await new VintedWatch(portOf(p), {
      log: (m, lvl) => log(`${pcode(p)} : ${m}`, lvl || 'warn'),
      onRateLimit: async ({ url, extrait, reseau }) => {
        const already = vintedRateLimit.get(id) || 0;
        vintedRateLimit.set(id, Date.now() + RATE_COOLDOWN_MS);
        if (already > Date.now()) return; // cooldown déjà en cours, on ne refait pas l'arrêt
        log(`${pcode(p)} : ⛔ rate-limit Vinted confirmé${reseau ? ' (HTTP 429)' : ''} — DotB stoppé, pause 10 min · ${url.slice(0, 120)}`, 'error');
        await stopDotbAuto(id).catch(() => {});
        try { notify('Vinted rate-limit', `${pcode(p)} ${p.name} : Vinted a bloqué l'accès pour cet ordinateur. DotB stoppé, pause de 10 min.${extrait ? '\n« ' + extrait + ' »' : ''}`); } catch {}
      },
    }).start();
    vintedWatches.set(id, vw);
  } catch (e) { log(`${pcode(p)} : mouchard Vinted non démarré — ${e.message}`, 'warn'); }
  // 2) Ouverture des pages de démarrage dans des onglets créés par GB,
  //    puis fermeture des onglets vides restants (about:blank, nouvel onglet…)
  const c = await CDP.forPort(portOf(p));
  try {
    const mine = new Set();
    for (const u of pages) {
      const { targetId } = await c.send('Target.createTarget', { url: 'about:blank' });
      mine.add(targetId);
      managedTargets.add(targetId);
      const { sessionId } = await c.send('Target.attachToTarget', { targetId, flatten: true });
      await c.send('Page.navigate', { url: u }, sessionId).catch(() => {});
      await c.send('Target.detachFromTarget', { sessionId }).catch(() => {});
    }
    const cleanup = async () => {
      const { targetInfos } = await c.send('Target.getTargets');
      const pagesNow = targetInfos.filter((t) => t.type === 'page');
      if (!pagesNow.some((t) => mine.has(t.targetId))) return;
      for (const t of pagesNow) {
        if (mine.has(t.targetId)) continue;
        if (/^(about:blank|chrome:\/\/newtab|brave:\/\/newtab|chrome:\/\/new-tab-page|chrome-search:)/.test(t.url || '') || !t.url) {
          await c.send('Target.closeTarget', { targetId: t.targetId }).catch(() => {});
        }
      }
    };
    await sleep(2500); await cleanup();
    // Contrôle : WebRTC est-il bien verrouillé dans les pages ? (résultat dans le Journal)
    try {
      const tid = [...mine][0];
      const { sessionId } = await c.send('Target.attachToTarget', { targetId: tid, flatten: true });
      const r = await c.send('Runtime.evaluate', { expression: 'self.RTCPeerConnection ? new RTCPeerConnection().getConfiguration().iceTransportPolicy : "absent"', returnByValue: true }, sessionId);
      await c.send('Target.detachFromTarget', { sessionId }).catch(() => {});
      const v = r && r.result && r.result.value;
      // Couche 2 (réglage du profil) testée seule, dans un « monde isolé » où le script GB n'est pas présent :
      // on interroge un vrai serveur STUN et on compte les adresses qui sortent.
      let leak = null;
      try {
        const s2 = (await c.send('Target.attachToTarget', { targetId: tid, flatten: true })).sessionId;
        const tree = await c.send('Page.getFrameTree', {}, s2);
        const w = await c.send('Page.createIsolatedWorld', { frameId: tree.frameTree.frame.id, worldName: 'gbcheck' }, s2);
        const rr = await c.send('Runtime.evaluate', { contextId: w.executionContextId, awaitPromise: true, returnByValue: true, expression: `(async () => {
          const pc = new RTCPeerConnection({ iceServers: [{ urls: 'stun:stun.l.google.com:19302' }] }); const out = [];
          pc.onicecandidate = (e) => { if (e.candidate && e.candidate.candidate) out.push(e.candidate.candidate); };
          pc.createDataChannel('x'); await pc.setLocalDescription(await pc.createOffer());
          await new Promise((r) => setTimeout(r, 3000)); pc.close();
          return out.filter((x) => !/ typ relay /.test(x)).length; })()` }, s2);
        await c.send('Target.detachFromTarget', { sessionId: s2 }).catch(() => {});
        leak = rr && rr.result ? rr.result.value : null;
      } catch {}
      if (v === 'relay' && leak === 0) log(`${pcode(p)} : WebRTC verrouillé ✓✓ (script + réglage du profil) — vraie IP invisible`, 'success');
      else if (v === 'relay' && leak == null) log(`${pcode(p)} : WebRTC : script ✓, contrôle du réglage du profil impossible (profil fermé ou page pas prête) — rouvre le profil pour revérifier`, 'warn');
      else if (v === 'relay') log(`${pcode(p)} : WebRTC : script ✓ mais réglage du profil ✗ (${leak} adresse(s) hors proxy) — les cadres intégrés peuvent encore fuiter`, 'warn');
      else log(`${pcode(p)} : ⚠ WebRTC NON verrouillé (${v}) — la vraie IP peut fuiter`, 'error');
    } catch (e) { log(`${pcode(p)} : contrôle WebRTC impossible — ${e.message}`, 'warn'); }
    await sleep(6000); await cleanup();
  } finally { c.close(); }
  // 3) Automatisations DotB
  if (p.dotbAuto && !noDotbSessions.has(id)) setTimeout(() => runDotbAuto(id).catch(() => {}), 15000);
}

async function runDotbAuto(id, { force = false, quiet = false } = {}) {
  const p = findProfile(id);
  if (!p || !(await portAlive(portOf(p)))) return { ok: false, error: 'Profil fermé' };
  // 2.9.90 : DotB ne démarre jamais sur un profil banni (mode recours only)
  if (p.banned) return { ok: false, error: 'Profil banni à vie — DotB désactivé' };
  // 31/12 : cooldown rate-limit Vinted (2 h après détection de « You are rate limited »)
  const rl = vintedRateLimit.get(id) || 0;
  if (rl > Date.now() && !force) {
    const min = Math.ceil((rl - Date.now()) / 60_000);
    return { ok: false, error: `Vinted rate-limit détecté — attendre ${min} min avant de relancer DotB` };
  }
  // 2.9.53 (Raphaël : « la prudence ne doit pas empêcher DotB de se lancer ») — en prudence, DotB démarre quand même
  // (pont + commandes + Smart Agent) ; seuls les messages aux likes restent coupés. Les publications, elles, sont
  // bloquées côté GB SHOP pendant la pause.
  // 31/12 (Raphaël : « en prudence il doit laisser les likes ») — les likes restent actifs, sauf si le réglage dit de les couper.
  const prud = store.settings.likesPrudence === false && prudenceActive(p) && !force;
  if (prud) log(`${pcode(p)} : en prudence jusqu’à ${new Date(p.prudence.until).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' })} — DotB lancé sans les messages aux likes`, 'warn');
  if (!store.extensions.find((e) => e.webstoreId === DOTB_EXT_ID && e.enabled)) return { ok: false, error: 'Extension DotB non installée ou désactivée' };
  if (noDotbSessions.has(id)) return { ok: false, error: 'Profil ouvert pour le warm (sans DotB) : rouvre-le pour lancer DotB' };
  if (String(busy.get(id) || '').startsWith('Warm')) {
    // Un warm tourne dans ce profil : DotB démarre juste après (sinon les deux se battent pour l'onglet actif).
    log(`${pcode(p)} : DotB démarrera à la fin du warm`, 'info');
    const t = setInterval(() => { if (!String(busy.get(id) || '').startsWith('Warm')) { clearInterval(t); runDotbAuto(id, { force }).catch(() => {}); } }, 30000);
    return { ok: true, deferred: true };
  }
  busy.set(id, 'Démarrage DotB…');
  broadcast();
  const c = await CDP.forPort(portOf(p));
  try {
    const res = await dotbauto.startAutomations(c, { ...(prud ? { keys: ['agent', 'orders', 'bridge'] } : {}), log: (m) => log(`${pcode(p)} DotB · ${m}`, 'warn'), range: store.settings.dotbRange || '2h' });
    const txt = Object.entries(res).map(([k, v]) => `${{ likes: 'Likes', agent: 'Smart Agent', orders: 'Commandes', bridge: 'Bridge' }[k]} : ${v}`).join(' · ');
    const bad = Object.values(res).some((v) => !/démarré|déjà actif/.test(v));
    log(`${pcode(p)} automatisations DotB — ${txt}`, bad ? 'warn' : 'success');
    if (bad && !quiet) notify('DotB : démarrage incomplet', `${pcode(p)} ${p.name} — ${txt}`);
    p.dotbStartedAt = new Date().toISOString();
    save();
    // Retour sur la page bleue DotB (c'est elle qui garde les onglets actifs, sans mise en veille) :
    // tout de suite, puis encore un peu après (DotB ouvre parfois un onglet Vinted en démarrant ses flux).
    await bringDotbFront(c).catch(() => {});
    for (const ms of [20e3, 60e3, 180e3]) setTimeout(() => refrontDotb(id).catch(() => {}), ms);
    // 2.9.47 : l'onglet Google de l'ouverture ne sert plus une fois DotB lancé (Vinted ouvert par DotB) → fermé
    if (!bad) { const n = await dotbauto.closeGoogleTabs(c).catch(() => 0); if (n) log(`${pcode(p)} : onglet Google fermé (DotB lancé)`, 'info'); }
    return { ok: true, res };
  } catch (e) {
    log(`${pcode(p)} : démarrage DotB impossible — ${e.message}`, 'error');
    notify('DotB ne démarre pas', `${pcode(p)} ${p.name} : ${e.message}`);
    return { ok: false, error: e.message };
  } finally {
    c.close();
    busy.delete(id);
    broadcast();
  }
}

// Brave écrit exit_type = "Crashed" pendant qu'il tourne et "Normal" à une fermeture propre
function exitedCleanly(p) {
  try {
    const prefs = JSON.parse(fs.readFileSync(path.join(udir(p), 'Default', 'Preferences'), 'utf8'));
    return prefs.profile && prefs.profile.exit_type === 'Normal';
  } catch { return true; }
}

async function onProfileGone(id) {
  const p = findProfile(id);
  const g = guardians.get(id);
  if (g) { g.stop(); guardians.delete(id); }
  const vw = vintedWatches.get(id);
  if (vw) { vw.stop(); vintedWatches.delete(id); }
  // On NE purge PAS vintedRateLimit à la fermeture : le rate-limit est lié à la machine (fingerprint + IP),
  // fermer puis rouvrir le profil ne le lève pas. Le cooldown reste actif tant qu'il n'est pas expiré.
  if (!p || !visible.has(id)) return;
  visible.delete(id);
  if (userClosed.has(id)) return;
  await sleep(2500);
  // Plantage = code de sortie anormal du processus Brave (ou exit_type « Crashed » si GB ne l'a pas lancé)
  const ex = lastExit.get(id);
  const crashed = ex ? (ex.signal != null || (ex.code != null && ex.code !== 0)) : !exitedCleanly(p);
  lastExit.delete(id);
  if (!crashed) return; // fermé à la main dans Brave
  log(`${pcode(p)} ${p.name} : Brave a planté`, 'error');
  // 2.9.90 : un profil banni ne se relance jamais, même en keepAlive
  if (p.banned) { log(`${pcode(p)} : profil banni à vie — pas de relance automatique après plantage`, 'warn'); return; }
  if (!p.keepAlive) { notify('Profil planté', `${pcode(p)} ${p.name} s’est fermé de façon inattendue.`); return; }
  const recent = (crashLog.get(id) || []).filter((t) => Date.now() - t < 15 * 60e3);
  if (recent.length >= 5) {
    log(`${pcode(p)} : 5 plantages en 15 min — relance automatique suspendue`, 'error');
    notify('Relance suspendue', `${pcode(p)} ${p.name} a planté 5 fois en 15 minutes.`);
    return;
  }
  crashLog.set(id, [...recent, Date.now()]);
  notify('Profil relancé', `${pcode(p)} ${p.name} a planté : réouverture${p.dotbAuto ? ' et relance de DotB' : ''}.`);
  await sleep(5000);
  browsers.removeLocks(udir(p));
  const r = await openProfile(id);
  log(r.ok ? `${pcode(p)} : relancé après plantage` : `${pcode(p)} : relance impossible — ${r.error}`, r.ok ? 'success' : 'error');
}

// Fermeture propre via DevTools (les cookies sont bien enregistrés), sinon fermeture forcée
async function closeProfile(id, { quiet = false, keepInList = false } = {}) {
  const p = findProfile(id);
  if (!p) return;
  userClosed.add(id);
  if (!keepInList && (store.keepOpen || []).includes(id)) { store.keepOpen = store.keepOpen.filter((x) => x !== id); save(); }
  let closed = false;
  if (await portAlive(portOf(p))) {
    try {
      const c = await CDP.forPort(portOf(p));
      await c.send('Browser.close', {}, null, 5000).catch(() => {});
      c.close();
      for (let i = 0; i < 50 && !closed; i++) { await sleep(300); closed = !(await portAlive(portOf(p))); } // 15 s : coupé trop tôt, un profil lourd peut perdre sa session Vinted
    } catch {}
  }
  if (!closed) {
    const r = running.get(id);
    if (r && r.child && r.child.exitCode === null) { try { r.child.kill(); } catch {} }
    await browsers.killByUserDataDir(udir(p));
  }
  const r = running.get(id);
  if (r && r.relay) r.relay.stop();
  running.delete(id);
  if (!quiet) log(`${pcode(p)} ${p.name} : fermé`);
  setTimeout(poll, 500);
}

// ── Warm : navigation humaine (Google, leboncoin, Wikipédia, sites FR) ──
const warmStops = new Set();
const warmClocks = new Map(); // id -> { start, minutes } : chrono affiché dans GB pendant un warm de 15 min

// Mac : le warm ne doit pas passer devant ce que tu fais. On note l'appli au premier plan et on la remet devant.
function frontApp() {
  if (process.platform !== 'darwin') return null;
  try {
    const asn = require('child_process').execFileSync('lsappinfo', ['front'], { encoding: 'utf8', timeout: 2000 }).trim();
    const out = require('child_process').execFileSync('lsappinfo', ['info', '-only', 'bundleid', asn], { encoding: 'utf8', timeout: 2000 });
    const m = out.match(/"CFBundleIdentifier"="([^"]+)"/); return m ? m[1] : null;
  } catch { return null; }
}
function giveFocusBack(bundleId) {
  if (!bundleId || process.platform !== 'darwin') return;
  try { require('child_process').execFile('open', ['-b', bundleId], () => {}); } catch {}
}

async function warmProfile(id, { intensity: forced, closeAfter = false, focus = '', minutes = 0, force = false } = {}) {
  const p = findProfile(id);
  if (!p) return { ok: false, error: 'Profil introuvable' };
  // 31/12 : cooldown rate-limit Vinted — on ne va pas rebalader sur Vinted alors qu'on vient d'être rate-limité
  const rl = vintedRateLimit.get(id) || 0;
  if (rl > Date.now() && !force) {
    const min = Math.ceil((rl - Date.now()) / 60_000);
    return { ok: false, error: `Vinted rate-limit détecté — attendre ${min} min avant un nouveau warm` };
  }
  // DotB en train de démarrer dans ce profil : on attend qu'il ait fini (1 min 30 max) au lieu de refuser le warm.
  for (let i = 0; i < 45 && String(busy.get(id) || '').startsWith('Démarrage DotB'); i++) await sleep(2000);
  if (busy.has(id)) return { ok: false, error: 'Une action est déjà en cours sur ce profil' };
  busy.set(id, 'Warm…');
  warmStops.delete(id);
  broadcast();
  const intensity = forced || store.settings.warmIntensity || 'court';
  const wasOpen = await portAlive(portOf(p));
  log(`${pcode(p)} : warm lancé (${minutes ? minutes + " min" : intensity})`);
  let c, pausedDotb = false;
  try {
    if (!(await portAlive(portOf(p)))) {
      const front = frontApp(); // Mac : l'appli que tu utilisais, pour te la rendre juste après
      const r = await openProfile(id, { noDotb: true });
      if (!r.ok) throw new Error(r.error);
      if (!(await waitAlive(portOf(p)))) throw new Error('le profil ne répond pas');
      await sleep(1500);
      if (focus !== 'creation') giveFocusBack(front);
      await sleep(2500);
    }
    // Profil déjà ouvert avec DotB : on coupe ses automatisations (likes, Smart Agent, commandes, Bridge)
    // pendant le warm, pour qu'aucune demande DotB ne passe ; elles sont relancées à la fin.
    if (wasOpen && !noDotbSessions.has(id) && store.extensions.find((e) => e.webstoreId === DOTB_EXT_ID && e.enabled)) {
      busy.set(id, 'Warm · pause DotB'); broadcast();
      await stopDotbAuto(id).catch(() => {});
      pausedDotb = true;
    }
    c = await CDP.forPort(portOf(p));
    const clockMin = focus === 'creation' ? 15 : minutes;
    if (clockMin > 0) { warmClocks.set(id, { start: Date.now(), minutes: clockMin }); broadcast(); }
    const res = await warm.runWarm(c, {
      intensity,
      focus,
      minutes,
      shouldStop: () => warmStops.has(id),
      log: (m) => { busy.set(id, `Warm · ${m.length > 42 ? m.slice(0, 40) + '…' : m}`); broadcast(); log(`${pcode(p)} warm · ${m}`); },
    });
    if (p.status === 'none') p.status = 'warmed';
    p.lastWarm = new Date().toISOString();
    p.warmCount = (p.warmCount || 0) + 1;
    try {
      const { cookies } = await c.send('Storage.getCookies');
      const domains = new Set(cookies.map((k) => k.domain.replace(/^\./, '').split('.').slice(-2).join('.')));
      const before = p.cookies ? p.cookies.total : 0;
      p.cookies = { total: cookies.length, sites: domains.size, at: new Date().toISOString() };
      log(`${pcode(p)} : ${cookies.length} cookies sur ${domains.size} sites dans le profil (${cookies.length - before >= 0 ? '+' : ''}${cookies.length - before} avec ce warm)`, cookies.length > before ? 'success' : 'warn');
    } catch {}
    save();
    log(`${pcode(p)} : warm terminé (${res.steps}/${res.total} étapes)`, 'success');
    return { ok: true };
  } catch (e) {
    const stopped = e.message === 'arrêté';
    log(stopped ? `${pcode(p)} : warm arrêté` : `${pcode(p)} : warm interrompu — ${e.message}`, stopped ? 'warn' : 'error');
    return { ok: stopped, error: stopped ? null : e.message };
  } finally {
    if (c) c.close();
    busy.delete(id);
    warmClocks.delete(id);
    warmStops.delete(id);
    broadcast();
    prevoirFermeture(p, focus === 'creation' || wasOpen ? 20 * 60e3 : 60e3).catch(() => {}); // création : 20 min pour prendre la main
    // Profil ouvert par le warm (donc sans DotB) : on le ferme. S'il doit rester ouvert (« relancer s'il plante »
    // ou DotB automatique), on le rouvre normalement, avec DotB et ses automatisations.
    const nightNow = nightOn() && inNight(); // la nuit : le compte reste fermé jusqu'à 07h
    if (pausedDotb && !nightNow) {
      if (p.dotbAuto) { log(`${pcode(p)} : warm fini, relance de DotB`); setTimeout(() => runDotbAuto(id).catch(() => {}), 3000); }
      else log(`${pcode(p)} : warm fini — DotB a été mis en pause pendant le warm, relance-le si besoin`, 'warn');
    }
    if (!wasOpen && focus !== 'creation' && (closeAfter || p.keepAlive || p.dotbAuto)) { // création de compte : on laisse Vinted ouvert
      await closeProfile(id, { quiet: true, keepInList: nightNow }); // la nuit : il doit rouvrir à 07h
      noDotbSessions.delete(id);
      // 2.9.90 : si le compte a été marqué banni entre temps, on ne rouvre pas
      if ((p.keepAlive || p.dotbAuto) && !nightNow && !p.banned) { await sleep(3000); openProfile(id).catch(() => {}); }
    }
  }
}

// ── Warm planifié + plan de chauffe 7 jours ───────────
const PLAN_DAYS = 7;
const PLAN_INTENSITY = ['court', 'court', 'normal', 'normal', 'normal', 'long', 'long'];
// 2.9.46 (14/12, Raphaël : « il est 00h15 et ça ouvre les profils ») — le VPS est à l'heure UTC : toutes les heures
// (mode nuit, redémarrage, compte rendu) et la date du jour sont calculées à l'heure de PARIS, quelle que soit la machine.
const parisNow = (d = new Date()) => {
  const p = Object.fromEntries(new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(d).map((x) => [x.type, x.value]));
  return { h: Number(p.hour) % 24, m: Number(p.minute), ymd: `${p.year}-${p.month}-${p.day}` };
};
const today = () => parisNow().ymd;
function planDay(p) {
  if (!p.warmPlan) return null;
  const d = Math.floor((Date.now() - Date.parse(p.warmPlan.start)) / 864e5) + 1;
  return d;
}
function pickWarmTime(dayStr) {
  const { from = 9, to = 21 } = store.settings.autoWarm || {};
  const start = new Date(`${dayStr}T00:00:00`);
  const min = from * 60 + Math.floor(Math.random() * Math.max(30, (to - from) * 60 - 30));
  return new Date(start.getTime() + min * 60e3).toISOString();
}
let schedulerBusy = false;
// ── Redémarrage de nuit : chaque profil ouvert est fermé puis rouvert (RAM remise à zéro, DotB relancé) ──
let nightlyRunning = false;
async function nightlyRestart() {
  if (nightlyRunning || nightOn()) return; // mode nuit SHEIN : les comptes sont déjà fermés de 00h à 07h
  nightlyRunning = true;
  try {
    const ids = [...openSet].filter((id) => visible.has(id) && !busy.has(id) && !noDotbSessions.has(id) && !(findProfile(id) || {}).sourcing);
    if (!ids.length) return;
    log(`Redémarrage de nuit de ${ids.length} profil(s), un par un`, 'info');
    for (const id of ids) {
      const p = findProfile(id);
      if (!p || busy.has(id)) continue;
      await closeProfile(id, { quiet: true, keepInList: true });
      await sleep(5000);
      await openProfile(id).catch(() => {});
      await sleep(45000);
    }
    log('Redémarrage de nuit terminé', 'success');
  } finally { nightlyRunning = false; }
}

// ── Démarrage avec Windows : GB Browser se lance seul et rouvre les profils qui étaient ouverts ──
function applyAutoStart() {
  if (!app.isPackaged) return;
  if (process.platform === 'win32' || process.platform === 'darwin') {
    try { app.setLoginItemSettings({ openAtLogin: store.settings.autoStart !== false, args: ['--autostart'] }); } catch {}
  }
}
async function reopenAfterBoot() {
  if (nightOn() && inNight()) {
    // en pleine nuit : seulement le profil Sourcing ; les comptes Vinted rouvriront à 07h
    store.nightClosed = [...new Set([...(store.nightClosed || []), ...(store.keepOpen || []).filter((id) => !(findProfile(id) || {}).sourcing)])];
    store.nightStartedDay = today(); save();
    const sp = sourcingProfile();
    if (sp && !openSet.has(sp.id)) await openProfile(sp.id, { url: 'https://fr.shein.com/' }).catch(() => {});
    return;
  }
  // 2.9.23 : le profil Sourcing (vérif des prix SHEIN) d'abord, tout de suite
  { const sp = sourcingProfile(); if (sp && !openSet.has(sp.id) && !launching.has(sp.id) && store.settings.sourcingDay !== false) { await openProfile(sp.id, { url: 'https://fr.shein.com/' }).catch(() => {}); await sleep(10000); } }
  // 2.9.90 : on skippe silencieusement les profils bannis au démarrage (économie RAM, pas de log d'erreur)
  const ids = (store.keepOpen || []).filter((id) => { const p = findProfile(id); return p && !p.sourcing && !p.banned; });
  const bannedSkipped = (store.keepOpen || []).filter((id) => { const p = findProfile(id); return p && p.banned; }).length;
  if (bannedSkipped) log(`Lancement de GB : ${bannedSkipped} profil(s) banni(s) non relancés (recours à faire)`, 'warn');
  if (!ids.length) return;
  log(`Lancement de GB : réouverture de ${ids.length} profil(s)`, 'info');
  for (const id of trierVentes(ids)) {
    if (openSet.has(id) || launching.has(id)) continue;
    await openProfile(id).catch(() => {});
    await sleep(25000); // un par un : la machine vient de démarrer
    await optimize.waitCalm(); // processeur encore saturé : on patiente avant le suivant
  }
}

// ══════════════════════════════════════════════════════
// MODE NUIT SHEIN (00h–07h) — DotB est en pause nocturne
// 00h : les comptes Vinted ouverts sont fermés (et retenus), le profil « Sourcing SHEIN » s'ouvre :
//       l'extension Groupe Barbaray y vérifie les prix et source les manques.
// 07h : le profil Sourcing se ferme, les comptes Vinted rouvrent un par un (DotB relancé).
// ══════════════════════════════════════════════════════
const NIGHT_FROM = 0, NIGHT_TO = 4; // 2.9.20 (24/11) : comptes rouverts à 4h (hausses de prix 4h–7h, DotB en pause)
const sourcingProfile = () => store.profiles.find((p) => p.sourcing && !p.closedByVinted);
const nightOn = () => store.settings.nightShein !== false && !!sourcingProfile();
const inNight = () => { const h = parisNow().h; return h >= NIGHT_FROM && h < NIGHT_TO; };
let nightRunning = false;

async function nightStart() {
  if (nightRunning) return;
  nightRunning = true;
  try {
    const sp = sourcingProfile();
    // 22/11 (2.9.12) : tous les comptes ouverts, même ceux repris après un redémarrage de GB (pas dans « visible ») —
    // sinon ils restaient ouverts toute la nuit et le warm de nuit les sautait.
    const ids = [...openSet].filter((id) => !headlessIds.has(id) && !(findProfile(id) || {}).sourcing && !busy.has(id));
    store.nightClosed = [...new Set([...(store.nightClosed || []), ...ids])];
    save();
    log(`🌙 Mode nuit : fermeture de ${ids.length} compte(s) Vinted, ouverture du profil Sourcing SHEIN`, 'info');
    for (const id of ids) { await closeProfile(id, { quiet: true, keepInList: true }).catch(() => {}); await sleep(2500); }
    if (sp && !openSet.has(sp.id)) {
      await sleep(5000);
      const r = await openProfile(sp.id, { url: 'https://fr.shein.com/' });
      if (!r.ok) { log(`🌙 Profil Sourcing : ouverture impossible — ${r.error}`, 'error'); notify('Mode nuit', `Le profil Sourcing ne s’ouvre pas : ${r.error}`); }
    }
  } finally { nightRunning = false; }
}

async function nightEnd() {
  if (nightRunning) return;
  nightRunning = true;
  try {
    const sp = sourcingProfile();
    // 2.9.17 : le profil Sourcing reste ouvert la journée (vérification des prix en continu) sauf si « sourcingDay » est coupé
    if (sp && openSet.has(sp.id) && store.settings.sourcingDay === false) { await closeProfile(sp.id, { quiet: true }).catch(() => {}); await sleep(5000); }
    const ids = (store.nightClosed && store.nightClosed.length ? store.nightClosed : (store.keepOpen || []))
      .filter((id) => findProfile(id) && !findProfile(id).sourcing);
    log(`☀️ Fin de nuit : réouverture de ${ids.length} compte(s) Vinted`, 'info');
    store.fermesRam = [];
    for (const id of trierVentes(ids)) {
      if (openSet.has(id) || launching.has(id)) continue;
      await openProfile(id).catch(() => {});
      await sleep(25000); // un par un : DotB démarre dans chacun
      await optimize.waitCalm();
    }
    store.nightClosed = [];
    save();
  } finally { nightRunning = false; }
}

// ── Warm de nuit (00h05 → ~02h) : DotB est en pause nocturne, les comptes Vinted sont fermés.
// Chaque compte est rouvert seul (sans DotB), fait une vraie session Vinted, puis se referme.
// Pas plus tard que 02h : une session à 4h du matin ne ressemble à personne.
// 2.9.21 (25/11, Raphaël : « enlève la chauffe la nuit ») : warm de nuit COUPÉ par défaut (il faut le recocher pour le remettre)
const nightWarmOn = () => nightOn() && store.settings.nightWarm === true;
const localDay = () => { const n = new Date(); return `${n.getFullYear()}-${String(n.getMonth() + 1).padStart(2, '0')}-${String(n.getDate()).padStart(2, '0')}`; };
let nightWarmBusy = false;
async function nightWarmTick() {
  if (nightWarmBusy || nightRunning) return;
  const { h, m } = parisNow();
  if (!((h === 0 && m >= 5) || (h === 1 && m < 50))) return;
  const key = localDay();
  const ids = [...new Set([...(store.nightClosed || []), ...store.profiles.filter((p) => p.autoWarm || (planDay(p) && planDay(p) <= PLAN_DAYS)).map((p) => p.id)])];
  const todo = ids.map(findProfile).filter((p) => p && !p.sourcing && !p.closedByVinted && !prudenceActive(p) && p.lastNightWarm !== key && !openSet.has(p.id) && !busy.has(p.id));
  if (!todo.length) return;
  const p = todo[0];
  nightWarmBusy = true;
  try {
    p.lastNightWarm = key; save();
    const day = planDay(p);
    const intensity = day && day <= PLAN_DAYS ? PLAN_INTENSITY[day - 1] : (store.settings.warmIntensity || 'court');
    log(`🌙 ${pcode(p)} : warm Vinted de nuit (${intensity}) — ${todo.length - 1} autre(s) après`, 'info');
    await sleep((20 + Math.random() * 70) * 1000); // départs irréguliers
    await warmProfile(p.id, { intensity, closeAfter: true, focus: 'vinted' });
  } finally { nightWarmBusy = false; }
}

// ── Page DotB au premier plan : c'est elle qui empêche Brave de mettre les onglets en veille ──
const dotbHidden = new Map();
// L'onglet à garder devant : l'onglet Vinted de DotB (vinted.fr/about?d=j — c'est lui qui empêche la mise en veille),
// sinon la page DotB elle-même.
const DOTB_VINTED_TAB = /^https:\/\/www\.vinted\.[a-z.]+\/about\?d=j/i;
function dotbFrontTarget(targetInfos) {
  const pages = targetInfos.filter((x) => x.type === 'page');
  return pages.find((x) => DOTB_VINTED_TAB.test(x.url || '')) || pages.find((x) => (x.url || '').startsWith(dotbauto.DOTB_PAGE.split('?')[0]));
}
async function bringDotbFront(c) {
  const { targetInfos } = await c.send('Target.getTargets');
  const t = dotbFrontTarget(targetInfos);
  if (!t) return false;
  const { sessionId } = await c.send('Target.attachToTarget', { targetId: t.targetId, flatten: true });
  await c.send('Page.bringToFront', {}, sessionId).catch(() => {});
  await c.send('Target.detachFromTarget', { sessionId }).catch(() => {});
  return true;
}
async function refrontDotb(id) {
  const p = findProfile(id);
  if (!p || !openSet.has(id) || p.sourcing || noDotbSessions.has(id)) return;
  if (busy.has(id) && !/^Démarrage DotB/.test(String(busy.get(id)))) return; // warm, prix Vinted… : on ne coupe pas
  let c;
  try { c = await CDP.forPort(portOf(p)); await bringDotbFront(c); } finally { if (c) c.close(); }
}
async function keepDotbFront() {
  if (nightOn() && inNight()) return;
  for (const id of [...openSet]) {
    const p = findProfile(id);
    if (!p || !p.dotbAuto || p.sourcing || !p.dotbStartedAt || busy.has(id) || noDotbSessions.has(id) || !visible.has(id)) continue;
    let c;
    try {
      c = await CDP.forPort(portOf(p));
      const { targetInfos } = await c.send('Target.getTargets');
      const t = dotbFrontTarget(targetInfos);
      if (!t) { dotbHidden.delete(id); continue; }
      // DotB est en train de publier ou modifier une annonce : on ne touche à rien
      if (targetInfos.some((x) => x.type === 'page' && /vinted\.[a-z.]+\/(items\/new|items\/\d+\/edit|upload|member\/items)/i.test(x.url || ''))) { dotbHidden.delete(id); continue; }
      const { sessionId } = await c.send('Target.attachToTarget', { targetId: t.targetId, flatten: true });
      const r = await c.send('Runtime.evaluate', { expression: 'document.visibilityState', returnByValue: true }, sessionId).catch(() => null);
      const hidden = !!(r && r.result && r.result.value === 'hidden');
      if (hidden) {
        const n = (dotbHidden.get(id) || 0) + 1;
        dotbHidden.set(id, n);
        if (n >= 2) { // cachée depuis 2 contrôles (~10 min) : on la remet devant
          await c.send('Page.bringToFront', {}, sessionId).catch(() => {});
          dotbHidden.delete(id);
          log(`${pcode(p)} : onglet Vinted de DotB remis au premier plan`, 'info');
        }
      } else dotbHidden.delete(id);
      await c.send('Target.detachFromTarget', { sessionId }).catch(() => {});
    } catch { /* profil occupé ou fermé */ } finally { if (c) c.close(); }
  }
}

// ══════════════════════════════════════════════════════
// HAUSSE DES PRIX VINTED (annonces déjà en ligne) — quand SHEIN augmente
// Le site prépare la liste ; GB l'applique de 8h à 21h, dans le bon profil, au calme :
// 3 par passage max, 6 par compte et par jour, jamais de baisse, jamais plus de +35 %.
// ══════════════════════════════════════════════════════
let raising = false, raisingSince = 0;
let raiseDiag = null; // 2.9.21 : résumé du dernier passage, envoyé au site au passage suivant (vu par Claude)
function raisesToday() {
  const d = today();
  if (store.raiseDay !== d) { store.raiseDay = d; store.raiseCount = {}; }
  return store.raiseCount;
}
async function raiseTick() {
  // 2.9.21 : garde-fou — un passage bloqué (page Vinted figée) ne bloque plus les suivants plus de 25 min
  if (raising && Date.now() - raisingSince > 60 * 60e3) { /* 2.9.31 : passage rapide de 8h jusqu'à 55 min */ log('Prix Vinted : passage précédent bloqué, on repart', 'warn'); raising = false; }
  if (raising || store.settings.autoRaise === false) return;
  const key = store.settings.gbKey, base = (store.settings.gbUrl || '').replace(/\/+$/, '');
  if (!key || !base) return;
  const h = parisNow().h;
  // 2.9.18 (24/11, Raphaël) : changements de prix UNIQUEMENT de 5h à 8h, jamais la journée — sauf un TEST demandé (à toute heure, comptes ouverts) — 2.9.19
  // 2.9.22 (25/11, Raphaël) : les prix se changent EN JOURNÉE (10h–19h), entre les publications DotB (le site retire les comptes
  // qui publient dans les 15 min), à un rythme calme ; plus jamais la nuit.
  const inWindow = false; // 28/11 (Raphaël) : changements de prix Vinted EN PAUSE (attente de la modification de prix par l'API DotB). Pour réactiver : h >= 7 && h < 9
  const _inWindowOff = h >= 7 && h < 9; // 2.9.32 (28/11, Raphaël) : modifications de prix Vinted UNIQUEMENT de 7h à 9h (un test à la demande reste possible à toute heure)
  const burst = _inWindowOff; // 2.9.31 (28/11, Raphaël) : de 8h à 9h = gros passage rapide sur tous les comptes (DotB ne publie pas encore)
  const PASS_MS = (burst ? 55 : 20) * 60e3; // passage de 55 min max en rafale // 2.9.31 (28/11, Raphaël) : dès 8h (DotB ne publie qu'à partir de 9h) pour écouler la file de hausses
  // 2.9.21 : on attend que la fin de nuit ait rouvert les comptes (sinon on ouvrirait/fermerait en même temps qu'elle)
  if (nightRunning) return;
  raising = true; raisingSince = Date.now();
  const openedForRaise = new Set(); // 2.9.21 : comptes ouverts spécialement pour changer les prix (refermés à la fin)
  try {
    const res = await fetch(`${base}/api/gb/price-raises${raiseDiag ? `?diag=${encodeURIComponent(JSON.stringify(raiseDiag).slice(0, 1500))}` : ''}`, { headers: { Authorization: `Bearer ${key}` } });
    if (!res.ok) return;
    const { raises: all = [] } = await res.json();
    const raises = inWindow ? all : all.filter((r) => r.test);
    const dg = raiseDiag = { at: new Date().toISOString(), version: app.getVersion(), inWindow, recus: all.length, a_faire: raises.length, faits: 0, echecs: 0, ignores: 0, sans_profil: 0, prudence: 0, occupe: 0, ouverts_special: 0, ouverture_ko: 0 };
    if (!raises.length) return;
    let done = 0;
    // 2.9.26 (26/11, Raphaël : « 3 à 6 min c'est PAR COMPTE, il peut modifier plusieurs comptes ») : le délai calme de 3–6 min
    // s'applique à CHAQUE compte ; entre deux comptes différents, juste 20–45 s. On tourne sur les comptes (un changement
    // par compte, puis le suivant), un passage dure au plus 20 min et le suivant reprend.
    const nextAt = store.raiseNextAt || (store.raiseNextAt = {});
    const profOf = (r) => store.profiles.find((x) => r.dotbAccountId && String(x.dotbAccountId) === String(r.dotbAccountId));
    const pending = [...raises];
    while (pending.length && Date.now() - raisingSince < PASS_MS) {
      const now0 = Date.now();
      let idx = pending.findIndex((x) => { const pp = profOf(x); return x.test || !pp || (nextAt[pp.id] || 0) <= now0; });
      if (idx < 0) {
        const wait = Math.min(...pending.map((x) => nextAt[profOf(x).id] || 0)) - now0;
        if (wait <= 0 || Date.now() - raisingSince + wait > PASS_MS) break;
        await sleep(wait + rand(2e3, 8e3));
        continue;
      }
      const r = pending.splice(idx, 1)[0];
      const p = profOf(r);
      if (!p || p.sourcing || p.closedByVinted) { dg.sans_profil++; continue; }
      if (busy.has(p.id)) { dg.occupe++; continue; }
      if (prudenceActive(p)) { dg.prudence++; continue; }
      // 2.9.21 (25/11, Raphaël) : compte fermé (mode nuit…) → GB l'ouvre SPÉCIALEMENT pour changer les prix, sans DotB,
      // puis le referme à la fin du passage. Seulement dans le créneau 4h–7h (un test ne force jamais l'ouverture).
      if (!openSet.has(p.id)) {
        if ((!inWindow && !r.test) || launching.has(p.id)) continue; // 2.9.21 : un TEST (bouton du site) ouvre aussi le compte s'il est fermé
        if (!openedForRaise.has(p.id)) {
        log(`${pcode(p)} : ouverture spéciale pour changer les prix (sans DotB)`, 'info');
        const o = await openProfile(p.id, { noDotb: true }).catch((e) => ({ ok: false, error: e.message }));
        if (!o || o.ok === false || !openSet.has(p.id)) { dg.ouverture_ko++; log(`${pcode(p)} : ouverture impossible pour les prix — ${(o && o.error) || '?'}`, 'warn'); continue; }
        openedForRaise.add(p.id); dg.ouverts_special++;
        await sleep(15000);
        }
      }
      // 2.9.20 (24/11, Raphaël) : plus d'attente « DotB d'abord » — les prix se changent quand DotB est en pause (5h–8h), sinon ça pose problème
      const cnt = raisesToday();
      const out = await vintedRaisePrice(p, r).catch((e) => ({ ok: false, note: e.message }));
      if (out.ok) dg.faits++; else if (out.skipped) dg.ignores++; else dg.echecs++;
      cnt[p.id] = (cnt[p.id] || 0) + 1;
      save();
      log(`${pcode(p)} : prix Vinted « ${String(r.title).slice(0, 40)} » — ${out.ok ? `${out.before ?? '?'} € → ${r.to} €` : out.skipped ? `inchangé (${out.note})` : `échec (${out.note})`}`, out.ok ? 'success' : out.skipped ? 'info' : 'warn');
      await fetch(`${base}/api/gb/price-raises`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
        body: JSON.stringify({ id: r.id, ...out }),
      }).catch(() => {});
      done++;
      // 2.9.26 : 3–6 min avant le prochain changement SUR CE COMPTE ; 20–45 s avant de passer à un autre compte
      nextAt[p.id] = Date.now() + (r.test ? rand(25e3, 70e3) : burst ? rand(45e3, 90e3) : rand(180e3, 360e3));
      save();
      if (Date.now() - raisingSince > PASS_MS) break;
      await sleep(burst ? rand(5e3, 12e3) : rand(20e3, 45e3));
    }
  } catch { /* site injoignable : on réessaiera */ } finally {
    for (const id of openedForRaise) {
      // refermé seulement si personne d'autre ne l'a repris entre-temps (fin de nuit, DotB…)
      if (openSet.has(id) && !busy.has(id) && !(store.keepOpen || []).includes(id)) { await closeProfile(id, { quiet: true, keepInList: true }).catch(() => {}); await sleep(2500); }
    }
    raising = false;
  }
}

async function vintedRaisePrice(p, r) {
  let offDialog = null;
  busy.set(p.id, 'Prix Vinted…');
  broadcast();
  const c = await CDP.forPort(portOf(p));
  let targetId = null;
  try {
    // 2.9.11 : dans une fenêtre à part — l'onglet Vinted de DotB reste devant dans sa fenêtre, aucun changement d'onglet
    ({ targetId } = await c.send('Target.createTarget', { url: 'about:blank', newWindow: true }));
    managedTargets.add(targetId);
    const { sessionId } = await c.send('Target.attachToTarget', { targetId, flatten: true });
    await c.send('Page.enable', {}, sessionId).catch(() => {});
    // 2.9.23 (25/11) : la fenêtre « Quitter le site Web ? » (modifications non enregistrées) bloquait la fenêtre de prix :
    // on l'accepte toute seule, et on retire l'alerte de la page avant de recharger / fermer.
    offDialog = c.on((m) => {
      if (m.method === 'Page.javascriptDialogOpening' && m.sessionId === sessionId) c.send('Page.handleJavaScriptDialog', { accept: true }, sessionId).catch(() => {});
    });
    await c.send('Page.bringToFront', {}, sessionId).catch(() => {}); // les clics ne passent pas sur un onglet caché
    const h = new warm.Human(c, sessionId);
    await h.goto(process.env.GB_TEST_EDIT_URL || `https://www.vinted.fr/items/${Number(r.vintedId)}/edit`);
    await h.waitLoad(20000);
    const FIND = `() => document.querySelector('input[name="price"], input#price, input[data-testid*="price" i], [data-testid*="price" i] input')`;
    let found = false;
    for (let i = 0; i < 20 && !found; i++) { found = !!(await h.eval(`!!(${FIND})()`)); if (!found) await sleep(700); }
    if (!found) {
      const url = String(await h.url() || '');
      return { ok: false, note: /\/edit/.test(url) ? 'champ prix introuvable sur la page de modification' : `page de modification refusée (${url.slice(0, 70)})` };
    }
    const cur = String(await h.eval(`(${FIND})().value`) || '');
    const curN = parseFloat(cur.replace(/[^\d,.]/g, '').replace(',', '.'));
    // 2.9.13 : le site peut aussi demander une BAISSE (réalignement des prix) — jamais plus de −20 % d'un coup
    if (r.down) {
      if (Number.isFinite(curN) && curN <= r.to + 0.001) return { ok: false, skipped: true, note: `déjà à ${curN} €`, before: curN };
      if (Number.isFinite(curN) && r.to < curN * 0.8) return { ok: false, skipped: true, note: `baisse trop forte (${curN} → ${r.to} €)`, before: curN };
    } else if (Number.isFinite(curN) && curN >= r.to - 0.001) return { ok: false, skipped: true, note: `déjà à ${curN} €`, before: curN };
    // 2.9.27 (26/11) : Vinted refuse une hausse de plus de ~+35 % d'un coup (« prix toujours à X € après Valider ») →
    // palier de +34 % max à partir du prix RÉEL de l'annonce ; le site garde la hausse en attente pour le palier suivant.
    const goal = r.to;
    const step = (!r.down && Number.isFinite(curN) && curN > 0 && goal > curN * 1.34) ? Math.max(Math.floor(curN * 1.34), Math.ceil(curN) + 1) : goal;
    r = { ...r, to: step };
    const txt = (cur.includes(',') ? r.to.toFixed(2).replace('.', ',') : r.to.toFixed(2)).replace(/[.,]00$/, '');
    // Uniquement de vrais clics et de vraies touches : clic dans le champ, Fin, effacer chiffre par chiffre, taper le prix
    await h.clickEl(FIND);
    await sleep(rand(300, 650));
    // 2.9.15 : le champ doit vraiment avoir le focus (sinon les touches partent dans le vide : « prix tapé non pris (ancien prix) »)
    const hasFocus = () => h.eval(`document.activeElement === (${FIND})()`).catch(() => false);
    if (!(await hasFocus())) { await h.eval(`(${FIND})().focus()`).catch(() => {}); await sleep(rand(200, 400)); }
    const readVal = async () => parseFloat(String(await h.eval(`(${FIND})().value`) || '').replace(/[^\d,.]/g, '').replace(',', '.'));
    await h.key('End', 'End', 35);
    for (let i = 0; i < cur.length + 1; i++) { await h.key('Backspace', 'Backspace', 8); await sleep(rand(60, 170)); }
    await sleep(rand(250, 500));
    await h.type(txt);
    await sleep(rand(700, 1300));
    let typed = await readVal();
    if (Math.abs(typed - r.to) > 0.001) {
      // Repli : tout sélectionner dans le champ puis insérer le texte comme une saisie du navigateur (événement « input » natif)
      await h.eval(`(() => { const el = (${FIND})(); el.focus(); el.select(); })()`).catch(() => {});
      await sleep(rand(200, 400));
      await h.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8, nativeVirtualKeyCode: 8 }).catch(() => {});
      await h.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8, nativeVirtualKeyCode: 8 }).catch(() => {});
      await sleep(rand(250, 450));
      await h.send('Input.insertText', { text: txt }).catch(() => {});
      await sleep(rand(700, 1200));
      typed = await readVal();
    }
    if (Math.abs(typed - r.to) > 0.001) return { ok: false, note: `prix tapé non pris (${typed})`, before: curN };
    // on quitte le champ avec la touche Tab (comme une personne), pas en code
    await h.key('Tab', 'Tab', 9);
    await sleep(rand(600, 1200));
    // 2.9.28 (26/11, Raphaël : « que GB montre vraiment ce qu'il voit ») : capture d'écran juste avant « Valider »
    // (envoyée au site seulement si le changement rate, avec une 2e capture après les essais)
    const snap = async () => { try { const x = await h.send('Page.captureScreenshot', { format: 'jpeg', quality: 45 }); return x && x.data; } catch { return null; } };
    const shotBefore = await snap();
    const SUBMIT = `() => [...document.querySelectorAll('button, [role=button]')].filter((b) => b.offsetParent && !b.disabled)
      .find((b) => /upload-form-save|save-button|submit/i.test(b.getAttribute('data-testid') || '') || b.type === 'submit' && !/brouillon|draft|supprimer|annuler/i.test(b.innerText)
        || /^(enregistrer|sauvegarder|mettre à jour|valider|save)/i.test((b.innerText || '').trim()) && !/brouillon|draft/i.test(b.innerText))`;
    // 2.9.17 (analyse du 24/11) : le vrai bouton est « Valider » dans la barre du bas du formulaire (div…form-actions)
    const SUBMIT2 = `() => [...document.querySelectorAll('[class*="form-actions" i] button, [class*="form-actions" i] [role=button]')].filter((b) => b.offsetParent && !b.disabled)
      .find((b) => /^(valider|enregistrer|sauvegarder|mettre à jour|save)/i.test((b.innerText || '').trim()))`;
    const hasForm = await h.eval(`!!(${SUBMIT2})()`).catch(() => false);
    // 2.9.25 (25/11, Raphaël : « ça arrive souvent d'oublier Valider ») : jusqu'à 3 essais pour que « Valider » parte vraiment —
    // 1) clic souris, 2) bouton reciblé (la barre a pu bouger) + clic, 3) focus + touche Entrée ; on attend ~8 s après chacun.
    const FINDER = hasForm ? SUBMIT2 : SUBMIT;
    const left = async (secs) => { for (let i = 0; i < secs * 2; i++) { await sleep(500); if (!/\/edit/.test(String(await h.url() || ''))) return true; } return false; };
    let saved = false;
    let modalSeen = '';
    const MODAL = `() => [...document.querySelectorAll('[role=dialog], [aria-modal="true"], [class*="modal" i]')].filter((d) => d.offsetParent && (d.innerText || '').trim()).map((d) => d.innerText.trim().replace(/\\s+/g, ' ')).join(' | ').slice(0, 300)`;
    const CONFIRM = `() => [...document.querySelectorAll('[role=dialog] button, [aria-modal="true"] button, [class*="modal" i] button')].filter((b) => b.offsetParent && !b.disabled)
      .find((b) => /^(confirmer|continuer|oui|enregistrer|valider|garder|conserver|mettre à jour|ok|j'ai compris|publier)/i.test((b.innerText || '').trim()) && !/annuler|retour|modifier le prix|non/i.test(b.innerText))`;
    // 2.9.28 (26/11) : diagnostic — ce qui se trouve VRAIMENT sous le bouton (voile, bannière…), son texte, l'état du champ prix
    const DIAG = `(() => { const b = (${FINDER})(); const r = b ? b.getBoundingClientRect() : null;
      const top = r ? document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2) : null;
      const covered = b && top && top !== b && !b.contains(top) ? (top.className || top.tagName).toString().slice(0, 60) : '';
      const inp = (${FIND})();
      const toast = [...document.querySelectorAll('[class*="toast" i], [class*="snackbar" i], [class*="notification" i], [role=status]')].map((e) => e.innerText.trim()).filter(Boolean).join(' | ').slice(0, 120);
      return 'bouton « ' + (b ? b.innerText.trim().slice(0, 20) : 'absent') + ' »' + (b && b.disabled ? ' désactivé' : '') + (covered ? ' · couvert par ' + covered : '') + ' · champ ' + (inp ? inp.value : '?') + (toast ? ' · message : ' + toast : '') + (r && (r.y > innerHeight || r.y < 0) ? ' · hors écran' : ''); })()`;
    let diag = '';
    for (let attempt = 1; attempt <= 4 && !saved; attempt++) {
      if (attempt === 1) diag = await h.eval(DIAG).catch(() => '');
      if (attempt === 4) {
        // 4e essai : envoi du formulaire comme le navigateur le ferait (requestSubmit), si les clics ne passent pas
        await h.eval(`(() => { const b = (${FINDER})(); const f = (b && b.form) || (${FIND})().form; if (f && f.requestSubmit) { f.requestSubmit(b && b.form === f ? b : undefined); return true; } if (b) b.click(); return !!b; })()`).catch(() => false);
      } else if (attempt === 3) {
        const ok = await h.eval(`(() => { const b = (${FINDER})(); if (!b) return false; b.focus(); return document.activeElement === b; })()`).catch(() => false);
        if (ok) { await sleep(rand(250, 500)); await h.key('Enter', 'Enter', 13); }
        else if (!(await h.clickEl(FINDER))) break;
      } else if (!(await h.clickEl(FINDER))) {
        if (attempt === 1) return { ok: false, note: 'bouton « Valider » introuvable', before: curN };
        break;
      }
      // 2.9.27 (26/11) : « prix toujours à X € après Valider » sur toutes les hausses → Vinted affiche sans doute une fenêtre
      // de confirmation (prix plus haut que conseillé…). On la lit (gardée pour le diagnostic) et on clique son bouton de confirmation.
      await sleep(rand(1500, 2500));
      const mt = await h.eval(`(${MODAL})()`).catch(() => '');
      if (mt) {
        modalSeen = mt;
        log(`${pcode(p)} : fenêtre Vinted après « Valider » : ${mt.slice(0, 120)}`, 'info');
        if (await h.eval(`!!(${CONFIRM})()`).catch(() => false)) { await sleep(rand(400, 900)); await h.clickEl(CONFIRM).catch(() => {}); }
      }
      saved = await left(attempt === 1 ? 10 : 8);
      if (!saved && attempt < 4) log(`${pcode(p)} : « Valider » pas pris (essai ${attempt}), on réessaie`, 'warn');
    }
    if (saved) return { ok: true, before: Number.isFinite(curN) ? curN : undefined, after: r.to };
    // Échec : on envoie au site ce que GB voyait (avant « Valider » et maintenant), pour comprendre ce qui bloque
    try {
      const shotAfter = await snap();
      const key = store.settings.gbKey, base = (store.settings.gbUrl || '').replace(/\/+$/, '');
      const lbl = `${pcode(p)}_${String(r.vintedId)}`;
      const note = `${p.name} · ${String(r.title).slice(0, 60)} · ${curN} → ${r.to} € · ${diag}${modalSeen ? ' · fenêtre : ' + modalSeen.slice(0, 200) : ''} · url ${String(await h.url() || '').slice(0, 80)}`;
      for (const [k, img] of [['avant-valider', shotBefore], ['apres-essais', shotAfter]]) {
        if (img && key && base) await fetch(`${base}/api/gb/screenshot`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` }, body: JSON.stringify({ label: `${lbl}_${k}`, img, note }) }).catch(() => {});
      }
    } catch { /* capture impossible : on continue */ }
    const err = await h.eval(`[...document.querySelectorAll('[class*="error" i], [role=alert]')].map((e) => e.innerText.trim()).filter(Boolean).join(' | ').slice(0, 150)`).catch(() => '');
    // 2.9.17 : pas de changement de page visible → on vérifie pour de vrai en rechargeant la fiche de modification
    try {
      await h.eval('window.onbeforeunload = null; true').catch(() => {});
      await h.goto(`https://www.vinted.fr/items/${Number(r.vintedId)}/edit`);
      await h.waitLoad(20000);
      let now = NaN;
      for (let i = 0; i < 15 && !Number.isFinite(now); i++) { now = await readVal().catch(() => NaN); if (!Number.isFinite(now)) await sleep(700); }
      if (Number.isFinite(now) && Math.abs(now - r.to) <= 0.001) return { ok: true, before: Number.isFinite(curN) ? curN : undefined, after: r.to, note: 'vérifié après rechargement' };
      if (Number.isFinite(now)) return { ok: false, note: `prix toujours à ${now} € après « Valider »${err ? ` : ${err}` : ''}${modalSeen ? ` · fenêtre : ${modalSeen.slice(0, 160)}` : ' · aucune fenêtre vue'}${diag ? ` · ${diag.slice(0, 200)}` : ''}`, before: curN };
    } catch { /* on garde l'erreur d'origine */ }
    return { ok: false, note: `enregistrement non confirmé${err ? ` : ${err}` : ''}`, before: curN };
  } finally {
    if (typeof offDialog === 'function') setTimeout(offDialog, 3000);
    if (targetId) await c.send('Target.closeTarget', { targetId }).catch(() => {});
    await sleep(800);
    await bringDotbFront(c).catch(() => {});
    c.close();
    busy.delete(p.id);
    broadcast();
  }
}

// ── Extension Groupe Barbaray : installée et mise à jour toute seule pour le profil Sourcing ──
async function syncGbExtension() {
  const key = store.settings.gbKey, base = (store.settings.gbUrl || '').replace(/\/+$/, '');
  if (!key || !base || !sourcingProfile()) return;
  const auth = { headers: { Authorization: `Bearer ${key}` } };
  const v = await fetch(`${base}/api/gb/extension?v=1`, auth).then((x) => (x.ok ? x.json() : null)).catch(() => null);
  if (!v || !v.version) return;
  let rec = store.extensions.find((e) => e.gbSourcing);
  // Liaison automatique : un jeton d'extension demandé au site avec la clé GB (plus de code à taper sur le VPS)
  const ensureToken = async () => {
    if (rec.gbToken) return;
    const t = await fetch(`${base}/api/gb/ext-token`, { method: 'POST', headers: { ...auth.headers, 'Content-Type': 'application/json' }, body: JSON.stringify({ label: 'P' + String((sourcingProfile() || {}).num || 0).padStart(3, '0') + ' Sourcing' }) })
      .then((x) => (x.ok ? x.json() : null)).catch(() => null);
    if (t && t.token) { rec.gbToken = t.token; save(); log('Extension Groupe Barbaray reliée automatiquement au site', 'success'); }
  };
  // « Mode nuit » coché d'office + jeton de liaison (l'extension lit ce fichier à son démarrage)
  const writeFlag = () => { try { fs.writeFileSync(path.join(rec.path, 'gb-night.json'), JSON.stringify({ nightMode: true, token: rec.gbToken || null, base })); } catch {} };
  if (rec && rec.version === v.version && fs.existsSync(rec.path)) {
    if (!rec.gbToken) await ensureToken();
    // toujours réécrit : « Mode nuit » coché d'office même si le fichier a disparu
    writeFlag();
    return;
  }
  const res = await fetch(`${base}/api/gb/extension`, auth);
  if (!res.ok) return;
  rec = await installExtension(Buffer.from(await res.arrayBuffer()), { source: 'groupe-barbaray', existing: rec });
  rec.gbSourcing = true;
  await ensureToken();
  writeFlag();
  save(); broadcast();
  log(`Extension Groupe Barbaray ${rec.version} prête pour le profil Sourcing`, 'success');
  // Profil Sourcing ouvert : on le relance pour charger la nouvelle version — jamais la nuit (il travaille),
  // la nouvelle version sera de toute façon chargée à sa prochaine ouverture (minuit).
  const sp = sourcingProfile();
  if (sp && openSet.has(sp.id) && !inNight() && !busy.has(sp.id)) {
    log(`${pcode(sp)} : relance pour charger l’extension ${rec.version}`, 'info');
    await closeProfile(sp.id, { quiet: true }).catch(() => {});
    await sleep(4000);
    await openProfile(sp.id).catch(() => {});
  }
}

// ── Ordres du site (connecteur Claude) : ouvrir / fermer / relancer des profils ──
let gbCmdBusy = false;
function resolveProfiles(list) {
  const out = new Set();
  for (const raw of list || []) {
    const t = String(raw).trim().toLowerCase();
    if (t === 'tous' || t === 'vinted' || t === 'all') store.profiles.filter((p) => !p.sourcing && !p.closedByVinted).forEach((p) => out.add(p));
    else if (t === 'sourcing') { const sp = sourcingProfile(); if (sp) out.add(sp); }
    else {
      const m = /^p?0*(\d{1,3})$/.exec(t);
      const p = m ? store.profiles.find((x) => x.num === Number(m[1])) : store.profiles.find((x) => (x.name || '').toLowerCase() === t || pcode(x).toLowerCase() === t);
      if (p) out.add(p);
    }
  }
  return [...out];
}
async function gbCommandsTick() {
  const key = store.settings.gbKey, base = (store.settings.gbUrl || '').replace(/\/+$/, '');
  if (!key || !base || gbCmdBusy) return;
  const headers = { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' };
  const r = await fetch(`${base}/api/gb/commands`, { headers }).then((x) => (x.ok ? x.json() : null)).catch(() => null);
  if (!r || !Array.isArray(r.commands) || !r.commands.length) return;
  gbCmdBusy = true;
  try {
    for (const c of r.commands) {
      // 2.9.99 — Contrôle à distance (Raphaël, 29/12) : gestes déclenchés depuis le dashboard SaaS /controle.
      // 6 gestes : capture (screenshot), vinted (recharge), dotb (relance auto), relancer (close+open),
      // ram (ferme les onglets inutiles), warm (lance un warm de 10 min). Résultat renvoyé via POST /api/gb/commands.
      if (c.action === 'distance' && c.geste === 'warm') { // les autres gestes : runGeste (publication en cours protégée, écran après coup)
        const p = resolveProfiles(c.profils)[0];
        const geste = String(c.geste || '');
        let ok = false, result = '';
        try {
          if (!p) { result = 'profil introuvable'; }
          else if (geste === 'vinted') {
            if (!(await portAlive(portOf(p)))) {
              const r = await openProfile(p.id, { url: 'https://www.vinted.fr/' });
              if (!r.ok) throw new Error(r.error);
              ok = true; result = 'profil ouvert sur Vinted';
            } else {
              const cdp = await CDP.forPort(portOf(p));
              try {
                const { targetInfos } = await cdp.send('Target.getTargets');
                const t = targetInfos.find((x) => x.type === 'page' && /vinted\./i.test(x.url || ''));
                if (t) {
                  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId: t.targetId, flatten: true });
                  await cdp.send('Page.reload', {}, sessionId).catch(() => {});
                  await cdp.send('Target.detachFromTarget', { sessionId }).catch(() => {});
                  ok = true; result = 'Vinted rechargé';
                } else {
                  const { targetId } = await cdp.send('Target.createTarget', { url: 'https://www.vinted.fr/' });
                  await cdp.send('Target.activateTarget', { targetId }).catch(() => {});
                  ok = true; result = 'Vinted ouvert (aucun onglet trouvé)';
                }
              } finally { cdp.close(); }
            }
          } else if (geste === 'dotb') {
            if (!(await portAlive(portOf(p)))) { result = 'profil fermé — rouvre-le d\'abord'; }
            else { const rr = await runDotbAuto(p.id, { force: true }); ok = !!rr.ok; result = ok ? 'DotB relancé' : (rr.error || 'erreur DotB'); }
          } else if (geste === 'relancer') {
            if (openSet.has(p.id) || launching.has(p.id)) await closeProfile(p.id, { quiet: true, keepInList: true });
            await sleep(3000);
            const rr = await openProfile(p.id, { force: true });
            ok = !!rr.ok; result = ok ? 'profil relancé' : (rr.error || 'erreur relance');
          } else if (geste === 'ram') {
            if (!(await portAlive(portOf(p)))) { result = 'profil fermé'; }
            else {
              const cdp = await CDP.forPort(portOf(p));
              try {
                const { targetInfos } = await cdp.send('Target.getTargets');
                let closed = 0;
                for (const t of targetInfos) {
                  if (t.type !== 'page') continue;
                  if (/^(about:blank|chrome:\/\/newtab|chrome:\/\/new-tab-page|chrome-search:)/.test(t.url || '') || !t.url) {
                    await cdp.send('Target.closeTarget', { targetId: t.targetId }).catch(() => {});
                    closed++;
                  }
                }
                ok = true; result = `${closed} onglet(s) vide(s) fermé(s)`;
              } finally { cdp.close(); }
            }
          } else if (geste === 'warm') {
            // 31/12 : file d'attente — on rapporte TOUT DE SUITE au SaaS (ne pas attendre le warm,
            // la télécommande timeout à 2 min sinon). Si trop de warms tournent déjà, on met en file.
            // 31/12 (Raphaël) : durée paramétrable depuis la télécommande (c.options.minutes : 10, 30 ou 60).
            // 10 min → focus:'vinted' (partenaires + session Vinted courte). > 10 min → focus:'vintedTimed' (session Vinted longue).
            if (busy.has(p.id)) { result = `profil occupé (${busy.get(p.id)})`; }
            else {
              const mins = Math.max(5, Math.min(120, Number((c.options && c.options.minutes) || 10)));
              const options = mins <= 15
                ? { intensity: 'court', closeAfter: false, focus: 'vinted', minutes: mins }
                : { intensity: mins >= 45 ? 'long' : 'normal', closeAfter: false, focus: 'vintedTimed', minutes: mins };
              const qr = enqueueWarm(p.id, options);
              ok = qr.ok; result = qr.result;
            }
          } else if (geste === 'capture') {
            if (!(await portAlive(portOf(p)))) { result = 'profil fermé'; }
            else {
              const cdp = await CDP.forPort(portOf(p));
              try {
                const { targetInfos } = await cdp.send('Target.getTargets');
                const t = targetInfos.find((x) => x.type === 'page' && /vinted\./i.test(x.url || '')) || targetInfos.find((x) => x.type === 'page' && !/^(about:|chrome:)/.test(x.url || ''));
                if (!t) { result = 'aucune page visible'; }
                else {
                  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId: t.targetId, flatten: true });
                  const shot = await cdp.send('Page.captureScreenshot', { format: 'jpeg', quality: 70 }, sessionId).catch(() => null);
                  await cdp.send('Target.detachFromTarget', { sessionId }).catch(() => {});
                  if (!shot || !shot.data) { result = 'capture impossible'; }
                  else {
                    // Envoie l'image à /api/gb/screenshot avec le flag commande pour qu'elle reste en mémoire seulement (RGPD)
                    const up = await fetch(`${base}/api/gb/screenshot`, {
                      method: 'POST', headers,
                      body: JSON.stringify({ commande: c.id, img: shot.data, note: t.url || '' }),
                    }).then((x) => x.ok).catch(() => false);
                    ok = !!up; result = up ? 'écran envoyé' : 'envoi au site échoué';
                  }
                }
              } finally { cdp.close(); }
            }
          } else { result = `geste inconnu : ${geste}`; }
        } catch (e) { result = `erreur : ${e.message}`.slice(0, 200); }
        await fetch(`${base}/api/gb/commands`, { method: 'POST', headers, body: JSON.stringify({ id: c.id, ok, result }) }).catch(() => {});
        log(`Contrôle à distance · ${p ? pcode(p) : '?'} · ${geste} → ${result}`, ok ? 'success' : 'warn');
        broadcast();
        continue;
      }
      if (c.action === 'supprimer') {
        // 2.9.55 (Raphaël : « régler le ménage ») — annonces que DotB ne sait plus supprimer : GB Browser les supprime
        // lui-même sur Vinted, dans le profil du compte (page de l'annonce → Supprimer → confirmation), une par une.
        const out = {};
        const p = resolveProfiles(c.profils)[0];
        const ids = (Array.isArray(c.items) ? c.items : []).map((x) => Number(x && x.v)).filter((n) => n > 0).slice(0, 10);
        if (!p) { for (const v of ids) out[v] = 'profil introuvable'; }
        else {
          if (!(await portAlive(portOf(p)))) { await openProfile(p.id, {}).catch(() => {}); await sleep(25000); }
          for (const v of ids) {
            let cdp = null, targetId = null;
            try {
              cdp = await CDP.forPort(portOf(p));
              ({ targetId } = await cdp.send('Target.createTarget', { url: 'about:blank', background: true }));
              const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
              const ev = async (expr) => { const r = await cdp.send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true }, sessionId).catch(() => null); return r && r.result ? r.result.value : null; };
              // 2.9.55 : on laisse la page se charger complètement (jusqu'à 20 s) avant d'agir, pour ne pas faire planter le profil
              const waitReady = async () => { for (let k = 0; k < 20; k++) { await sleep(1000); if (await ev(`document.readyState === 'complete' && document.querySelectorAll('button').length > 3`)) break; } await sleep(2000); };
              await cdp.send('Page.navigate', { url: `https://www.vinted.fr/items/${v}` }, sessionId).catch(() => {});
              await waitReady();
              const gone = `(() => { const t = (document.body && document.body.innerText) || ''; return /n'existe plus|n’existe plus|introuvable|page n'existe pas|a été supprimé/i.test(t) || /\/catalog|\/member\//.test(location.pathname) && !/\/items\//.test(location.pathname); })()`;
              if (await ev(gone)) { out[v] = 'ok'; continue; } // déjà supprimée
              const clickDel = `(() => { const b = [...document.querySelectorAll('button, a[role=button]')].find((x) => /^\\s*supprimer\\s*$/i.test(x.innerText || '') && x.offsetParent); if (!b) return false; b.click(); return true; })()`;
              if (!(await ev(clickDel))) { out[v] = 'bouton Supprimer introuvable (annonce pas à ce compte ?)'; continue; }
              await sleep(4000); // fenêtre de confirmation
              const confirm = `(() => { const dlg = document.querySelector('[role=dialog], [data-testid*=modal], .web_ui__Dialog__dialog') || document.body; const b = [...dlg.querySelectorAll('button')].filter((x) => x.offsetParent && /supprimer|confirmer/i.test(x.innerText || '') && !/annuler/i.test(x.innerText || '')).pop(); if (!b) return false; b.click(); return true; })()`;
              await ev(confirm);
              await sleep(8000); // le temps que Vinted enregistre la suppression
              await cdp.send('Page.navigate', { url: `https://www.vinted.fr/items/${v}` }, sessionId).catch(() => {});
              await waitReady();
              out[v] = (await ev(gone)) ? 'ok' : (await ev(`!![...document.querySelectorAll('button')].find((x) => /^\\s*supprimer\\s*$/i.test(x.innerText || '') && x.offsetParent)`)) ? 'toujours en ligne après suppression' : 'à vérifier (page sans bouton Supprimer)';
            } catch (e) { out[v] = `erreur : ${e.message}`.slice(0, 80); }
            finally {
              if (cdp && targetId) await cdp.send('Target.closeTarget', { targetId }).catch(() => {});
              if (cdp) cdp.close();
            }
            await sleep(30000); // 30 s entre deux annonces : un onglet à la fois, le profil respire
          }
        }
        const n = Object.values(out).filter((x) => x === 'ok').length;
        log(`Ménage · ${p ? pcode(p) : '?'} : ${n}/${ids.length} annonce(s) supprimée(s) sur Vinted`, n === ids.length ? 'success' : 'warn');
        await fetch(`${base}/api/gb/commands`, { method: 'POST', headers, body: JSON.stringify({ id: c.id, ok: true, result: JSON.stringify(out) }) }).catch(() => {});
        continue;
      }
      if (c.action === 'soldes') {
        // 2.9.49 : lecture seule du Porte-monnaie Vinted (disponible / en attente) dans chaque profil Vinted ouvert
        const out = {};
        for (const p of resolveProfiles(c.profils)) {
          if (!(await portAlive(portOf(p)))) { out[pcode(p)] = { erreur: 'profil fermé' }; continue; }
          let cdp = null, targetId = null;
          try {
            cdp = await CDP.forPort(portOf(p));
            ({ targetId } = await cdp.send('Target.createTarget', { url: 'about:blank', background: true }));
            const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
            await cdp.send('Page.navigate', { url: 'https://www.vinted.fr/wallet/balance' }, sessionId).catch(() => {});
            let res = { erreur: 'solde illisible' };
            for (let a = 0; a < 8; a++) {
              await sleep(2000);
              const r2 = await cdp.send('Runtime.evaluate', { returnByValue: true, expression: `(() => {
                const t = (document.body && document.body.innerText || '').replace(/\\u202f|\\u00a0/g, ' ');
                const num = (s) => s ? parseFloat(s.replace(/\\s/g, '').replace(',', '.')) : null;
                const d = t.match(/([\\d\\s.,]+)\\s*€\\s*\\n?\\s*Montant disponible/i) || t.match(/Montant disponible\\s*:?\\s*([\\d\\s.,]+)\\s*€/i);
                const w = t.match(/Montant en attente\\s*\\n?\\s*([\\d\\s.,]+)\\s*€/i);
                if (!d && !w) return /connecte|se connecter|log in/i.test(t) ? { erreur: 'Vinted déconnecté' } : null;
                return { dispo: d ? num(d[1]) : 0, attente: w ? num(w[1]) : 0 };
              })()` }, sessionId).catch(() => null);
              const v = r2 && r2.result && r2.result.value;
              if (v) { res = v; break; }
            }
            out[pcode(p)] = res;
          } catch (e) { out[pcode(p)] = { erreur: e.message.slice(0, 80) }; }
          finally {
            if (cdp && targetId) await cdp.send('Target.closeTarget', { targetId }).catch(() => {});
            if (cdp) cdp.close();
          }
          await sleep(1500);
        }
        log(`Soldes Vinted relevés : ${Object.keys(out).length} profil(s)`, 'info');
        await fetch(`${base}/api/gb/commands`, { method: 'POST', headers, body: JSON.stringify({ id: c.id, ok: true, result: JSON.stringify(out) }) }).catch(() => {});
        continue;
      }
      if (c.action === 'distance') { runGeste(c).catch((e) => log(`À distance : ${e.message}`, 'warn')); continue; }
      if (c.action === 'ouvrir' || c.action === 'fermer') { runOrder(c).catch((e) => log(`Ordre du site : ${e.message}`, 'warn')); continue; }
      const ps = resolveProfiles(c.profils);
      const done = [];
      log(`Ordre du site : ${c.action} ${ps.map(pcode).join(', ') || '(aucun profil reconnu)'}`, 'info');
      for (const p of ps) {
        try {
          const open = openSet.has(p.id) || launching.has(p.id);
          if (c.action === 'fermer') {
            if (open) { await closeProfile(p.id, { quiet: true }); done.push(`${pcode(p)} fermé`); } else done.push(`${pcode(p)} déjà fermé`);
          } else if (c.action === 'ouvrir') {
            if (open) { done.push(`${pcode(p)} déjà ouvert`); continue; }
            const res = await openProfile(p.id, p.sourcing ? { url: 'https://fr.shein.com/' } : {});
            done.push(res && res.ok === false ? `${pcode(p)} : ${res.error}` : `${pcode(p)} ouvert`);
            await sleep(25000);
          } else if (c.action === 'ouvrir_page') {
            // 2.9.48 : page Vinted demandée par GB SHOP. Pour un transfert (wallet/payouts/new), le montant est prérempli
            // avec TOUT le solde disponible, mais le bouton « Transférer vers un compte bancaire » reste à cliquer à la main.
            const url = String(c.url || '');
            if (!/^https:\/\/www\.vinted\.fr\//.test(url)) { done.push(`${pcode(p)} : adresse refusée`); continue; }
            if (!(await portAlive(portOf(p)))) {
              const res = await openProfile(p.id, {});
              if (res && res.ok === false) { done.push(`${pcode(p)} : ${res.error}`); continue; }
              await sleep(25000);
            }
            const cdp = await CDP.forPort(portOf(p));
            try {
              const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
              const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
              await cdp.send('Page.navigate', { url }, sessionId).catch(() => {});
              await cdp.send('Target.activateTarget', { targetId }).catch(() => {});
              if (/\/wallet\/payouts\/new/.test(url)) {
                let note = 'montant non prérempli (remplis-le à la main)';
                for (let a = 0; a < 8; a++) {
                  await sleep(2500);
                  const r = await cdp.send('Runtime.evaluate', { returnByValue: true, expression: `(() => {
                    const m = (document.body && document.body.innerText || '').match(/Montant disponible\\s*:?\\s*([\\d\\s\\u202f.,]+)\\s*€/i);
                    if (!m) return { wait: true };
                    const n = parseFloat(m[1].replace(/[\\s\\u202f]/g, '').replace(',', '.'));
                    if (!(n > 0)) return { zero: true };
                    // 2.9.49 : le champ du MONTANT (sous « Montant du transfert »), jamais la barre de recherche du haut
                    const vis = [...document.querySelectorAll('input')].filter((i) => i.offsetParent && !/hidden|checkbox|radio|search/.test(i.type) && !i.closest('header, [role=search], form[action*=catalog]') && !/recherch|search/i.test((i.placeholder || '') + (i.name || '') + (i.id || '')));
                    const near = (i) => { let e = i; for (let k = 0; k < 6 && e; k++, e = e.parentElement) if (/Montant du transfert/i.test(e.innerText || '')) return true; return false; };
                    const inp = vis.find(near) || vis.find((i) => /€/.test((i.value || '') + (i.placeholder || '')));
                    if (!inp) return { wait: true };
                    inp.focus(); inp.select();
                    return { amount: n.toFixed(2).replace('.', ',') };
                  })()` }, sessionId).catch(() => null);
                  const v = r && r.result && r.result.value;
                  if (!v || v.wait) continue;
                  if (v.zero) { note = 'solde disponible : 0 €'; break; }
                  await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8 }, sessionId).catch(() => {});
                  await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8 }, sessionId).catch(() => {});
                  await cdp.send('Input.insertText', { text: v.amount }, sessionId).catch(() => {});
                  note = `${v.amount} € prêts — clique « Transférer vers un compte bancaire »`;
                  if (c.confirm) {
                    // 2.9.48 : transfert validé à la demande de GB SHOP (bouton « Transférer tout », confirmé dans GB SHOP).
                    // Uniquement si le champ contient bien tout le solde ; si Vinted demande une vérification, on s'arrête.
                    await sleep(1200);
                    const k = await cdp.send('Runtime.evaluate', { returnByValue: true, expression: `(() => {
                      let inp = document.activeElement && document.activeElement.tagName === 'INPUT' ? document.activeElement : null;
                      if (inp) { let e = inp, ok = false; for (let k = 0; k < 6 && e; k++, e = e.parentElement) if (/Montant du transfert/i.test(e.innerText || '')) ok = true; if (!ok) return 'mauvais champ rempli'; }
                      const val = inp ? parseFloat(String(inp.value).replace(/[^\\d,.]/g, '').replace(',', '.')) : NaN;
                      if (!(Math.abs(val - ${Number(v.amount.replace(',', '.'))}) < 0.005)) return 'montant différent (' + (inp ? inp.value : '?') + ')';
                      const b = [...document.querySelectorAll('button')].find((x) => /Transférer vers un compte bancaire/i.test(x.innerText || '') && !x.disabled);
                      if (!b) return 'bouton Transférer introuvable';
                      b.click(); return 'ok';
                    })()` }, sessionId).catch(() => null);
                    const kv = k && k.result && k.result.value;
                    if (kv !== 'ok') { note = `${v.amount} € préremplis, pas validé : ${kv || 'erreur'} — termine à la main`; break; }
                    await sleep(6000);
                    const after = await cdp.send('Runtime.evaluate', { returnByValue: true, expression: `(location.href + ' | ' + (document.body && document.body.innerText || '').slice(0, 1500))` }, sessionId).catch(() => null);
                    const txt = String(after && after.result && after.result.value || '');
                    if (/vérifi|code|SMS|identit|authentif|confirme ton/i.test(txt) && /payouts\/new/.test(txt)) note = `${v.amount} € : Vinted demande une vérification — à faire à la main dans l'onglet ouvert`;
                    else if (/erreur|impossible|échou/i.test(txt) && /payouts\/new/.test(txt)) note = `${v.amount} € : Vinted a refusé le transfert — regarde l'onglet ouvert`;
                    else {
                      note = `${v.amount} € transférés (validé) — onglet fermé, vérifie dans l'Historique du porte-monnaie`;
                      // 2.9.51 : transfert validé → l'onglet se ferme tout seul 10 s après (on le garde ouvert en cas de vérification ou d'erreur)
                      await sleep(10000);
                      await cdp.send('Target.closeTarget', { targetId }).catch(() => {});
                    }
                  }
                  break;
                }
                done.push(`${pcode(p)} : ${note}`);
              } else done.push(`${pcode(p)} : page ouverte`);
              await cdp.send('Target.detachFromTarget', { sessionId }).catch(() => {});
            } finally { cdp.close(); }
          } else if (c.action === 'relancer') {
            if (open) { await closeProfile(p.id, { quiet: true, keepInList: true }); await sleep(5000); }
            const res = await openProfile(p.id, p.sourcing ? { url: 'https://fr.shein.com/' } : {});
            done.push(res && res.ok === false ? `${pcode(p)} : ${res.error}` : `${pcode(p)} relancé`);
            await sleep(25000);
          }
        } catch (e) { done.push(`${pcode(p)} : ${e.message}`); }
      }
      await fetch(`${base}/api/gb/commands`, { method: 'POST', headers, body: JSON.stringify({ id: c.id, ok: ps.length > 0, result: done.join(' · ') || 'aucun profil reconnu' }) }).catch(() => {});
      broadcast();
    }
  } finally { gbCmdBusy = false; }
}

async function scheduler() {
  if (schedulerBusy) return;
  schedulerBusy = true;
  try {
    const now = Date.now();
    const d = today();
    { const h = parisNow(); if ((h.h > 0 || h.m >= 5) && h.h < 4 && !nightRunning && (!nightOn() || store.nightStartedDay === d) && store.recoursDay !== d) { store.recoursDay = d; save(); suiviRecours().catch((e) => log(`Recours : ${e.message}`, 'warn')); } }
    if (nightOn() && !nightRunning) {
      if (inNight() && store.nightStartedDay !== d) { store.nightStartedDay = d; save(); nightStart().catch((e) => log(`Mode nuit : ${e.message}`, 'error')); }
      else if (parisNow().h >= NIGHT_TO && store.nightStartedDay === d && store.nightEndedDay !== d) { store.nightEndedDay = d; save(); nightEnd().catch((e) => log(`Fin de nuit : ${e.message}`, 'error')); }
    }
    // 2.9.17 : profil Sourcing ouvert aussi la journée (vérification des prix en continu par l'extension)
    if (store.settings.sourcingDay !== false && nightOn() && !inNight() && !nightRunning) {
      const sp = sourcingProfile();
      if (sp && !openSet.has(sp.id) && !launching.has(sp.id) && !busy.has(sp.id) && Date.now() - (store.sourcingDayTry || 0) > 15 * 60e3) {
        store.sourcingDayTry = Date.now();
        log(`${pcode(sp)} : ouverture du profil Sourcing (vérification des prix en journée)`, 'info');
        openProfile(sp.id, { url: 'https://fr.shein.com/' }).catch(() => {});
      }
    }
    if (nightWarmOn() && inNight() && !nightRunning) nightWarmTick().catch((e) => log(`Warm de nuit : ${e.message}`, 'error'));
    if (store.settings.nightlyRestart !== false && store.lastNightly !== d && parisNow().h === 4) {
      store.lastNightly = d; save();
      nightlyRestart().catch(() => {});
    }
    const mc = store.settings.morningCheck || {};
    if (mc.enabled !== false && store.lastMorning !== d && parisNow().h >= (mc.hour ?? 8)) {
      store.lastMorning = d; save();
      morningCheck(false).catch(() => {});
    }
    // Comptes en création : prêts après 24 h
    for (const a of store.accounts || []) {
      if (a.createdAt && !a.readyNotified && now - Date.parse(a.createdAt) >= 24 * 3600e3) {
        a.readyNotified = true; save(); broadcast();
        notify('Compte prêt à ajouter', `${a.pseudo || a.email} a plus de 24 h : tu peux l’ajouter au navigateur.`);
        log(`Compte ${a.pseudo || a.email} : 24 h passées, prêt à ajouter`, 'success');
      }
    }
    for (const p of store.profiles) {
      if (p.prudence && Date.parse(p.prudence.until) <= now) {
        log(`${pcode(p)} : fin de la prudence`, 'success');
        notify('Fin de la prudence', `${pcode(p)} ${p.name} : les publications peuvent reprendre.`);
        p.prudence = null; save(); broadcast();
        if (p.dotbAuto && openSet.has(p.id)) runDotbAuto(p.id).catch(() => {});
      }
      const day = planDay(p);
      if (day && day > PLAN_DAYS && !p.warmPlan.done) {
        p.warmPlan.done = true; save(); broadcast();
        notify('Plan de chauffe terminé', `${pcode(p)} ${p.name} est chauffé (7 jours) : tu peux lancer DotB.`);
        log(`${pcode(p)} : plan de chauffe 7 jours terminé`, 'success');
      }
      const inPlan = day && day <= PLAN_DAYS;
      if (p.sourcing || (!p.autoWarm && !inPlan)) continue;
      if (nightWarmOn()) continue; // mode nuit : le warm se fait la nuit (nightWarmTick), pas en journée
      if (store.settings.warmPaused !== false) continue; // 2.9.21 (25/11, Raphaël : « mets en pause les warmers ») : AUCUN warm automatique, même plan 7 j (réglage warmPaused=false pour reprendre)
      if (p.lastWarm && p.lastWarm.slice(0, 10) === d) continue;
      if (!p.nextWarmAt || p.nextWarmAt.slice(0, 10) !== d) { p.nextWarmAt = pickWarmTime(d); save(); }
      if (now < Date.parse(p.nextWarmAt) || busy.has(p.id)) continue;
      const intensity = inPlan ? PLAN_INTENSITY[day - 1] : undefined;
      log(`${pcode(p)} : warm automatique${inPlan ? ` (chauffe jour ${day}/7)` : ''}`);
      p.nextWarmAt = null;
      await warmProfile(p.id, { intensity, closeAfter: true });
      break; // un warm automatique à la fois
    }
  } finally { schedulerBusy = false; }
}

// ── Score de santé des comptes ────────────────────────
const MOTIF_LABEL = { automatisation: 'automatisation', non_lu: 'motif non lu', autre: 'autre motif' };
const MOTIF_PTS = { automatisation: 28, non_lu: 15, autre: 12 };
const DAY = 864e5;

function prudenceActive(p) { return !!(p.prudence && Date.parse(p.prudence.until) > Date.now()); }

function computeHealth(p) {
  if (p.closedByVinted) return { score: 0, level: 'ferme', factors: [], main: 'Fermé par Vinted', advice: 'Compte fermé par Vinted : à archiver.', prudenceAdvised: false };
  const f = [];
  const now = Date.now();
  // Restrictions (pondérées par ancienneté)
  let rTotal = 0;
  const byMotif = {};
  for (const r of p.restrictions || []) {
    const age = now - Date.parse(r.at);
    if (age > 30 * DAY) continue;
    const k = age < 7 * DAY ? 1 : age < 14 * DAY ? 0.5 : 0.25;
    const pts = Math.round((MOTIF_PTS[r.motif] || 12) * k);
    rTotal += pts;
    byMotif[r.motif] = (byMotif[r.motif] || 0) + pts;
  }
  if (rTotal) {
    const top = Object.entries(byMotif).sort((a, b) => b[1] - a[1])[0][0];
    f.push({ label: `Restriction ${top === 'automatisation' ? 'pour automatisation' : top === 'non_lu' ? 'au motif non lu' : 'Vinted'}`, pts: Math.min(60, rTotal), key: 'restr-' + top });
  }
  if (p.vinted && p.vinted.logged === false) f.push({ label: 'Vinted déconnecté', pts: 20, key: 'logout' });
  const px = proxy.parseProxy(p.proxy);
  if (!px) f.push({ label: 'Pas de proxy (IP partagée)', pts: 6, key: 'noproxy' });
  else if (p.proxyTest && !p.proxyTest.ok) f.push({ label: 'Proxy hors ligne', pts: 12, key: 'proxyoff' });
  const shr = sharedWith(p);
  if (shr.ipShared.length && px) f.push({ label: `IP partagée avec ${shr.ipShared.map((x) => pcode(x)).join(', ')}`, pts: 15, key: 'sharedip' });
  if (shr.fpShared.length) f.push({ label: `Empreinte identique à ${shr.fpShared.map((x) => pcode(x)).join(', ')}`, pts: 8, key: 'sharedfp' });
  const sh = p.sheet || {};
  if (!sh.origin || !sh.createdOn) f.push({ label: 'Origine / date de création inconnues', pts: 5, key: 'sheet' });
  if (sh.createdOn) {
    const age = now - Date.parse(sh.createdOn);
    if (age < 7 * DAY) f.push({ label: 'Compte de moins de 7 jours', pts: 15, key: 'young' });
    else if (age < 30 * DAY) f.push({ label: 'Compte de moins de 30 jours', pts: 8, key: 'young' });
  }
  if (p.vstats && p.vstats.items >= 5) {
    const avg = p.vstats.views / p.vstats.items;
    if (avg < 3) f.push({ label: 'Vues et ventes', pts: 6, key: 'views' });
    else if (avg < 8) f.push({ label: 'Vues et ventes', pts: 3, key: 'views' });
  }
  if (!p.lastWarm && !p.importSource) f.push({ label: 'Jamais warmé', pts: 3, key: 'warm' });
  const score = Math.max(0, Math.min(100, 100 - f.reduce((a, x) => a + x.pts, 0)));
  const level = score >= 75 ? 'solide' : score >= 55 ? 'surveiller' : score >= 35 ? 'fragile' : 'critique';
  f.sort((a, b) => b.pts - a.pts);
  const main = f[0];
  const lastR = [...(p.restrictions || [])].sort((a, b) => Date.parse(b.at) - Date.parse(a.at))[0];
  const lastAge = lastR ? now - Date.parse(lastR.at) : Infinity;
  const prudenceAdvised = !prudenceActive(p) && ((lastAge < 48 * 3600e3 && !lastR.liftedAt) || lastAge < 24 * 3600e3 || score < 40);
  let advice = 'Rien à faire : les automatisations peuvent tourner normalement.';
  if (main) {
    if (main.key === 'restr-automatisation' && lastAge < 7 * DAY) advice = 'Publie peu et étale (1 à 2 annonces par jour, pas de republication en série) : restriction pour automatisation il y a moins d’une semaine.';
    else if (main.key === 'restr-non_lu' && lastAge < 48 * 3600e3) advice = 'Prudence conseillée 24 h : restriction récente dont le motif n’a pas été lu (ouvre le message de Vinted pour le connaître).';
    else if (main.key.startsWith('restr')) advice = 'Garde un œil sur ce compte quelques jours et évite les republications en série.';
    else if (main.key === 'logout') advice = 'Reconnecte le compte Vinted dans le profil (ou recopie les cookies depuis la source).';
    else if (main.key === 'proxyoff') advice = 'Le proxy ne répond plus : change-le avant de rouvrir le profil.';
    else if (main.key === 'sharedip') advice = 'Deux comptes sortent avec la même IP : donne à chacun son propre proxy, sinon Vinted peut les relier.';
    else if (main.key === 'sharedfp') advice = 'Deux comptes ont exactement la même empreinte : génère une nouvelle empreinte pour le compte le plus récent.';
    else if (main.key === 'noproxy') advice = 'Ajoute un proxy dédié (idéalement résidentiel FR) pour ne pas partager l’IP avec tes autres comptes.';
    else if (main.key === 'sheet') advice = 'Renseigne l’origine et la date de création du compte (fiche du compte) : l’analyse sera plus juste.';
    else if (main.key === 'young') advice = 'Compte jeune : laisse tourner le plan de chauffe et publie très progressivement.';
    else if (main.key === 'views') advice = 'Peu de vues : renouvelle photos et titres, et fais un warm régulier.';
    else if (main.key === 'warm') advice = 'Lance un warm ou le plan de chauffe 7 jours.';
  }
  return { score, level, factors: f, main: main ? `${main.label} (− ${main.pts})` : 'aucun', advice, prudenceAdvised };
}

function addRestriction(p, { motif = 'non_lu', at, source = 'manuel', text = '' }) {
  p.restrictions = p.restrictions || [];
  const t = at || new Date().toISOString();
  // Doublon : même source dans les 12 h
  if (p.restrictions.some((r) => r.source === source && Math.abs(Date.parse(r.at) - Date.parse(t)) < 12 * 3600e3)) return false;
  p.restrictions.push({ id: crypto.randomBytes(4).toString('hex'), at: t, motif, source, text: String(text).slice(0, 300) });
  log(`${pcode(p)} ${p.name} : restriction Vinted ${MOTIF_LABEL[motif] || ''} (${source})`, 'error');
  notify('Restriction Vinted', `${pcode(p)} ${p.name} : ${MOTIF_LABEL[motif] || 'restriction'}${source !== 'manuel' ? ' (détectée par GB)' : ''}`);
  const left = 48 - (Date.now() - Date.parse(t)) / 3600e3; // 48 h à partir de la restriction
  if (store.settings.autoPrudence !== false && left > 0.5) setPrudence(p, left, true, `restriction ${MOTIF_LABEL[motif] || ''}`);
  save(); broadcast();
  return true;
}

function setPrudence(p, hours, auto = false, reason = '') {
  if (!hours) {
    p.prudence = null;
    log(`${pcode(p)} : prudence levée`);
    save(); broadcast();
    if (p.dotbAuto) runDotbAuto(p.id).catch(() => {});
    return;
  }
  p.prudence = { since: new Date().toISOString(), until: new Date(Date.now() + hours * 3600e3).toISOString(), auto, reason };
  // 2.9.56 (Raphaël : « en restriction, DotB doit rester actif, c'est juste les publications ») — on coupe seulement les
  // messages aux likes : DotB est arrêté puis relancé tout de suite avec pont + commandes + Smart Agent. Les publications
  // restent bloquées côté GB SHOP pendant la pause.
  log(`${pcode(p)} : prudence ${Math.round(hours)} h${reason ? ' — ' + reason : ''} (DotB reste actif, publications en pause${store.settings.likesPrudence === false ? ', likes coupés' : ''})`, 'warn');
  save(); broadcast();
  if (store.settings.likesPrudence !== false) return; // les likes continuent : inutile de couper DotB pour le relancer
  (async () => {
    await stopDotbAuto(p.id).catch(() => {});
    await sleep(8000);
    if (p.dotbAuto && openSet.has(p.id)) await runDotbAuto(p.id).catch(() => {});
  })();
}

async function stopDotbAuto(id) {
  const p = findProfile(id);
  if (!p || !(await portAlive(portOf(p)))) return;
  const c = await CDP.forPort(portOf(p));
  try {
    const res = await dotbauto.stopAutomations(c);
    log(`${pcode(p)} : automatisations DotB arrêtées (${res} carte(s))`, 'warn');
  } catch (e) { log(`${pcode(p)} : arrêt DotB impossible — ${e.message}`, 'warn'); } finally { c.close(); }
}

// Bandeau de restriction affiché par Vinted + statistiques (vues) du dressing
const BANNER_RE = /(ton|votre) compte.{0,60}(restreint|limit[ée]|suspendu|bloqu[ée])|(restreint|limit[ée]|suspendu).{0,40}(ton|votre) compte|account.{0,40}(restricted|suspended|limited)/i;
// 2.9.93 : détection des bans DÉFINITIFS (différent d'une restriction temporaire). Mots-clés séparés
// pour ne pas marquer banni à vie un compte juste restreint. Déclenche l'auto-marquage banned.
const BAN_PERMANENT_RE = /(bloqu[ée]|suspendu|d[ée]sactiv[ée]).{0,40}(d[ée]finitiv|permanent|a vie)|(d[ée]finitiv|permanent).{0,40}(bloqu[ée]|suspendu|d[ée]sactiv[ée])|activit[ée] frauduleuse|permanently (suspended|blocked|banned)|account (has been )?(permanently|definitively) (suspended|blocked|banned|disabled)/i;
async function vintedPageCheck(p, c, sessionId, user) {
  const r = await c.send('Runtime.evaluate', { expression: `(() => { const t = (document.body && document.body.innerText || '').slice(0, 8000); const m = t.match(${BANNER_RE}); return m ? t.slice(Math.max(0, m.index - 80), m.index + 220) : ''; })()`, returnByValue: true }, sessionId, 10000).catch(() => null);
  const banner = r && r.result && r.result.value;
  if (banner && !p.vbanner) {
    p.vbanner = true;
    addRestriction(p, { motif: /automatis|logiciel|robot|\bbot\b|script/i.test(banner) ? 'automatisation' : 'non_lu', source: 'vinted', text: banner });
  } else if (!banner && p.vbanner) {
    p.vbanner = false;
    const last = [...(p.restrictions || [])].sort((a, b) => Date.parse(b.at) - Date.parse(a.at))[0];
    if (last && !last.liftedAt) { last.liftedAt = new Date().toISOString(); log(`${pcode(p)} : restriction Vinted levée`, 'success'); }
    save(); broadcast();
  }
  // 2.9.93 — Auto-détection du ban définitif : si la bannière contient les mots-clés "définitivement",
  // "permanent", "activité frauduleuse", on marque banned automatiquement (sans attendre un clic manuel
  // ni la liste bannedIds du SaaS). Ne s'applique qu'à un compte qui n'est pas déjà banni.
  if (banner && !p.banned && BAN_PERMANENT_RE.test(banner)) {
    p.banned = true;
    p.banDate = new Date().toISOString();
    p.banSource = 'detected';
    p.banReason = banner.slice(0, 160);
    p.recoursStatus = 'pending';
    store.keepOpen = (store.keepOpen || []).filter((x) => x !== p.id);
    log(`${pcode(p)} ${p.name} : ban définitif détecté sur Vinted — profil désactivé, recours à envoyer`, 'warn');
    notify('Compte banni à vie', `${pcode(p)} ${p.name} : recours à envoyer`);
    save(); broadcast();
    // Ferme le profil après un délai — on le laisse finir ce qu'il fait pour pas interrompre un check en cours
    setTimeout(() => { if (openSet.has(p.id)) closeProfile(p.id, { quiet: true }).catch(() => {}); }, 5000);
  }
  // Vues du dressing (au plus toutes les 6 h)
  if (user && user.id && (!p.vstats || Date.now() - Date.parse(p.vstats.at) > 6 * 3600e3)) {
    const w = await c.send('Runtime.evaluate', {
      expression: `fetch('/api/v2/wardrobe/${user.id}/items?page=1&per_page=96&order=relevance', { credentials: 'include', headers: { accept: 'application/json' } })
        .then((r) => r.ok ? r.json() : null).then((j) => j && j.items ? { items: j.items.length, total: (j.pagination && j.pagination.total_entries) || j.items.length, views: j.items.reduce((a, i) => a + (i.view_count || 0), 0), favs: j.items.reduce((a, i) => a + (i.favourite_count || 0), 0) } : null).catch(() => null)`,
      awaitPromise: true, returnByValue: true,
    }, sessionId, 20000).catch(() => null);
    const v = w && w.result && w.result.value;
    if (v && v.items) {
      p.vstats = { items: v.total, views: Math.round(v.views * (v.total / v.items)), favs: v.favs, at: new Date().toISOString() };
      if (!p.sheet) p.sheet = {};
      if (!p.sheet.createdOn && user.created_at) p.sheet.createdOn = String(user.created_at).slice(0, 10);
      save(); broadcast();
    }
  }
  await hiddenCheck(p, c, sessionId, user).catch(() => {}); // attendu : la connexion CDP est fermée juste après
}

// ── 2.9.33 (28/11, Raphaël) : annonces masquées par Vinted (photos de mauvaise qualité…) ──
// GB lit le dressing du compte (toutes les 2 h), repère les annonces masquées et les envoie au site, qui les retire puis les
// reprogramme (quota normal). Le site garde un mode « observer » : il note seulement ce qu'il reçoit, sans rien faire.
async function hiddenCheck(p, c, sessionId, user) {
  if (!user || !user.id || !p.dotbAccountId) return;
  if (p.hiddenAt && Date.now() - Date.parse(p.hiddenAt) < 2 * 3600e3) return;
  const key = store.settings.gbKey, base = (store.settings.gbUrl || '').replace(/\/+$/, '');
  if (!key || !base) return;
  p.hiddenAt = new Date().toISOString(); save();
  const w = await c.send('Runtime.evaluate', {
    expression: `(async () => { const out = []; const flags = {}; let total = 0;
      for (let pg = 1; pg <= 5; pg++) {
        const r = await fetch('/api/v2/wardrobe/${user.id}/items?page=' + pg + '&per_page=96&order=relevance', { credentials: 'include', headers: { accept: 'application/json' } });
        if (!r.ok) break; const j = await r.json(); const its = j.items || []; total += its.length;
        for (const i of its) {
          for (const k of Object.keys(i)) if (typeof i[k] === 'boolean' && i[k]) flags[k] = (flags[k] || 0) + 1;
          if (i.is_hidden === true) out.push({ id: i.id, title: String(i.title || '').slice(0, 120) });
        }
        if (its.length < 96) break;
      }
      return { hidden: out, flags, total };
    })()`,
    awaitPromise: true, returnByValue: true,
  }, sessionId, 45000).catch(() => null);
  const v = w && w.result && w.result.value;
  if (!v) return;
  try {
    await fetch(`${base}/api/gb/hidden-items`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
      body: JSON.stringify({ dotbAccountId: p.dotbAccountId, profil: pcode(p), hidden: v.hidden, flags: v.flags, total: v.total }),
      signal: AbortSignal.timeout(20000),
    });
    if (v.hidden.length) log(`${pcode(p)} : ${v.hidden.length} annonce(s) masquée(s) repérée(s) sur Vinted, envoyées au site`, 'warn');
  } catch { /* site injoignable : on réessaiera dans 2 h */ }
}

// ── IP et empreinte partagées entre comptes ───────────
let realIp = null; // IP réelle du PC (profils sans proxy)
async function refreshRealIp() {
  const r = await proxy.testProxy(null, 8);
  if (r.ok) realIp = { ip: r.ip, country: r.countryCode, at: new Date().toISOString() };
}
function currentIp(p) {
  if (!proxy.parseProxy(p.proxy)) return realIp ? realIp.ip : 'IP réelle';
  return p.proxyTest && p.proxyTest.ok ? p.proxyTest.ip : null;
}
function fpKey(fp) { return fp && fp.screen && fp.gpu ? `${fp.screen.width}x${fp.screen.height}|${fp.gpu.renderer}|${fp.cores}|${fp.memory}` : null; } // Mac : matériel réel partagé, pas d'alerte
function sharedWith(p) {
  const ip = currentIp(p), k = fpKey(p.fp);
  const ipShared = ip ? store.profiles.filter((x) => x.id !== p.id && !x.closedByVinted && currentIp(x) === ip) : [];
  const fpShared = k ? store.profiles.filter((x) => x.id !== p.id && fpKey(x.fp) === k) : [];
  return { ip, ipShared, fpShared };
}
function recordIp(p, test) {
  if (!test || !test.ok) return;
  p.ipHistory = p.ipHistory || [];
  const last = p.ipHistory[p.ipHistory.length - 1];
  if (last && last.ip === test.ip) { last.seen = new Date().toISOString(); return; }
  p.ipHistory.push({ ip: test.ip, country: test.countryCode, at: new Date().toISOString(), seen: new Date().toISOString() });
  if (p.ipHistory.length > 30) p.ipHistory.shift();
  if (last) {
    const msg = last.country !== test.countryCode
      ? `${pcode(p)} ${p.name} : l’IP a changé de pays (${last.country} → ${test.countryCode})`
      : `${pcode(p)} ${p.name} : nouvelle IP ${test.ip} (avant ${last.ip})`;
    log(msg, last.country !== test.countryCode ? 'error' : 'warn');
    if (last.country !== test.countryCode) notify('IP changée de pays', msg);
  }
}
let lastConflicts = new Set();
function checkConflicts() {
  const now = new Set();
  for (const p of store.profiles) {
    const { ip, ipShared, fpShared } = sharedWith(p);
    if (ipShared.length && proxy.parseProxy(p.proxy)) now.add(`ip:${ip}`);
    if (fpShared.length) now.add(`fp:${fpKey(p.fp)}`);
  }
  for (const c of now) if (!lastConflicts.has(c)) {
    const [type, val] = [c.slice(0, 2), c.slice(3)];
    const who = store.profiles.filter((p) => (type === 'ip' ? currentIp(p) === val : fpKey(p.fp) === val)).map((p) => pcode(p)).join(', ');
    const msg = type === 'ip' ? `Même IP (${val}) sur ${who}` : `Même empreinte sur ${who}`;
    log(msg + ' — Vinted peut relier ces comptes', 'error');
    notify(type === 'ip' ? 'IP partagée entre comptes' : 'Empreinte partagée', msg);
  }
  lastConflicts = now;
}

// ── Contrôle du matin ─────────────────────────────────
let morningRunning = false;
async function morningCheck(manual = false) {
  if (morningRunning) return { ok: false, error: 'Contrôle déjà en cours' };
  morningRunning = true;
  send('gb:morning', { running: true });
  log(`Contrôle ${manual ? 'manuel' : 'du matin'} de ${store.profiles.length} compte(s)…`);
  const issues = [];
  try {
    await refreshRealIp().catch(() => {});
    for (const p of store.profiles.filter((x) => !x.closedByVinted)) {
      send('gb:morning', { running: true, current: `${pcode(p)} ${p.name}` });
      const px = proxy.parseProxy(p.proxy);
      if (px) {
        const t = await proxy.testProxy(px, store.settings.proxyTimeout);
        p.proxyTest = { ...t, at: new Date().toISOString() };
        recordIp(p, t);
        if (!t.ok) issues.push(`${pcode(p)} ${p.name} : proxy hors ligne`);
      }
      const logged = openSet.has(p.id) ? await refreshVinted(p.id) : (!busy.has(p.id) ? await checkVintedHeadless(p.id) : null);
      if (logged === false) issues.push(`${pcode(p)} ${p.name} : Vinted déconnecté`);
      const h = computeHealth(p);
      if (h.level === 'critique' || h.level === 'fragile') issues.push(`${pcode(p)} ${p.name} : ${h.level === 'critique' ? 'critique' : 'fragile'} (${h.score})`);
      if (prudenceActive(p)) issues.push(`${pcode(p)} ${p.name} : en prudence`);
      const sh = sharedWith(p);
      if (sh.ipShared.length && px) issues.push(`${pcode(p)} ${p.name} : IP partagée avec ${sh.ipShared.map((x) => pcode(x)).join(', ')}`);
    }
    if (store.settings.dotbToken) {
      const acc = await dotbFetch('GET', '/accounts');
      if (!acc.error) {
        for (const a of (acc.data && acc.data.data) || []) {
          const prof = store.profiles.find((x) => String(x.dotbAccountId) === String(a.id));
          if (prof && openSet.has(prof.id) && !(a.bridge && a.bridge.connected)) issues.push(`${pcode(prof)} ${prof.name} : DotB hors ligne`);
        }
      }
    }
    checkConflicts();
    const okCount = store.profiles.filter((p) => !issues.some((i) => i.startsWith(pcode(p) + ' '))).length;
    const report = { at: new Date().toISOString(), total: store.profiles.length, ok: okCount, issues: [...new Set(issues)] };
    store.reports = [...(store.reports || []), report].slice(-30);
    store.lastMorning = new Date().toISOString().slice(0, 10);
    save(); broadcast();
    const summary = `${okCount} compte(s) OK${report.issues.length ? ` · ${report.issues.length} point(s) à voir` : ' · rien à signaler'}`;
    log(`Contrôle terminé : ${summary}${report.issues.length ? ' — ' + report.issues.join(' ; ') : ''}`, report.issues.length ? 'warn' : 'success');
    notify(manual ? 'Contrôle terminé' : 'Contrôle du matin', report.issues.length ? `${summary}\n${report.issues.slice(0, 3).join('\n')}` : summary);
    return { ok: true, report };
  } finally {
    morningRunning = false;
    send('gb:morning', { running: false });
  }
}

// ── Rythme de publication (DotB) ──────────────────────
let lastPubCheck = new Date().toISOString();
async function pubWatch() {
  if (!store.settings.dotbToken) return;
  const since = lastPubCheck;
  lastPubCheck = new Date().toISOString();
  const ev = await dotbFetch('GET', `/events?type=publish.succeeded&since=${encodeURIComponent(since)}&limit=100`);
  if (ev.error) return;
  const day = new Date().toISOString().slice(0, 10);
  store.pubCounts = store.pubCounts || {};
  for (const e of (ev.data && ev.data.data) || []) {
    const d = e.data || {};
    const acc = d.vinted_account_id || d.account_id || (d.account && d.account.id) || (d.item && (d.item.vinted_account_id || d.item.account_id));
    if (!acc) continue;
    const key = `${acc}|${day}`;
    store.pubCounts[key] = (store.pubCounts[key] || 0) + 1;
  }
  // nettoyage des vieux jours
  for (const k of Object.keys(store.pubCounts)) if (!k.endsWith(day) && Date.now() - Date.parse(k.split('|')[1]) > 3 * DAY) delete store.pubCounts[k];
  const th = store.settings.pubAlert || { normal: 40, fragile: 15 };
  store.pubAlerted = store.pubAlerted || {};
  for (const p of store.profiles.filter((x) => x.dotbAccountId)) {
    const n = store.pubCounts[`${p.dotbAccountId}|${day}`] || 0;
    const h = computeHealth(p);
    const fragile = h.level === 'fragile' || h.level === 'critique';
    const limit = prudenceActive(p) ? 1 : fragile ? th.fragile : th.normal;
    const ak = `${p.id}|${day}`;
    if (n >= limit && !store.pubAlerted[ak]) {
      store.pubAlerted[ak] = true;
      const why = prudenceActive(p) ? 'alors qu’il est en prudence' : fragile ? `alors qu’il est ${h.level} (${h.score})` : 'aujourd’hui';
      log(`${pcode(p)} ${p.name} : ${n} publications DotB ${why}`, 'warn');
      notify('Beaucoup de publications', `${pcode(p)} ${p.name} : ${n} annonces publiées par DotB ${why}.`);
    }
  }
  save();
}
const pubToday = (p) => (store.pubCounts || {})[`${p.dotbAccountId}|${new Date().toISOString().slice(0, 10)}`] || 0;

// ── Libération de la RAM (sans mettre en veille Vinted ni DotB) ──
async function purgeRam(id) {
  const p = findProfile(id);
  if (!p || !(await portAlive(portOf(p)))) return;
  const c = await CDP.forPort(portOf(p));
  try {
    await c.send('Memory.simulatePressureNotification', { level: 'moderate' }).catch(() => {});
    const { targetInfos } = await c.send('Target.getTargets');
    for (const t of targetInfos.filter((x) => x.type === 'page')) {
      const { sessionId } = await c.send('Target.attachToTarget', { targetId: t.targetId, flatten: true }).catch(() => ({}));
      if (!sessionId) continue;
      await c.send('HeapProfiler.collectGarbage', {}, sessionId, 8000).catch(() => {});
      await c.send('Target.detachFromTarget', { sessionId }).catch(() => {});
    }
  } finally { c.close(); }
}
async function purgeAll({ auto = false } = {}) {
  // Passage automatique : le nettoyage mémoire forcé fait monter le processeur, donc seulement si la RAM manque (< 25 % libre)
  const needRam = !auto || os.freemem() / os.totalmem() < 0.25;
  for (const id of [...openSet]) {
    if (busy.has(id)) continue;
    if (needRam) await purgeRam(id).catch(() => {});
    // 2.9.40 : fermeture des onglets inutiles (vides, nouvel onglet, doublons), jamais DotB / Vinted / SHEIN
    const p = findProfile(id);
    if (p && (await portAlive(portOf(p)).catch(() => false))) {
      const c = await CDP.forPort(portOf(p)).catch(() => null);
      if (c) { try { const n = await dotbauto.cleanTabs(c); if (n) log(`${pcode(p)} : ${n} onglet(s) inutile(s) fermé(s) (RAM)`); } finally { c.close(); } }
    }
  }
}

// ── Mise à jour automatique (GitHub Releases) ─────────
let updater = null;
let updateState = { status: 'idle' };
function setupUpdater() {
  if (!app.isPackaged) { updateState = { status: 'dev' }; return; }
  try { updater = require('electron-updater').autoUpdater; } catch { updateState = { status: 'unavailable' }; return; }
  updater.autoDownload = true;
  updater.autoInstallOnAppQuit = true;
  updater.logger = { info: () => {}, warn: (m) => log(`Mise à jour : ${m}`, 'warn'), error: () => {}, debug: () => {} };
  updater.on('checking-for-update', () => { updateState = { status: 'checking' }; broadcast(); });
  updater.on('update-not-available', () => { updateState = { status: 'latest', at: new Date().toISOString() }; broadcast(); });
  updater.on('update-available', (i) => { updateState = { status: 'downloading', version: i.version, percent: 0 }; log(`Nouvelle version ${i.version} : téléchargement…`); broadcast(); });
  updater.on('download-progress', (pr) => { updateState = { ...updateState, percent: Math.round(pr.percent) }; broadcast(); });
  updater.on('update-downloaded', (i) => {
    updateState = { status: 'ready', version: i.version };
    log(`GB Browser ${i.version} prêt : redémarre pour l’installer`, 'success');
    notify('Mise à jour prête', `GB Browser ${i.version} sera installé au redémarrage.`);
    broadcast();
  });
  updater.on('error', (e) => { updateState = { status: 'error', error: String(e && e.message || e).slice(0, 200) }; broadcast(); });
  const check = () => { if (store.settings.autoUpdate !== false) updater.checkForUpdates().catch(() => {}); };
  setTimeout(check, 20000);
  setInterval(check, 6 * 3600e3);
}

// ── Liaison avec le site Groupe Barbaray : envoie l'état des comptes (page « Comptes & GB Browser ») ──
let gbLinkState = { ok: null, at: null, error: null };
function gbAccountsPayload() {
  return store.profiles.filter((p) => !p.archived).map((p) => {
    const h = computeHealth(p);
    const ip = currentIp(p);
    const px = proxy.parseProxy(p.proxy);
    const lastR = [...(p.restrictions || [])].sort((a, b) => Date.parse(b.at) - Date.parse(a.at))[0];
    const bridge = p.dotbAccountId ? bridgeState.get(p.dotbAccountId) ?? bridgeState.get(String(p.dotbAccountId)) : undefined;
    return {
      id: p.id, name: `${pcode(p)} ${p.name}`.trim(), num: p.num,
      running: openSet.has(p.id), fermeRam: (store.fermesRam || []).includes(p.id) && !openSet.has(p.id), groupe: p.group || null, banni: !!p.banned,
      vinted: p.vinted ? (p.vinted.logged === true ? 'oui' : p.vinted.logged === false ? 'non' : '?') : '?',
      vintedLogin: (p.vinted && p.vinted.login) || null,
      dotb: bridge === undefined ? null : !!bridge, dotbAuto: !!p.dotbAuto,
      health: h.score, level: h.level, prudenceUntil: p.prudence ? p.prudence.until : null,
      proxy: px ? proxy.label(px) : null, ip: typeof ip === 'string' && /\d/.test(ip) ? ip : null,
      country: (p.ipHistory && p.ipHistory.length && p.ipHistory[p.ipHistory.length - 1].country) || null,
      views: p.vstats ? p.vstats.views : null, items: p.vstats ? p.vstats.items : null, favourites: p.vstats ? p.vstats.favs : null,
      publishedToday: p.dotbAccountId ? pubToday(p) : null,
      lastWarm: p.lastWarm || null, lastNightWarm: p.lastNightWarm || null,
      restrictions: (p.restrictions || []).length, lastRestriction: lastR ? lastR.at : null,
      notes: h.main || null,
      // Étiquette « perso » (tag du profil) → le site range le compte dans le mode perso. dotbAccountId = lien avec la boutique du site.
      perso: (p.tags || []).some((t) => String(t).trim().toLowerCase() === 'perso'),
      dotbAccountId: p.dotbAccountId ? String(p.dotbAccountId) : null,
    };
  });
}
async function gbPush(manual = false) {
  const key = store.settings.gbKey, base = (store.settings.gbUrl || '').replace(/\/+$/, '');
  if (!key || !base) return { ok: false, error: 'Clé ou adresse manquante' };
  lastPush = Date.now();
  try {
    const mem = os.totalmem(), free = os.freemem();
    const res = await fetch(`${base}/api/gb/accounts`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
      body: JSON.stringify({
        version: app.getVersion(),
        dotbExt: (() => { const e = store.extensions.find((x) => x.webstoreId === DOTB_EXT_ID); return { version: e ? e.version : null, latest: dotbUpd.latest, updatedAt: dotbUpd.updatedAt, from: dotbUpd.from, pending: dotbUpd.pending.length, lastCheck: dotbUpd.lastCheck, error: dotbUpd.error }; })(),
        machine: os.hostname().slice(0, 40),
        ram: { used: Math.round((mem - free) / 1048576), total: Math.round(mem / 1048576) },
        accounts: gbAccountsPayload(),
        etat: siteEtat(),
        // 2.9.91 : confirme au SaaS les recours que GB Browser a traités (dedup côté site)
        recoursTriggered: recoursTriggeredPayload(),
      }),
      signal: AbortSignal.timeout(15000),
    });
    const j = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(res.status === 401 ? 'Clé refusée par le site' : j.error || `Erreur ${res.status}`);
    gbLinkState = { ok: true, at: new Date().toISOString(), error: null };
    if (manual) log(`Groupe Barbaray : ${j.received} compte(s) envoyé(s) au site`, 'success');
    // 2.9.90/91 : le site renvoie la liste des comptes bannis à vie, les réhabilités,
    // et les recours à déclencher sur le VPS (bouton « Envoyer depuis VPS » dans le SaaS).
    // 2.9.94 : on trace explicitement ce qu'on reçoit (ou ce qui manque) pour qu'un déploiement
    // SaaS pas à jour soit visible dans le Journal GB Browser, pas silencieux.
    const hasBannedField = Object.prototype.hasOwnProperty.call(j, 'bannedIds');
    if (!hasBannedField && !Array.isArray(j.bannis) && manual) log(`Groupe Barbaray : réponse sans champ bannedIds — le site n'est pas à jour (redéploie)`, 'warn');
    if (Array.isArray(j.bannedIds) && j.bannedIds.length) log(`Groupe Barbaray : ${j.bannedIds.length} compte(s) banni(s) à vie signalé(s) par le site`, 'info');
    syncBannedFromSaas(j.bannedIds || [], j.unbannedIds || [], j.recoursToSend || []);
    if (j.ventes && typeof j.ventes === 'object' && !Array.isArray(j.ventes)) store.ventes = Object.fromEntries(Object.entries(j.ventes).slice(0, 400).filter(([, v]) => Array.isArray(v) && v.length === 2 && v.every((n) => Number.isFinite(n) && n >= 0)));
    if (Array.isArray(j.bannis)) applyBannis(j.bannis, Array.isArray(j.leves) ? j.leves : []);
  } catch (e) {
    const changed = gbLinkState.ok !== false;
    gbLinkState = { ok: false, at: new Date().toISOString(), error: e.message };
    if (manual || changed) log(`Groupe Barbaray : envoi impossible (${e.message})`, 'warn');
  }
  broadcast();
  return gbLinkState;
}

// ── 2.9.90 : synchronisation des bans à vie depuis le site ──
// Le site identifie les comptes bannis (permanent: true dans l'historique des blocages ou bouton « Compte banni »)
// et nous envoie leurs dotbAccountId. On marque les profils liés, on ferme ceux qui tournent encore,
// et on les sort de keepOpen pour qu'ils ne redémarrent pas au prochain lancement.
// ── 2.9.91 : + déclenchement de recours depuis le SaaS. Le SaaS pousse recoursToSend avec l'URL
// exacte de la conversation Vinted et le texte à coller. GB Browser ouvre direct la bonne conv.
// 2.10.1 (Raphaël : « tu les désactives directement ») : le site désigne chaque profil par SON identifiant (deux profils peuvent partager un compte DotB).
// Profil fermé, jamais rouvert, sans DotB. S'il est réactivé à la main, le même ban n'est pas réappliqué ; un nouveau, si.
function applyBannis(bannis, leves) {
  const faits = [];
  for (const b of bannis) {
    const p = b && findProfile(b.id);
    if (!p || p.banned || p.sourcing || (p.banIgnore && p.banIgnore >= String(b.le || ''))) continue;
    Object.assign(p, { banned: true, banDate: b.le || new Date().toISOString(), banSource: 'saas', banReason: b.raison ? String(b.raison).slice(0, 160) : null, recoursStatus: p.recoursStatus || 'pending' });
    store.keepOpen = (store.keepOpen || []).filter((x) => x !== p.id);
    store.nightClosed = (store.nightClosed || []).filter((x) => x !== p.id);
    openQueue.delete(p.id);
    if (openSet.has(p.id)) closeProfile(p.id, { quiet: true }).catch(() => {});
    if (launching.has(p.id)) setTimeout(() => { if (p.banned) closeProfile(p.id, { quiet: true }).catch(() => {}); }, 30000); // en plein lancement : fermé dès qu'il est là
    log(`${pcode(p)} ${p.name} : banni à vie d’après le site, profil désactivé`, 'warn');
    faits.push(`${pcode(p)} ${p.name}`);
  }
  let leve = 0;
  for (const id of leves) {
    const p = findProfile(id);
    if (!p || !p.banned || p.banSource !== 'saas') continue;
    Object.assign(p, { banned: false, archived: false, banDate: null, banReason: null, banSource: null, recoursStatus: null }); leve++;
    log(`${pcode(p)} ${p.name} : débloqué par Vinted d’après le site, profil réactivé`, 'success');
    notify('Compte réhabilité', `${pcode(p)} ${p.name} : tu peux le rouvrir`);
  }
  if (faits.length) notify('Compte banni à vie', `${faits.join(', ')} : ${faits.length > 1 ? 'profils désactivés' : 'profil désactivé'}`);
  if (faits.length || leve) { save(); broadcast(); }
}
function syncBannedFromSaas(bannedIds, unbannedIds, recoursToSend) {
  if (!Array.isArray(bannedIds) && !Array.isArray(unbannedIds) && !Array.isArray(recoursToSend)) return;
  const bannedSet = new Set((bannedIds || []).map(String));
  const unbannedSet = new Set((unbannedIds || []).map(String));
  const recoursMap = new Map((recoursToSend || []).map((r) => [String(r.dotbAccountId), r]));
  let changed = 0;
  for (const p of store.profiles) {
    const dotbId = p.dotbAccountId ? String(p.dotbAccountId) : null;
    // Ban : marquer, fermer, sortir de keepOpen
    if (dotbId && bannedSet.has(dotbId) && !p.banned) {
      p.banned = true;
      p.banDate = new Date().toISOString();
      p.banSource = 'saas';
      p.recoursStatus = p.recoursStatus || 'pending';
      changed++;
      log(`${pcode(p)} ${p.name} : marqué « banni à vie » par le site — recours à envoyer`, 'warn');
      notify('Compte banni à vie', `${pcode(p)} ${p.name} : recours à envoyer`);
      // Ferme si ouvert
      if (openSet.has(p.id) || launching.has(p.id)) {
        closeProfile(p.id, { quiet: true }).catch(() => {});
      }
      // Sort de keepOpen pour qu'il ne redémarre pas au prochain boot
      store.keepOpen = (store.keepOpen || []).filter((x) => x !== p.id);
    }
    // Réhabilitation (ex: recours accepté) : annule le ban, permet la relance
    if (dotbId && unbannedSet.has(dotbId) && p.banned && p.banSource === 'saas') {
      p.banned = false;
      p.recoursStatus = 'accepted';
      changed++;
      log(`${pcode(p)} ${p.name} : réhabilité par le site — profil réactivé`, 'success');
      notify('Compte réhabilité', `${pcode(p)} ${p.name} : recours accepté`);
    }
    // Déclenchement de recours depuis le SaaS : nouvelle demande (requestedAt > dernier handledAt)
    if (dotbId && recoursMap.has(dotbId)) {
      const r = recoursMap.get(dotbId);
      const requestedAt = r.requestedAt || new Date().toISOString();
      const alreadyHandled = p.recoursHandledAt && p.recoursHandledAt >= requestedAt;
      if (!alreadyHandled && p.banned) {
        p.currentRecoursText = r.text || null;
        p.currentRecoursUrl = r.inboxUrl || r.url || null;
        p.currentRecoursMotif = r.motif || null;
        p.recoursRequestedAt = requestedAt;
        p.recoursHandledAt = new Date().toISOString();
        changed++;
        const hasUrl = !!p.currentRecoursUrl;
        log(`${pcode(p)} ${p.name} : demande de recours reçue du site — ${hasUrl ? 'ouverture du profil' : 'recherche automatique de la conv de blocage'}`, 'info');
        notify('Recours à envoyer', `${pcode(p)} ${p.name} : GB Browser ${hasUrl ? 'ouvre la conversation Vinted' : 'cherche la conv de blocage dans l\'inbox'}`);
        // Lance le flow. Si pas d'URL, on ouvre /inbox, on cherche la conv de blocage, on y navigue, puis on pré-remplit.
        setTimeout(() => runRecoursFlow(p.id).catch((e) => log(`${pcode(p)} : erreur flow recours — ${e.message}`, 'error')), 500);
      }
    }
  }
  if (changed) { save(); broadcast(); }
}

// ── 2.9.91 : liste des recours que GB Browser a lancés, renvoyée au SaaS dans le prochain gbPush.
// Le SaaS les retire alors de recoursToSend pour éviter les doublons et affiche « Ouvert sur le VPS ».
function recoursTriggeredPayload() {
  const out = [];
  for (const p of store.profiles) {
    if (p.recoursHandledAt && p.dotbAccountId) {
      out.push({
        dotbAccountId: String(p.dotbAccountId),
        requestedAt: p.recoursRequestedAt || null,
        handledAt: p.recoursHandledAt,
        status: p.recoursStatus || 'opened',
      });
    }
  }
  return out;
}

// ── Liaison automatique profil ↔ compte DotB : même pseudo Vinted (ou nom du profil = pseudo) ──
let dotbAccountsCache = [];
function autoLinkDotb() {
  for (const { id, compte } of soins.mauvaisLiens(store.profiles, dotbAccountsCache)) {
    const p = findProfile(id); log(`${pcode(p)} ${p.name} : était relié au compte DotB « ${p.dotbAccountLabel || p.dotbAccountId} », corrigé en « ${compte.login} »`, 'warn');
    p.dotbAccountId = String(compte.id); p.dotbAccountLabel = compte.login; save();
  }
  const norm = (x) => String(x || '').trim().toLowerCase();
  let n = 0;
  for (const a of dotbAccountsCache) {
    if (!a || !a.login || store.profiles.some((p) => String(p.dotbAccountId) === String(a.id))) continue;
    const p = store.profiles.find((x) => !x.dotbAccountId && (norm(x.vinted && x.vinted.login) === norm(a.login) || norm(x.name) === norm(a.login)));
    if (!p) continue;
    p.dotbAccountId = String(a.id);
    p.dotbAccountLabel = a.login;
    n++;
    log(`${pcode(p)} ${p.name} : relié automatiquement au compte DotB « ${a.login} »`, 'success');
  }
  if (n) { save(); broadcast(); }
}

// ── Surveillance DotB (pont hors ligne, nouvelles commandes) ──
const bridgeState = new Map();
let lastOrderCheck = new Date().toISOString();
// 2.9.30 (26/11, Raphaël : « dès qu'un profil n'a plus DotB, paf tu réactives, dans les bons timings ») :
// un profil OUVERT dont DotB est hors ligne depuis ≥ 6 min (2 relevés) est réparé tout seul :
//   1) relance des automatisations DotB (bridge) ; 2) si toujours hors ligne 10 min après : fermeture + réouverture du profil.
// Jamais : profil occupé (hausse de prix, warm, démarrage…), en prudence, de nuit (mode nuit), plus d'une réparation à la fois,
// plus de 6 réparations / profil / jour, ni moins de 10 min entre deux essais.
let dotbGeneral = false; // presque tous hors ligne d'un coup : c'est DotB lui-même, relancer les profils n'aide pas
const dotbDownSince = new Map(); const dotbHeal = new Map(); let dotbHealBusy = false;
async function dotbAutoHeal(prof, on, label) {
  const id = prof.id;
  if (on) { dotbDownSince.delete(id); const h = dotbHeal.get(id); if (h && h.step) { log(`${pcode(prof)} : DotB de nouveau en ligne`, 'success'); repair.note(prof, 'DotB remis en ligne', true); dotbHeal.set(id, { ...h, step: 0 }); } return; }
  if (!prof.dotbAuto || !openSet.has(id) || launching.has(id) || (nightOn() && inNight())) { dotbDownSince.delete(id); return; } // 2.9.53 : surveillé aussi en prudence
  const now = Date.now();
  if (!dotbDownSince.has(id)) { dotbDownSince.set(id, now); return; }
  if (now - dotbDownSince.get(id) < (enVente() ? 3 : 6) * 60e3) return; // heures de vente : réparé plus vite
  if (dotbHealBusy || busy.has(id)) return;
  const d = today(); const h = dotbHeal.get(id) || { at: 0, step: 0, day: d, n: 0 };
  if (h.day !== d) { h.day = d; h.n = 0; h.step = 0; }
  if (now - h.at < 10 * 60e3 || now < (h.until || 0) || h.n >= 6 || dotbGeneral || store.settings.autoRepair === false) return;
  if (h.step === 2) { // relancé puis rouvert, et toujours rien : là, on prévient
    dotbHeal.set(id, { ...h, step: 0, at: now, until: now + 2 * 3600e3 });
    repair.note(prof, 'DotB toujours hors ligne après deux essais', false);
    notify('DotB hors ligne', `${pcode(prof)} ${prof.name} : relancé puis rouvert, sans succès. Regarde-le sur le Mur.`);
    return;
  }
  dotbHealBusy = true;
  try {
    h.at = now; h.n++;
    if (!h.step) {
      h.step = 1; dotbHeal.set(id, h);
      log(`${pcode(prof)} : DotB hors ligne depuis plus de 6 min → relance des automatisations (${label})`, 'warn');
      await runDotbAuto(id, { quiet: true }).catch(() => {});
    } else {
      h.step = 2; dotbHeal.set(id, h);
      log(`${pcode(prof)} : DotB toujours hors ligne → fermeture et réouverture du profil`, 'warn');
      await closeProfile(id, { quiet: true, keepInList: true }).catch(() => {});
      await sleep(5000);
      await openProfile(id, {}).catch(() => {});
    }
    dotbDownSince.set(id, Date.now());
  } finally { dotbHealBusy = false; }
}

// ── Automatisations DotB arrêtées ou en pause alors que le pont marche : relance, puis réouverture du profil, puis alerte ──
const autosSoin = new Map(); let autosBad = {}, autosGeneral = false;
const autosDe = (l) => l.map((k) => soins.AUTOS[k]).join(', ');
async function rouvrirProfil(id) { await closeProfile(id, { quiet: true, keepInList: true }).catch(() => {}); await sleep(5000); return openProfile(id, {}).catch(() => {}); }
async function soignerAutos(list) {
  const bad = {}, vus = [];
  for (const p of store.profiles) {
    if (!p.dotbAuto || p.banned || p.sourcing || !openSet.has(p.id) || launching.has(p.id) || noDotbSessions.has(p.id)) continue;
    if (!p.dotbStartedAt || Date.now() - Date.parse(p.dotbStartedAt) < 5 * 60e3) continue; // vient de démarrer
    const a = list.find((x) => String(x.id) === String(p.dotbAccountId)); if (!a || !a.bridge || !a.bridge.connected) continue;
    if (p.autosVoulu && p.autosVoulu.length) { const v = p.autosVoulu.filter((k) => (a.bridge.automations || []).every((x) => x.key !== k || x.state !== 'running')); if (v.length !== p.autosVoulu.length) { p.autosVoulu = v; save(); } } // remise en marche à la main : de nouveau surveillée
    vus.push(p); const m = soins.manquantes(a.bridge, { prudence: store.settings.likesPrudence === false && prudenceActive(p), voulu: p.autosVoulu || [] }); if (m.length) bad[p.id] = m;
  }
  autosBad = bad; broadcast();
  const n = Object.keys(bad).length;
  // DotB fait sa pause nocturne jusqu'à 7 h : avant 8 h, « en pause » est normal. Plus de la moitié d'un coup : ça vient de DotB.
  autosGeneral = n >= 4 && n * 2 > vus.length;
  if (parisNow().h < 8 || autosGeneral || store.settings.autoRepair === false) return;
  for (const p of soins.parVentes(vus, store.ventes)) {
    const s = autosSoin.get(p.id) || {}; autosSoin.set(p.id, s);
    if (bad[p.id] && (busy.has(p.id) || dotbHealBusy)) continue;
    const avant = s.etape, e = soins.suite(s, !!bad[p.id], Date.now(), enVente() ? { attente: 3 * 60e3 } : {});
    if (!bad[p.id]) { if (avant) { log(`${pcode(p)} : automatisations DotB de nouveau actives`, 'success'); regle('Automatisations relancées', `${pcode(p)} ${p.name} : tout tourne à nouveau.`); repair.note(p, 'Automatisations DotB relancées', true); } continue; }
    if (!e) continue;
    const quoi = autosDe(bad[p.id]);
    if (e === 'prevenir') { repair.note(p, `Toujours arrêté : ${quoi}`, false); notify('Automatisation arrêtée', `${pcode(p)} ${p.name} : ${quoi}. Relancé puis rouvert, sans succès. Regarde la page DotB de ce profil.`); continue; }
    dotbHealBusy = true;
    try {
      log(`${pcode(p)} : ${quoi} arrêté → ${e === 'relancer' ? 'je relance DotB' : 'je ferme et rouvre le profil'}`, 'warn');
      if (e === 'relancer') await runDotbAuto(p.id, { quiet: true }).catch(() => {}); else await rouvrirProfil(p.id);
    } finally { dotbHealBusy = false; }
  }
}

// ── Compte Vinted déconnecté (3 réponses 401, page déjà rechargée) : le profil est fermé et rouvert. Jamais de mot de passe tapé. ──
// 31/12 : c'était une fois par jour et par compte ; à la 2e déconnexion GB prévenait sans rien faire (catherinee0121). Règles dans soins.peutRouvrir.
const vintedSoin = new Map(); // id → { faits: [dates], echec, pub, compte }
let soinEnCours = false; // un seul profil à la fois : pas dix réouvertures d'un coup
const soinDe = (id) => { if (!vintedSoin.has(id)) vintedSoin.set(id, { faits: [] }); return vintedSoin.get(id); };
function soinPermis(p) {
  return store.settings.autoRepair !== false && openSet.has(p.id) && !headlessIds.has(p.id) && !p.banned && !noDotbSessions.has(p.id) && !launching.has(p.id) && !(nightOn() && inNight())
    && !(p.lastOpened && Date.now() - Date.parse(p.lastOpened) < 5 * 60e3) && soins.peutRouvrir(soinDe(p.id), Date.now());
}
async function soignerVinted(id) {
  const p = findProfile(id); if (!p || soinEnCours || busy.has(id) || !soinPermis(p)) return; // sinon : nouvel essai à la vérification suivante (3 min)
  soinEnCours = true;
  try {
    const s = soinDe(id), perdu = () => !!(p.vinted && p.vinted.logged === false);
    const publie = await withPage(p, async (c, pages) => pages.some((x) => EN_PUBLICATION.test(x.url))).catch(() => false);
    if (!publie) delete s.pub; else { s.pub = s.pub || Date.now(); if (Date.now() - s.pub < 20 * 60e3) return; } // annonce en cours : on attend, 20 min au plus
    if (busy.has(id) || !openSet.has(id) || !perdu()) return;
    delete s.pub; s.faits.push(Date.now());
    log(`${pcode(p)} : déconnecté de Vinted → je ferme et rouvre le profil`, 'warn');
    await rouvrirProfil(id);
    for (let i = 0; i < 5; i++) { // Vinted met parfois un moment à renouveler la session
      await sleep(40e3); if (!openSet.has(id)) return;
      await refreshVinted(id);
      if (p.vinted && p.vinted.logged === true) { delete s.echec; log(`${pcode(p)} : reconnecté à Vinted (profil rouvert)`, 'success'); repair.note(p, 'Reconnecté à Vinted (profil rouvert)', true); return; }
    }
    if (!perdu()) return; // pas de réponse claire : on ne conclut pas
    s.echec = Date.now();
    // la page de connexion est laissée prête ; l'utilisateur n'a plus qu'à se connecter
    if (!p.aReconnecter) aReconnecter(p);
    await ouvrirConnexion(p).catch(() => {});
  } finally { soinEnCours = false; }
}
const VINTED_CONNEXION = 'https://www.vinted.fr/member/signup/select_type';
async function rechargerVinted(p) {
  await withPage(p, async (c, pages) => {
    if (pages.some((x) => EN_PUBLICATION.test(x.url))) return;
    const t = pages.find((x) => /^https:\/\/www\.vinted\.[a-z.]+\//.test(x.url)); if (!t) return;
    const { sessionId } = await c.send('Target.attachToTarget', { targetId: t.targetId, flatten: true });
    await c.send('Page.reload', {}, sessionId, 15000);
  });
}
/** Affiche la page de connexion Vinted dans le profil. GB n'y tape rien. */
async function ouvrirConnexion(p) {
  await withPage(p, async (c, pages) => {
    const t = pages.find((x) => x.url.startsWith(VINTED_CONNEXION));
    const targetId = t ? t.targetId : (await c.send('Target.createTarget', { url: VINTED_CONNEXION })).targetId;
    await c.send('Target.activateTarget', { targetId });
  });
}
function aReconnecter(p) {
  p.aReconnecter = new Date().toISOString(); save(); broadcast();
  repair.note(p, 'Déconnecté de Vinted : à reconnecter', false);
  notify('À reconnecter à Vinted', `${pcode(p)} ${p.name} : fermé puis rouvert, sans succès. Ouvre ce profil dans GB Browser et connecte-toi, DotB repartira tout seul.`);
}
/** Vinted confirme la connexion : on l'annonce et DotB redémarre. */
function deRetour(p) {
  const long = Date.now() - Date.parse(p.aReconnecter) > 10 * 60e3; delete p.aReconnecter; save(); broadcast();
  log(`${pcode(p)} : reconnecté à Vinted`, 'success'); regle('Reconnecté à Vinted', `${pcode(p)} ${p.name} est de nouveau connecté.${long && p.dotbAuto ? ' Je relance DotB.' : ''}`);
  if (long && p.dotbAuto && openSet.has(p.id)) setTimeout(() => runDotbAuto(p.id, { quiet: true }).catch(() => {}), 5000);
}
/** Fin d'un problème déjà annoncé : met à jour le message Discord, sans notification Windows. Rien si on n'en avait pas parlé. */
function regle(titre, texte) { const i = soins.incident(titre, texte); if (i && (incidents || new Set(store.incidents || [])).has(i.cle)) alertOut(titre, texte); }
function direDeconnecte(p) { p.aReconnecter = new Date().toISOString(); save(); notify('À reconnecter à Vinted', `${pcode(p)} ${p.name}${p.vinted && p.vinted.login ? ' (' + p.vinted.login + ')' : ''} n’est plus connecté à Vinted.`); }

async function dotbWatch() {
  if (!store.settings.dotbToken) return;
  const acc = await dotbFetch('GET', '/accounts');
  if (!acc.error) {
    const list = (acc.data && (acc.data.data || acc.data)) || [];
    dotbAccountsCache = Array.isArray(list) ? list : [];
    autoLinkDotb();
    { const suivis = store.profiles.filter((x) => x.dotbAuto && openSet.has(x.id) && !launching.has(x.id) && x.dotbStartedAt && Date.now() - Date.parse(x.dotbStartedAt) > 6 * 60e3)
        .map((x) => dotbAccountsCache.find((a) => String(a.id) === String(x.dotbAccountId))).filter(Boolean), hors = suivis.filter((a) => !(a.bridge && a.bridge.connected)).length;
      const g = hors >= 3 && hors * 2 > suivis.length;
      if (g && !dotbGeneral && !(nightOn() && inNight())) notify('DotB hors ligne', `${hors} comptes sur ${suivis.length} en même temps : ça vient de DotB. GB attend que ça revienne, sans relancer les profils.`);
      dotbGeneral = g; }
    const rang = (a) => { const v = (store.ventes || {})[String(a.id)]; return v ? v[0] * 3 + v[1] : 0; };
    for (const a of (Array.isArray(list) ? [...list] : []).sort((x, y) => rang(y) - rang(x))) { // le meilleur vendeur est réparé en premier
      const on = !!(a.bridge && a.bridge.connected);
      const prev = bridgeState.get(a.id);
      bridgeState.set(a.id, on);
      const prof = store.profiles.find((p) => String(p.dotbAccountId) === String(a.id));
      if (prof) dotbAutoHeal(prof, on, a.login || a.id).catch(() => {});
      if (prev === true && !on && prof && !(nightOn() && inNight())) {
        log(`${pcode(prof)} : DotB hors ligne (${a.login || a.id})`, 'warn');
        const suivi = store.settings.autoRepair !== false && prof.dotbAuto && openSet.has(prof.id); // GB répare d'abord et ne prévient que s'il n'y arrive pas
        if (!suivi && !dotbGeneral) notify('DotB hors ligne', `${pcode(prof)} ${prof.name} (${a.login || ''}) : l’extension ne répond plus.`);
      }
    }
  }
  if (!acc.error && dotbAccountsCache.length) soignerAutos(dotbAccountsCache).catch((e) => log(`Automatisations : ${e.message}`, 'warn'));
  const since = lastOrderCheck;
  lastOrderCheck = new Date().toISOString();
  const ev = await dotbFetch('GET', `/events?type=order.created&since=${encodeURIComponent(since)}&limit=50`);
  if (!ev.error) {
    const n = ((ev.data && ev.data.data) || []).length;
    if (n) { notify('Nouvelle commande Vinted', `${n} nouvelle(s) commande(s) sur DotB`); log(`${n} nouvelle(s) commande(s) DotB`, 'success'); }
  }
}

// ── RAM utilisée par chaque profil (Windows) ──────────
let ramCache = { at: 0, data: {} }, ramPending = null;
async function measureRam() {
  const dirs = {}; for (const id of openSet) { const p = findProfile(id); if (p) dirs[id] = udir(p); }
  const m = await optimize.ramByProfile(dirs).catch(() => ({})), out = {};
  for (const [id, v] of Object.entries(m)) out[id] = v.ram;
  return out;
}
async function ramFraiche(max = 25000) {
  if (Date.now() - ramCache.at > max) { // une seule mesure à la fois (chaque mesure lance un PowerShell)
    ramPending = ramPending || measureRam().finally(() => { ramPending = null; });
    const data = await ramPending; ramCache = { at: Date.now(), data }; broadcast();
  }
  return ramCache.data;
}

// ── Un profil qui gonfle : on lui fait rendre sa RAM, sinon il est rouvert à un moment calme (un seul à la fois) ──
const gonfles = new Map(); let gonfleBusy = false, gonfleAt = 0;
async function soignerGonfle(now = Date.now()) {
  if (store.settings.autoOptim === false || gonfleBusy || now - gonfleAt < 30 * 60e3) return;
  const pct = () => 100 * (1 - os.freemem() / os.totalmem());
  const id = soins.gonfle(gonfles, ramCache.data, pct(), now, (x) => { const p = findProfile(x); return p && openSet.has(x) && !p.sourcing && !p.banned && !busy.has(x) && !launching.has(x) && !noDotbSessions.has(x) && !headlessIds.has(x); });
  if (!id || nightRunning || dotbHealBusy || openQueue.size || (lot && lot.on)) return;
  const p = findProfile(id), go = (b) => (b / 1073741824).toFixed(1).replace('.', ',') + ' Go', avant = ramCache.data[id];
  // une annonce est en train de partir : on attend le prochain passage
  if (await withPage(p, async (_, pages) => pages.some((x) => EN_PUBLICATION.test(x.url))).catch(() => true)) return;
  gonfleBusy = true; gonfleAt = now; gonfles.get(id).fait = now;
  try {
    await purgeRam(id).catch(() => {}); await sleep(8000);
    const m = (await ramFraiche(0))[id] || avant;
    if (m < avant * 0.7) { log(`${pcode(p)} : prenait ${go(avant)} de RAM, descendu à ${go(m)}`, 'success'); return; }
    if (busy.has(id) || !openSet.has(id)) return;
    if (enVente()) { gonfles.get(id).fait = 0; return; } // on vend : pas de fermeture, on verra après 23 h
    log(`${pcode(p)} : ${go(m)} de RAM, trop par rapport aux autres → je le rouvre`, 'warn');
    await rouvrirProfil(id);
    repair.note(p, `Rouvert : il prenait ${go(m)} de RAM`, true);
  } finally { gonfleBusy = false; }
}

// ── Profils oubliés : pas un compte de vente, ouverts depuis 2 h sans que rien ne bouge ──
const immobile = new Map(); // id → { urls, at, dit }
let oublies = [];
const compteDeVente = (p) => !p.banned && !!(p.dotbAccountId || (p.vinted && p.vinted.login));
async function chercherOublies(now = Date.now()) {
  for (const id of [...immobile.keys()]) if (!openSet.has(id)) immobile.delete(id);
  const l = [];
  for (const id of openSet) {
    const p = findProfile(id);
    if (!p || p.sourcing || compteDeVente(p) || busy.has(id) || launching.has(id) || headlessIds.has(id)) { immobile.delete(id); continue; }
    const u = await urlsDe(p).catch(() => null); if (u == null) continue;
    const v = immobile.get(id);
    if (!v || v.urls !== u) { immobile.set(id, { urls: u, at: now, dit: false }); continue; }
    if (now - v.at >= 2 * 3600e3 && !v.garder) l.push(p);
  }
  const neufs = l.filter((p) => !immobile.get(p.id).dit);
  oublies = l.map((p) => p.id);
  if (neufs.length) {
    const ram = await ramFraiche().catch(() => ({})), go = l.reduce((a, p) => a + (ram[p.id] || 0), 0) / 1073741824;
    neufs.forEach((p) => { immobile.get(p.id).dit = true; });
    notify('Profils oubliés', `${l.map((p) => `${pcode(p)} ${p.name}`).join(', ')} : ouvert${l.length > 1 ? 's' : ''} depuis plus de 2 h sans rien faire${go >= 0.1 ? ` (${go.toFixed(1).replace('.', ',')} Go de RAM)` : ''}. Tu peux les fermer avec /fermer ou depuis GB Browser.`);
  }
  broadcast();
}

// ── Mise à jour la nuit : comptes fermés, plus rien en cours, GB s'installe et revient tout seul ──
let majCherche = '', majEnCours = false;
async function majDeNuit() {
  if (majEnCours) return;
  if (!updater || store.settings.autoUpdate === false || store.settings.majNuit === false) return;
  const h = parisNow(), d = today();
  const heure = nightOn() ? h.h < 4 && (h.h > 0 || h.m >= 20) && store.nightStartedDay === d && store.recoursDay === d : h.h === 3;
  if (!heure || nightRunning || suiviBusy || busy.size || launching.size || openQueue.size || (lot && lot.on)) return;
  if (updateState.status !== 'ready') { if (majCherche !== d) { majCherche = d; updater.checkForUpdates().catch(() => {}); } return; }
  // La nuit, un compte encore ouvert (warm, ouverture à la main) fait attendre : GB arrêté, son proxy serait coupé.
  if (nightOn() && [...openSet].some((id) => !(findProfile(id) || {}).sourcing)) return;
  const v = updateState.version, m = store.majNuit && store.majNuit.v === v ? store.majNuit : { v, n: 0 };
  if (m.n >= 2) return; // deux essais ratés : on n'insiste pas, l'installation à la main reste possible
  majEnCours = true;
  store.majNuit = { v, n: m.n + 1, at: new Date().toISOString() }; save();
  log(`Mise à jour de nuit : installation de GB Browser ${v}`, 'info');
  // Ce qui reste ouvert (Sourcing, ou les comptes si le mode nuit est coupé) est fermé proprement et rouvre au retour de GB.
  for (const id of [...openSet]) await closeProfile(id, { quiet: true, keepInList: true }).catch(() => {});
  flushSave();
  forceQuit = true;
  updater.quitAndInstall(true, true); // silencieux, puis GB se relance
  setTimeout(() => { majEnCours = false; forceQuit = false; reopenAfterBoot().catch(() => {}); }, 5 * 60e3); // toujours là : l'installation n'a pas démarré
}
function bilanMajNuit() {
  const m = store.majNuit; if (!m || m.dit) return;
  if (m.v === app.getVersion()) { m.dit = true; save(); notify('Mise à jour installée', `GB Browser ${m.v} s’est installé pendant la nuit.`); }
  else if (m.n >= 2) { m.dit = true; save(); notify('Mise à jour installée', `GB Browser ${m.v} n’a pas pu s’installer la nuit : clique sur « Installer » dans GB Browser.`); }
}

// ── Connexion Vinted (cookies d'authentification) ─────
async function readVintedLogin(port) {
  const c = await CDP.forPort(port);
  try {
    const { cookies } = await c.send('Storage.getCookies');
    return cookies.some((k) => /(^|\.)vinted\./.test(k.domain) && /^(access_token_web|refresh_token_web)$/.test(k.name) && k.value);
  } finally { c.close(); }
}

// Vérification réelle : appel de l'API Vinted depuis un onglet vinted.fr du profil
async function vintedApiCheck(port) {
  const c = await CDP.forPort(port);
  try {
    const { targetInfos } = await c.send('Target.getTargets');
    const tab = targetInfos.find((t) => t.type === 'page' && /^https:\/\/www\.vinted\.[a-z.]+\//.test(t.url));
    if (!tab) return null;
    const { sessionId } = await c.send('Target.attachToTarget', { targetId: tab.targetId, flatten: true });
    const r = await c.send('Runtime.evaluate', {
      expression: `fetch('/api/v2/users/current', { credentials: 'include', headers: { accept: 'application/json' } })
        .then(async (r) => ({ s: r.status, j: r.ok ? await r.json().catch(() => null) : null })).catch(() => ({ s: 0 }))`,
      awaitPromise: true, returnByValue: true,
    }, sessionId, 15000);
    const v = r && r.result && r.result.value;
    const pp = store.profiles.find((x) => portOf(x) === port);
    if (pp) await vintedPageCheck(pp, c, sessionId, v && v.j && v.j.user).catch(() => {});
    await c.send('Target.detachFromTarget', { sessionId }).catch(() => {});
    if (!v) return null;
    if (v.s === 200 && v.j && v.j.user) return { logged: true, login: v.j.user.login || '', how: 'api' };
    if (v.s === 401) return { logged: false, how: 'api' };
    return null; // 403 (protection anti-robot), réseau… : on ne conclut pas
  } finally { c.close(); }
}

const vintedDoute = new Map(); // id → { n, at } : 401 pas encore confirmés
async function refreshVinted(id) {
  const p = findProfile(id);
  if (!p || p.sourcing) return null; // profil Sourcing : pas de compte Vinted, on ne va pas sur Vinted
  try {
    let res = await vintedApiCheck(portOf(p)).catch(() => null);
    if (!res) {
      const hasCookie = await readVintedLogin(portOf(p));
      // 2.9.16 (23/11) : sans réponse de l'API Vinted (pas d'onglet vinted.fr, page pas encore chargée après un
      // redémarrage…), l'absence de cookie ne suffit plus à dire « déconnecté » : faux « Vinted déconnecté » sur
      // jadounette18 après la mise à jour 2.9.15. Seul un 401 de l'API Vinted marque le compte déconnecté.
      res = { logged: null, how: hasCookie ? 'cookie' : 'cookie absent (à confirmer)' };
    }
    const prev = p.vinted || {};
    // 31/12 : environ une fois par heure, la session courte de Vinted expire et l'API répond 401 quelques minutes, le temps qu'elle se renouvelle.
    // On ne croit à une déconnexion qu'après 3 réponses de suite sur 9 minutes ; à la 2e, la page Vinted est rechargée.
    if (res.logged !== false) { if (res.logged) vintedDoute.delete(id); }
    else if (prev.logged !== false && (prev.login || p.dotbAccountId)) {
      const d = vintedDoute.get(id) || { n: 0, at: Date.now() }; d.n++; vintedDoute.set(id, d);
      if (d.n < 3 || Date.now() - d.at < 9 * 60e3) {
        if (d.n === 2 && openSet.has(id) && !busy.has(id)) rechargerVinted(p).catch(() => {});
        return prev.logged === undefined ? null : prev.logged;
      }
    }
    p.vinted = { logged: res.logged, login: res.login || (res.logged === null ? prev.login : '') || '', how: res.how, at: new Date().toISOString() };
    if (p.vinted.login && !p.dotbAccountId) setTimeout(() => autoLinkDotb(), 0);
    if (p.vinted.logged === true && p.aReconnecter) deRetour(p);
    if (prev.logged !== p.vinted.logged || prev.login !== p.vinted.login) {
      if (prev.logged === true && p.vinted.logged === false && !soinPermis(p)) direDeconnecte(p); // GB ne peut pas réparer maintenant : il prévient
      save(); broadcast();
    }
    if (prev.login) soinDe(id).compte = true;
    if (p.vinted.logged === false && (soinDe(id).compte || p.dotbAccountId)) soignerVinted(id).catch((e) => log(`${pcode(p)} : ${e.message}`, 'warn'));
    return p.vinted.logged;
  } catch { return null; }
}

// Vérifie un profil fermé en le lançant en arrière-plan (headless)
async function checkVintedHeadless(id) {
  const p = findProfile(id);
  if (!p || p.sourcing) return null;
  if (await portAlive(portOf(p))) return refreshVinted(id);
  busy.set(id, 'Vérification Vinted…');
  broadcast();
  try {
    const r = await openProfile(id, { headless: true, url: 'about:blank' });
    if (!r.ok) throw new Error(r.error);
    if (!(await waitAlive(portOf(p)))) throw new Error('le profil ne répond pas');
    await sleep(1500);
    const logged = await refreshVinted(id);
    const c = await CDP.forPort(portOf(p));
    await c.send('Browser.close').catch(() => {});
    c.close();
    await waitHeadlessExit(id);
    return logged;
  } catch (e) {
    log(`${pcode(p)} : vérification Vinted impossible — ${e.message}`, 'warn');
    await closeProfile(id, { quiet: true });
    return null;
  } finally {
    busy.delete(id);
    broadcast();
  }
}

// ── Pages de bienvenue des extensions (DotB…) : fermées à l'ouverture ──
const WELCOME_RE = /^https?:\/\/([a-z0-9-]+\.)?dotb\.io\/|^chrome-extension:\/\/[a-p]{32}\/.*(welcome|onboard|install|getting|intro|setup)/i;

async function guardWelcomeTabs(id, ms = 40000) {
  const p = findProfile(id);
  if (!p || store.settings.closeWelcome === false) return;
  if (!(await waitAlive(portOf(p), 20000))) return;
  let c;
  try {
    c = await CDP.forPort(portOf(p));
    const pages = new Map();
    const startedAt = Date.now();
    const check = async (info) => {
      if (info.type !== 'page') return;
      pages.set(info.targetId, info.url);
      const stray = Date.now() - startedAt < 15000 && /^(chrome:\/\/newtab|brave:\/\/newtab|chrome:\/\/new-tab-page|brave:\/\/welcome|chrome:\/\/welcome)/.test(info.url || '');
      if (!WELCOME_RE.test(info.url || '') && !stray) return;
      if (p.startUrl && info.url.startsWith(p.startUrl)) return;
      if ([...pages.keys()].length <= 1) return; // ne jamais fermer le dernier onglet (sinon Brave se ferme)
      if (managedTargets.has(info.targetId)) return;
      pages.delete(info.targetId);
      await c.send('Target.closeTarget', { targetId: info.targetId }).catch(() => {});
      if (!/^about:blank/.test(info.url)) log(`${pcode(p)} : page fermée à l’ouverture (${info.url.split('?')[0].slice(0, 60)})`);
    };
    c.on((m) => {
      if (m.method === 'Target.targetCreated' || m.method === 'Target.targetInfoChanged') check(m.params.targetInfo);
      if (m.method === 'Target.targetDestroyed') pages.delete(m.params.targetId);
    });
    await c.send('Target.setDiscoverTargets', { discover: true });
    await sleep(ms);
  } catch {} finally { if (c) c.close(); }
}

// ── Import de connexions (cookies JSON) ───────────────
function normalizeCookies(input) {
  let data = input;
  if (typeof data === 'string') data = JSON.parse(data.replace(/^﻿/, ''));
  if (!Array.isArray(data)) data = data.cookies || data.data || [];
  const sameSite = { no_restriction: 'None', none: 'None', lax: 'Lax', strict: 'Strict' };
  // Nettoyer un string : enlever \0, \r, \n qui font échouer CDP
  const clean = (s) => String(s ?? '').replace(/[\x00\r\n]/g, '');
  const cleanName = (s) => clean(s).replace(/[\s;=]/g, '');
  return data
    .filter((c) => c && c.name && c.domain)
    .filter((c) => !/^chrome-extension:/.test(c.domain))
    .filter((c) => !/^\s*$/.test(String(c.name)))
    .map((c) => {
      const name = cleanName(c.name);
      const value = clean(c.value);
      let domain = String(c.domain || '').trim();
      // Domaine localhost ou IP sans point ne peut pas avoir un leading dot
      if (domain && !domain.includes('.') && domain.startsWith('.')) domain = domain.slice(1);
      const out = {
        name,
        value,
        domain,
        path: c.path || '/',
        secure: !!c.secure,
        httpOnly: !!c.httpOnly,
      };
      if (c.hostOnly) {
        out.url = `${c.secure ? 'https' : 'http'}://${domain.replace(/^\./, '')}${out.path}`;
        delete out.domain;
      }
      if (c.partitionKey && c.partitionKey.topLevelSite) out.partitionKey = c.partitionKey;
      const ss = sameSite[String(c.sameSite || '').toLowerCase()];
      if (ss) out.sameSite = ss;
      // SameSite=None exige Secure=true
      if (ss === 'None') out.secure = true;
      const exp = c.expirationDate ?? c.expires ?? c.expiry;
      if (exp && exp > 0 && !c.session) {
        let e = Number(exp) > 1e12 ? Number(exp) / 1000 : Number(exp);
        // Clamp pour éviter overflow (CDP refuse > 2^53 ms) et dates trop lointaines
        const nowSec = Date.now() / 1000;
        const maxExp = nowSec + 10 * 365 * 24 * 3600; // +10 ans max
        if (e > maxExp) e = maxExp;
        if (e > nowSec + 60) out.expires = Math.floor(e); // seulement si futur
      }
      return out;
    })
    .filter((c) => c.name && (c.domain || c.url)); // dernier filet : nom + target
}

// Attend la fin réelle du navigateur headless (sinon la prochaine ouverture se greffe dessus et se ferme)
async function waitHeadlessExit(id) {
  const p = findProfile(id);
  const r = running.get(id);
  if (r && r.child && r.child.exitCode === null && r.child.signalCode === null) {
    await Promise.race([new Promise((res) => r.child.once('exit', res)), sleep(10000)]);
    if (r.child.exitCode === null && r.child.signalCode === null) { try { r.child.kill(); } catch {} }
  }
  for (let i = 0; i < 20 && (await portAlive(portOf(p))); i++) await sleep(300);
  if (r && r.relay) r.relay.stop();
  running.delete(id);
  launching.delete(id);
  openSet.delete(id);
  await sleep(500);
  browsers.removeLocks(udir(p));
  broadcast();
}

async function importCookies(id, text) {
  const p = findProfile(id);
  if (!p) return { ok: false, error: 'Profil introuvable' };
  let cookies;
  try { cookies = normalizeCookies(text); } catch { return { ok: false, error: 'JSON illisible' }; }
  cookies.forEach((k) => { if (k.partitionKey) delete k.partitionKey; });
  if (!cookies.length) return { ok: false, error: 'Aucun cookie trouvé dans ce fichier' };
  busy.set(id, 'Import des connexions…');
  broadcast();
  const wasOpen = await portAlive(portOf(p));
  let c;
  try {
    if (!wasOpen) {
      const r = await openProfile(id, { headless: true, url: 'about:blank' });
      if (!r.ok) throw new Error(r.error);
      if (!(await waitAlive(portOf(p)))) throw new Error('le profil ne répond pas');
    }
    c = await CDP.forPort(portOf(p));
    // Essaie en lot d'abord ; si ça fail, passe en 1-par-1 pour isoler les invalides
    let imported = 0, rejected = 0;
    try {
      await c.send('Storage.setCookies', { cookies });
      imported = cookies.length;
    } catch (e) {
      // Batch refusé : on envoie un par un et on skippe les invalides
      for (const ck of cookies) {
        try {
          await c.send('Storage.setCookies', { cookies: [ck] });
          imported++;
        } catch (_) { rejected++; }
      }
    }
    if (!wasOpen) {
      await c.send('Browser.close').catch(() => {});
      c.close(); c = null;
      await waitHeadlessExit(id);
    }
    const extra = rejected ? ` (${rejected} rejetés)` : '';
    log(`${pcode(p)} : ${imported} cookies importés${extra}`, 'success');
    return { ok: true, count: imported };
  } catch (e) {
    log(`${pcode(p)} : import des connexions échoué — ${e.message}`, 'error');
    if (!wasOpen) await closeProfile(id, { quiet: true });
    return { ok: false, error: e.message };
  } finally {
    if (c) c.close();
    busy.delete(id);
    broadcast();
  }
}

// ── Relecture des cookies d'un profil source par le navigateur lui-même ──
// (comme Scalency : les cookies sont déchiffrés par Brave, puis réinjectés dans le profil GB)
async function _readSourceCookiesOnce(userDataDir, profileDirectory, basicMode) {
  const b = browsers.detect(store.settings.browserPath);
  if (!b) throw new Error('Brave introuvable');
  const token = crypto.randomBytes(12).toString('hex');
  const extDir = path.join(app.getPath('temp'), `gb-cookie-reader-${token}`);
  fs.cpSync(assetPath('cookie-reader'), extDir, { recursive: true });
  let result = null, error = null, child = null;
  const server = http.createServer((req, res) => {
    if (!req.url.includes(`t=${token}`)) { res.writeHead(403); return res.end(); }
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      res.end('ok');
      if (req.url.startsWith('/cookies')) { try { result = JSON.parse(body); } catch (e) { error = e.message; } }
      else error = body || 'erreur inconnue';
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  fs.writeFileSync(path.join(extDir, 'config.js'), `const GB_PORT = ${server.address().port}; const GB_TOKEN = '${token}';`);
  try {
    child = spawn(b.path, [
      `--user-data-dir=${userDataDir}`,
      `--profile-directory=${profileDirectory}`,
      '--headless=new',
      '--no-first-run', '--no-default-browser-check',
      `--load-extension=${extDir}`,
      '--disable-features=DisableLoadExtensionCommandLineSwitch',
      ...(basicMode ? ['--password-store=basic'] : []),
      'about:blank',
    ], { stdio: 'ignore' });
    let exited = false;
    const started = Date.now();
    child.on('exit', () => { exited = true; });
    while (Date.now() - started < 30000 && !result && !error) {
      await sleep(300);
      if (exited && !result && !error) {
        await sleep(500);
        if (result || error) break;
        throw new Error(Date.now() - started < 6000
          ? 'Brave s’est fermé tout de suite — il est sûrement déjà ouvert : ferme-le complètement (y compris dans la barre des tâches)'
          : 'Brave s’est fermé sans répondre');
      }
    }
    if (error) throw new Error(error);
    if (!result) throw new Error('aucune réponse du profil source (30 s)');
    return result;
  } finally {
    try { if (child && child.exitCode === null) child.kill(); } catch {}
    server.close();
    setTimeout(() => { try { fs.rmSync(extDir, { recursive: true, force: true }); } catch {} }, 3000);
  }
}

// ── Lecteur direct Cookies SQLite + décryptage Keychain (Mac) ──
// Approche fiable qui ne dépend pas de Brave headless : on lit directement la DB Cookies
// et on déchiffre les encrypted_value avec la clé stockée dans le Keychain macOS.
function _getKeychainSecret() {
  return new Promise((resolve, reject) => {
    if (process.platform !== 'darwin') return reject(new Error('platform ≠ darwin'));
    const child = spawn('security', ['find-generic-password', '-s', 'Brave Safe Storage', '-w']);
    let out = '', err = '';
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { err += d; });
    child.on('close', (code) => {
      if (code === 0 && out.trim()) resolve(out.trim());
      else reject(new Error(`security: code=${code} ${err.trim()}`));
    });
    child.on('error', (e) => reject(e));
  });
}

function _deriveAesKey(secret) {
  // v10 Mac : saltysalt + 1003 iter + 16 bytes AES-128
  return crypto.pbkdf2Sync(secret, 'saltysalt', 1003, 16, 'sha1');
}

function _decryptCookieValue(encBuf, aesKey) {
  if (!Buffer.isBuffer(encBuf) || encBuf.length < 3) return null;
  const prefix = encBuf.slice(0, 3).toString('ascii');
  if (prefix !== 'v10' && prefix !== 'v11') return null;
  const ciphertext = encBuf.slice(3);
  const iv = Buffer.alloc(16, 0x20); // 16 espaces
  try {
    const decipher = crypto.createDecipheriv('aes-128-cbc', aesKey, iv);
    let plain = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    // Chromium 118+ peut préfixer la value avec SHA-256 du host (32 bytes) → on l'enlève si c'est le cas
    if (plain.length > 32) {
      const first32 = plain.slice(0, 32);
      const rest = plain.slice(32);
      // Si les 32 premiers bytes contiennent du binaire (non ASCII imprimable) et le reste est du texte propre, on skip
      let hasControl = false;
      for (let i = 0; i < first32.length; i++) {
        const b = first32[i];
        if (b < 0x20 || b >= 0x7F) { hasControl = true; break; }
      }
      let restIsText = true;
      for (let i = 0; i < Math.min(rest.length, 200); i++) {
        if (rest[i] === 0) { restIsText = false; break; }
      }
      if (hasControl && restIsText && rest.length > 0) {
        plain = rest;
      }
    }
    return plain.toString('utf8');
  } catch (e) {
    return null;
  }
}

async function _readCookiesDirect(userDataDir, profileDirectory) {
  if (process.platform !== 'darwin') throw new Error('readCookiesDirect : darwin uniquement');
  let cookiesPath = path.join(userDataDir, profileDirectory, 'Cookies');
  if (!fs.existsSync(cookiesPath)) {
    // Nouveaux Chromium : Network/Cookies
    cookiesPath = path.join(userDataDir, profileDirectory, 'Network', 'Cookies');
    if (!fs.existsSync(cookiesPath)) throw new Error(`Cookies introuvable pour ${profileDirectory}`);
  }
  const secret = await _getKeychainSecret();
  const aesKey = _deriveAesKey(secret);

  // Copie la DB pour éviter les locks (Brave ouvert peut tenir le fichier)
  const tempDb = path.join(app.getPath('temp'), `gb-cookies-${crypto.randomBytes(8).toString('hex')}.db`);
  fs.copyFileSync(cookiesPath, tempDb);
  try {
    const rows = await new Promise((resolve, reject) => {
      const q = "SELECT host_key||char(9)||name||char(9)||path||char(9)||quote(encrypted_value)||char(9)||value||char(9)||expires_utc||char(9)||is_secure||char(9)||is_httponly||char(9)||samesite FROM cookies;";
      const child = spawn('sqlite3', [tempDb, q]);
      let out = '', err = '';
      child.stdout.on('data', (d) => { out += d; });
      child.stderr.on('data', (d) => { err += d; });
      child.on('close', (code) => {
        if (code !== 0) return reject(new Error(`sqlite3: code=${code} ${err.trim()}`));
        resolve(out.split('\n').filter((l) => l.trim().length > 0));
      });
      child.on('error', (e) => reject(e));
    });

    const cookies = [];
    for (const line of rows) {
      const parts = line.split('\t');
      if (parts.length < 9) continue;
      const [host, name, p, encQuoted, value, expires, secure, httponly, samesite] = parts;
      let v = value;
      if (encQuoted && encQuoted.startsWith("X'") && encQuoted.endsWith("'") && encQuoted.length > 3) {
        const hex = encQuoted.slice(2, -1);
        if (hex.length > 0) {
          const encBuf = Buffer.from(hex, 'hex');
          const dec = _decryptCookieValue(encBuf, aesKey);
          if (dec !== null) v = dec;
        }
      }
      let expirationDate;
      if (expires && expires !== '0') {
        expirationDate = Number(expires) / 1e6 - 11644473600;
      }
      const ss = Number(samesite);
      const sameSite = ss === 1 ? 'lax' : ss === 2 ? 'strict' : 'no_restriction';
      cookies.push({
        domain: host,
        name,
        path: p,
        value: v,
        expirationDate,
        secure: secure === '1',
        httpOnly: httponly === '1',
        sameSite,
      });
    }
    return cookies;
  } finally {
    try { fs.unlinkSync(tempDb); } catch {}
  }
}

async function readSourceCookies(userDataDir, profileDirectory) {
  const seen = new Map();
  const diag = [];

  // 1) Lecture directe SQLite + decrypt Keychain (le plus fiable sur Mac, inclut les cookies de session)
  if (process.platform === 'darwin') {
    try {
      const r = await _readCookiesDirect(userDataDir, profileDirectory);
      if (Array.isArray(r)) {
        for (const c of r) {
          const key = `${c.domain}|${c.path}|${c.name}`;
          seen.set(key, c);
        }
        diag.push(`direct:${r.length}`);
      }
    } catch (e) {
      diag.push(`direct:erreur(${String(e.message || e).slice(0, 40)})`);
    }
  }

  // 2) Fallback : Brave headless 2 modes si le direct n'a rien donné
  if (seen.size === 0) {
    for (const basicMode of [false, true]) {
      try {
        const r = await _readSourceCookiesOnce(userDataDir, profileDirectory, basicMode);
        if (Array.isArray(r)) {
          for (const c of r) {
            const key = `${c.domain}|${c.path}|${c.name}`;
            if (!seen.has(key) || (c.value && c.value.length > (seen.get(key).value || '').length)) {
              seen.set(key, c);
            }
          }
          diag.push(`${basicMode ? 'basic' : 'keychain'}:${r.length}`);
        }
      } catch (e) {
        diag.push(`${basicMode ? 'basic' : 'keychain'}:erreur`);
      }
    }
  }

  const merged = Array.from(seen.values());
  log(`Handoff debug : readSourceCookies modes [${diag.join(', ')}] → ${merged.length} cookies uniques`, 'info');
  return merged;
}

// Relit les cookies de la source et les injecte dans le profil GB importé
async function transferCookies(p, userDataDir, profileDirectory) {
  try {
    busy.set(p.id, 'Relecture des cookies…');
    broadcast();
    const cookies = await readSourceCookies(userDataDir, profileDirectory);
    const vinted = cookies.filter((c) => /(^|\.)vinted\./.test(c.domain)).length;
    log(`${pcode(p)} : ${cookies.length} cookies relus par Brave (${vinted} Vinted)`);
    busy.delete(p.id);
    await sleep(1500);
    if (cookies.length) {
      const r = await importCookies(p.id, cookies);
      if (!r.ok) log(`${pcode(p)} : réinjection des cookies échouée — ${r.error}`, 'warn');
    }
  } catch (e) {
    log(`${pcode(p)} : relecture des cookies impossible — ${e.message}`, 'warn');
  } finally {
    busy.delete(p.id);
    broadcast();
  }
}

// ── Import des profils Brave existants ────────────────
const SKIP_DIRS = new Set(['Cache', 'Code Cache', 'GPUCache', 'Service Worker', 'DawnCache', 'DawnGraphiteCache', 'DawnWebGPUCache', 'GrShaderCache', 'ShaderCache', 'Media Cache', 'Application Cache', 'blob_storage']);

async function importBraveProfiles(dirs) {
  const { dir: braveDir, profiles } = browsers.listBraveProfiles();
  let localState = {};
  try { localState = JSON.parse(fs.readFileSync(path.join(braveDir, 'Local State'), 'utf8')); } catch {}
  const results = [];
  for (let i = 0; i < dirs.length; i++) {
    const src = profiles.find((x) => x.dir === dirs[i]);
    if (!src) continue;
    send('gb:import-progress', { index: i, total: dirs.length, name: src.name });
    store.counter += 1;
    const p = newProfileObj(store.counter, { name: src.name, notes: `Importé de Brave (${src.dir})` });
    try {
      fs.mkdirSync(p.dir, { recursive: true });
      await fs.promises.cp(path.join(braveDir, src.dir), path.join(p.dir, 'Default'), {
        recursive: true, force: true, filter: (s) => !SKIP_DIRS.has(path.basename(s)),
      });
      const ls = JSON.parse(JSON.stringify(localState));
      ls.profile = ls.profile || {};
      const info = (ls.profile.info_cache || {})[src.dir] || { name: src.name };
      ls.profile.info_cache = { Default: info };
      ls.profile.last_used = 'Default';
      ls.profile.last_active_profiles = ['Default'];
      ls.profile.profiles_order = ['Default'];
      fs.writeFileSync(path.join(p.dir, 'Local State'), JSON.stringify(ls));
      p.importSource = { dir: braveDir, profile: src.dir };
      store.profiles.push(p);
      save();
      results.push({ id: p.id, name: src.name, ok: true, src: { dir: braveDir, profile: src.dir } });
      log(`${pcode(p)} importé depuis Brave : ${src.name}`, 'success');
    } catch (e) {
      try { fs.rmSync(p.dir, { recursive: true, force: true }); } catch {}
      const msg = /EBUSY|EPERM|locked/i.test(e.message) ? 'fichiers verrouillés — ferme Brave puis réessaie' : e.message;
      results.push({ name: src.name, ok: false, error: msg });
      log(`Import Brave échoué (${src.name}) : ${msg}`, 'error');
    }
    broadcast();
  }
  send('gb:import-progress', { done: true });
  verifyImported(results);
  return results;
}

// ── Proxies ───────────────────────────────────────────
async function testProfileProxy(id) {
  const p = findProfile(id);
  if (!p) return null;
  const parsed = proxy.parseProxy(p.proxy);
  if (!parsed) { p.proxyTest = null; save(); broadcast(); return null; }
  busy.set(id, 'Test du proxy…');
  broadcast();
  const res = await proxy.testProxy(parsed, store.settings.proxyTimeout);
  busy.delete(id);
  p.proxyTest = { ...res, at: new Date().toISOString() };
  recordIp(p, res);
  checkConflicts();
  save(); broadcast();
  log(res.ok ? `${pcode(p)} proxy OK : ${res.ip} (${res.country}, ${res.ms} ms)` : `${pcode(p)} proxy hors ligne : ${res.error}`, res.ok ? 'success' : 'warn');
  return p.proxyTest;
}

// ── Extensions ────────────────────────────────────────
function downloadBuffer(url) {
  return new Promise((resolve, reject) => {
    const req = net.request({ url, redirect: 'follow' });
    const chunks = [];
    req.on('response', (res) => {
      if (res.statusCode >= 400) { reject(new Error(`téléchargement refusé (${res.statusCode})`)); return; }
      res.on('data', (c) => chunks.push(Buffer.from(c)));
      res.on('end', () => resolve(Buffer.concat(chunks)));
      res.on('error', reject);
    });
    req.on('error', reject);
    req.end();
  });
}

async function installExtension(buf, { source, webstoreId: wsId, existing } = {}) {
  const id = existing ? existing.id : crypto.randomBytes(5).toString('hex');
  const dest = path.join(EXT_DIR, id);
  const { manifest, extId } = await exts.installFromBuffer(buf, dest);
  if (!manifest) throw new Error('manifest.json illisible');
  const rec = existing || { id, enabled: true, source, webstoreId: wsId || null };
  rec.name = exts.resolveName(dest, manifest);
  rec.version = manifest.version || '?';
  rec.path = dest;
  rec.extId = extId || rec.extId || null;
  rec.updatedAt = new Date().toISOString();
  if (!existing) store.extensions.push(rec);
  save(); broadcast();
  return rec;
}

async function addWebstore(input) {
  const wsId = exts.webstoreId(input);
  if (!wsId) return { ok: false, error: 'Lien Chrome Web Store invalide (il doit contenir l’identifiant de 32 lettres).' };
  if (store.extensions.find((e) => e.webstoreId === wsId)) return { ok: false, error: 'Cette extension est déjà ajoutée.' };
  try {
    const buf = await downloadBuffer(exts.crxUrl(wsId));
    const rec = await installExtension(buf, { source: 'webstore', webstoreId: wsId });
    log(`Extension ajoutée depuis le Web Store : ${rec.name} ${rec.version}`, 'success');
    return { ok: true, ext: rec };
  } catch (e) {
    log(`Extension ${wsId} : ${e.message}`, 'error');
    return { ok: false, error: e.message };
  }
}

async function updateWebstoreExtensions(force = false) {
  for (const e of store.extensions.filter((x) => x.webstoreId)) {
    const age = Date.now() - new Date(e.updatedAt || 0).getTime();
    if (!force && age < 12 * 3600 * 1000) continue;
    try {
      const before = e.version;
      const buf = await downloadBuffer(exts.crxUrl(e.webstoreId));
      await installExtension(buf, { existing: e });
      if (e.version !== before) log(`Extension mise à jour : ${e.name} ${before} → ${e.version}`, 'success');
    } catch (err) {
      log(`Mise à jour de ${e.name} impossible : ${err.message}`, 'warn');
    }
  }
}

// ── Extension DotB : installée d'office dans tous les profils ──
const DOTB_EXT_ID = 'ancgmmmephcjikpmffmfinnlpamekedn';
let dotbInstalling = false;

async function ensureDotb(force = false) {
  if (dotbInstalling) return { ok: false, error: 'Installation déjà en cours' };
  const existing = store.extensions.find((e) => e.webstoreId === DOTB_EXT_ID);
  if (existing && !force && fs.existsSync(existing.path)) return { ok: true };
  if (!existing && store.settings.dotbRemoved && !force) return { ok: true };
  dotbInstalling = true;
  broadcast();
  try {
    const buf = await downloadBuffer(exts.crxUrl(DOTB_EXT_ID));
    // l'ancienne version n'est remplacée qu'une fois la nouvelle décompressée (voir installFromBuffer)
    const rec = await installExtension(buf, existing ? { existing } : { source: 'webstore', webstoreId: DOTB_EXT_ID });
    rec.core = 'dotb';
    rec.enabled = existing ? existing.enabled : true;
    store.settings.dotbRemoved = false;
    save();
    log(`DotB ${existing ? 'réinstallée' : 'installée'} (v${rec.version}) — chargée dans chaque profil`, 'success');
    return { ok: true, version: rec.version };
  } catch (e) {
    log(`DotB : téléchargement impossible — ${e.message}`, 'error');
    return { ok: false, error: e.message };
  } finally {
    dotbInstalling = false;
    broadcast();
  }
}

// ── 2.9.52 (Raphaël : « des comptes restreints car la mise à jour DotB a pris trop de temps ») ──
// Toutes les 30 min : dernière version de l'extension DotB sur le Chrome Web Store ; si elle est plus récente que celle
// installée, on l'installe (même ID → la session DotB des profils est gardée) puis on relance les profils Vinted ouverts
// UN PAR UN (75 s d'écart) pour qu'ils la chargent. Les profils occupés (warm, publication…) sont relancés au passage suivant.
let dotbUpd = { busy: false, pending: [], lastCheck: null, latest: null, updatedAt: null, from: null, to: null, error: null };
const verCmp = (a, b) => { const x = String(a || '0').split('.').map(Number), y = String(b || '0').split('.').map(Number); for (let i = 0; i < Math.max(x.length, y.length); i++) { const d = (x[i] || 0) - (y[i] || 0); if (d) return d > 0 ? 1 : -1; } return 0; };
async function dotbLatestVersion() {
  const url = `https://clients2.google.com/service/update2/crx?response=updatecheck&acceptformat=crx2,crx3&prodversion=131.0.0.0&x=id%3D${DOTB_EXT_ID}%26v%3D0.0.0%26uc`;
  const xml = (await downloadBuffer(url)).toString('utf8');
  const m = /<updatecheck[^>]*\bversion="([\d.]+)"/.exec(xml);
  return m ? m[1] : null;
}
async function dotbAutoUpdate() {
  if (store.settings.dotbAutoUpdate === false || dotbUpd.busy || enVente()) return; // elle relance les profils : jamais pendant les heures de vente
  dotbUpd.busy = true;
  try {
    const existing = store.extensions.find((e) => e.webstoreId === DOTB_EXT_ID);
    if (!existing) return;
    const latest = await dotbLatestVersion();
    dotbUpd.lastCheck = new Date().toISOString(); dotbUpd.latest = latest; dotbUpd.error = null;
    if (latest && verCmp(latest, existing.version) > 0) {
      const from = existing.version;
      log(`DotB : nouvelle version ${latest} (installée : ${from}) — mise à jour automatique`, 'info');
      const r = await ensureDotb(true);
      if (r && r.ok) {
        dotbUpd.updatedAt = new Date().toISOString(); dotbUpd.from = from; dotbUpd.to = r.version || latest;
        dotbUpd.pending = store.profiles.filter((p) => !p.sourcing && openSet.has(p.id)).map((p) => p.id);
        log(`DotB ${from} → ${dotbUpd.to} installée : ${dotbUpd.pending.length} profil(s) ouvert(s) vont être relancés un par un`, 'success');
        gbPush().catch(() => {});
      }
    }
    // Relance progressive des profils ouverts (ceux qui ne sont pas occupés)
    const todo = [...dotbUpd.pending];
    for (const id of todo) {
      const p = findProfile(id);
      if (!p || !openSet.has(id)) { dotbUpd.pending = dotbUpd.pending.filter((x) => x !== id); continue; }
      if (busy.has(id) || launching.has(id)) continue; // repris au passage suivant
      log(`${pcode(p)} : relance pour charger DotB ${dotbUpd.to}`, 'info');
      await closeProfile(id, { quiet: true, keepInList: true }).catch(() => {});
      await sleep(5000);
      await openProfile(id).catch(() => {});
      dotbUpd.pending = dotbUpd.pending.filter((x) => x !== id);
      broadcast();
      await sleep(75000);
    }
    if (dotbUpd.to && !dotbUpd.pending.length && dotbUpd.updatedAt && !dotbUpd.doneLogged) { dotbUpd.doneLogged = true; log(`DotB ${dotbUpd.to} : tous les profils ouverts ont été relancés`, 'success'); }
  } catch (e) {
    dotbUpd.error = e.message;
    log(`DotB : vérification de mise à jour impossible — ${e.message}`, 'warn');
  } finally { dotbUpd.busy = false; }
}

// ── Import depuis Scalency (dossiers de profils Brave, ex. C:\\Profiles\\P002) ──
function listScalencyProfiles(dir) {
  dir = dir || store.settings.scalencyDir;
  if (!dir || !fs.existsSync(dir)) return { dir, profiles: [] };
  const out = [];
  for (const name of fs.readdirSync(dir)) {
    const full = path.join(dir, name);
    try { if (!fs.statSync(full).isDirectory()) continue; } catch { continue; }
    if (!fs.existsSync(path.join(full, 'Local State')) && !fs.existsSync(path.join(full, 'Default'))) continue;
    let pname = '';
    try {
      const prefs = JSON.parse(fs.readFileSync(path.join(full, 'Default', 'Preferences'), 'utf8'));
      pname = (prefs.profile && prefs.profile.name) || '';
      if (/^(personne|person|utilisateur|user)\s*\d*$|^(your|votre)\s|^(brave|chrome|chromium)\b/i.test(pname)) pname = '';
    } catch {}
    out.push({ dir: name, path: full, name: pname || name });
  }
  out.sort((a, b) => a.dir.localeCompare(b.dir, 'fr', { numeric: true }));
  return { dir, profiles: out };
}

async function importScalencyProfiles(items) {
  const results = [];
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    send('gb:import-progress', { index: i, total: items.length, name: it.name });
    store.counter += 1;
    const p = newProfileObj(store.counter, { name: it.name, notes: `Importé de Scalency (${it.dir})` });
    try {
      await fs.promises.cp(it.path, p.dir, { recursive: true, force: true, filter: (s) => !SKIP_DIRS.has(path.basename(s)) && !/^Singleton|^lockfile$/.test(path.basename(s)) });
      p.importSource = { dir: it.path, profile: 'Default' };
      store.profiles.push(p);
      save();
      log(`${pcode(p)} importé depuis Scalency : ${it.name}`, 'success');
      results.push({ id: p.id, name: it.name, ok: true, src: { dir: it.path, profile: 'Default' } });
    } catch (e) {
      try { fs.rmSync(p.dir, { recursive: true, force: true }); } catch {}
      const msg = /EBUSY|EPERM|locked/i.test(e.message) ? 'fichiers verrouillés — ferme Scalency et ses profils puis réessaie' : e.message;
      results.push({ name: it.name, ok: false, error: msg });
      log(`Import Scalency échoué (${it.name}) : ${msg}`, 'error');
    }
    broadcast();
  }
  send('gb:import-progress', { done: true });
  verifyImported(results);
  return results;
}

// Après un import : vérifie que Vinted est bien connecté dans chaque profil importé
async function verifyImported(results) {
  for (const r of results.filter((x) => x.ok && x.id)) {
    const p = findProfile(r.id);
    if (!p) continue;
    if (r.src) await transferCookies(p, r.src.dir, r.src.profile);
    const logged = await checkVintedHeadless(r.id);
    if (logged === true) log(`${pcode(p)} ${p.name} : Vinted connecté ✓`, 'success');
    else if (logged === null && p.vinted && p.vinted.how === 'cookie') log(`${pcode(p)} ${p.name} : session Vinted copiée — elle sera confirmée à la première ouverture du profil`, 'info');
    else if (logged === false) log(`${pcode(p)} ${p.name} : Vinted NON connecté après import — cookies illisibles ou absents. Connecte-toi une fois dans le profil, ou utilise « Importer des connexions ».`, 'warn');
  }
}

// ── Activité DotB (calculée depuis les conversations) ──
const dotbActivityRunning = new Set();

async function dotbActivity(accountId) {
  if (dotbActivityRunning.has(accountId)) return { ok: false, error: 'Analyse déjà en cours' };
  dotbActivityRunning.add(accountId);
  const prog = (t) => send('gb:dotb-progress', { accountId, text: t });
  try {
    prog('Liste des conversations…');
    const list = await dotbFetch('GET', `/accounts/${encodeURIComponent(accountId)}/live-conversations`);
    if (list.error) {
      const reason = list.status === 503 ? 'Extension DotB hors ligne pour ce compte (ouvre le profil)'
        : list.status === 429 ? 'Limite DotB atteinte, réessaie dans 1 minute'
        : (list.data && list.data.error && (list.data.error.message || list.data.error)) || list.message || `Erreur ${list.status}`;
      return { ok: false, error: String(reason) };
    }
    const threads = (list.data && (list.data.data || list.data)) || [];
    const now = Date.now(), D1 = 864e5, D7 = 7 * 864e5;
    const recent = threads.filter((t) => t.updated_at && now - Date.parse(t.updated_at) < D7).slice(0, 15);
    const stats = {
      at: new Date().toISOString(), listed: threads.length, scanned: 0,
      unread: threads.filter((t) => t.unread).length,
      byType: {}, sent24: {}, sent7: {}, offers24: 0, offers7: 0, offersAccepted7: 0, received24: 0, lastAuto: null,
    };
    threads.forEach((t) => { const k = t.type || 'autre'; stats.byType[k] = (stats.byType[k] || 0) + 1; });
    for (let i = 0; i < recent.length; i++) {
      prog(`Analyse des conversations ${i + 1}/${recent.length}…`);
      await sleep(2200); // 30 requêtes / minute / compte
      const r = await dotbFetch('GET', `/accounts/${encodeURIComponent(accountId)}/live-conversations/${encodeURIComponent(recent[i].id)}`);
      if (r.error) { if (r.status === 429) await sleep(30000); continue; }
      const th = (r.data && (r.data.data || r.data)) || {};
      stats.scanned++;
      for (const m of th.messages || []) {
        const t = Date.parse(m.created_at || '');
        if (!t) continue;
        const age = now - t;
        const body = String(m.body || m.text || m.message || '');
        const fromVinted = m.system || /vinted/i.test(String((th.opposite_user && th.opposite_user.login) || th.title || ''));
        if (fromVinted && age < 7 * D1 && /(restreint|restriction|limit[ée]|suspendu|bloqu[ée])/i.test(body)) {
          const prof = store.profiles.find((p) => String(p.dotbAccountId) === String(accountId));
          if (prof) addRestriction(prof, { motif: /automatis|logiciel|robot|\bbot\b|script/i.test(body) ? 'automatisation' : 'autre', at: m.created_at, source: 'dotb', text: body });
        }
        if (m.mine && !m.system && !m.deleted) {
          const src = m.automated_source || (m.offer ? 'offre' : 'manuel');
          if (age < D7) stats.sent7[src] = (stats.sent7[src] || 0) + 1;
          if (age < D1) stats.sent24[src] = (stats.sent24[src] || 0) + 1;
          if (m.automated_source && (!stats.lastAuto || t > Date.parse(stats.lastAuto))) stats.lastAuto = m.created_at;
        } else if (!m.mine && !m.system && age < D1) stats.received24++;
        if (m.offer && m.offer.kind === 'offer_message' && m.mine) {
          if (age < D7) stats.offers7++;
          if (age < D1) stats.offers24++;
          if (age < D7 && m.offer.status === 20) stats.offersAccepted7++;
        }
      }
    }
    store.dotbActivity = store.dotbActivity || {};
    store.dotbActivity[accountId] = stats;
    save();
    broadcast();
    return { ok: true, stats };
  } finally {
    dotbActivityRunning.delete(accountId);
    send('gb:dotb-progress', { accountId, text: '' });
  }
}

async function dotbOverview() {
  const out = { at: new Date().toISOString() };
  const counts = await dotbFetch('GET', '/notifications/counts');
  if (!counts.error) out.counts = counts.data;
  const since = new Date(Date.now() - 7 * 864e5).toISOString();
  const types = 'publish.succeeded,publish.failed,order.created,order.claim_opened';
  const evs = await dotbFetch('GET', `/events?type=${encodeURIComponent(types)}&since=${encodeURIComponent(since)}&limit=100`);
  if (!evs.error) {
    const list = (evs.data && evs.data.data) || [];
    out.events = {};
    for (const e of list) {
      const acc = (e.data && (e.data.vinted_account_id || e.data.account_id || (e.data.account && e.data.account.id))) || '_';
      out.events[acc] = out.events[acc] || {};
      out.events[acc][e.type] = (out.events[acc][e.type] || 0) + 1;
      out.events._all = out.events._all || {};
      if (acc !== '_') out.events._all[e.type] = (out.events._all[e.type] || 0) + 1;
    }
    out.eventsMore = !!(evs.data && evs.data.has_more);
  } else out.eventsError = evs.status === 403 ? 'scope' : String(evs.status || evs.message);
  store.dotbOverview = out;
  save();
  broadcast();
  return out;
}

// ── API DotB ──────────────────────────────────────────
// 2.9.94 — DotB : quand on tape 429 (« Trop de requêtes, limite 60/min »), on gelait rien
// et on continuait à bombarder l'API, ce qui saturait aussi l'event loop GB Browser et faisait ramer l'UI.
// Maintenant on garde un petit cooldown : à partir de la minute de 429, tous les appels DotB
// retournent 429 instantanément pendant 60 s (pas de requête réseau). Le temps que le quota se refasse.
let dotbCooldownUntil = 0;
function dotbFetch(method, endpoint, body = null) {
  return new Promise((resolve) => {
    const token = store.settings.dotbToken;
    if (!token) return resolve({ error: true, message: 'NO_TOKEN' });
    if (Date.now() < dotbCooldownUntil) {
      return resolve({ error: true, status: 429, data: null, message: `DotB en cooldown (${Math.round((dotbCooldownUntil - Date.now()) / 1000)} s restantes)` });
    }
    const req = net.request({ url: DOTB_API + endpoint, method });
    req.setHeader('Authorization', `Bearer ${token}`);
    req.setHeader('Accept', 'application/json');
    if (body) req.setHeader('Content-Type', 'application/json');
    let data = '';
    req.on('response', (res) => {
      res.on('data', (c) => { data += c.toString(); });
      res.on('end', () => {
        let parsed = data;
        try { parsed = JSON.parse(data); } catch {}
        // Rate limit : on gèle les appels DotB pendant 60 s
        if (res.statusCode === 429) dotbCooldownUntil = Date.now() + 60_000;
        resolve({ error: res.statusCode >= 400, status: res.statusCode, data: parsed });
      });
    });
    req.on('error', (e) => resolve({ error: true, message: e.message }));
    if (body) req.write(JSON.stringify(body));
    req.end();
  });
}

// ── Fenêtre ───────────────────────────────────────────
let forceQuit = false;
let quitting = false; // vraie fermeture demandée (menu Quitter, Cmd+Q, arrêt du PC) : la croix, elle, cache la fenêtre
app.on('before-quit', () => { quitting = true; });
function showMain() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show(); mainWindow.focus();
}
function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1400,
    height: 840,
    minWidth: 1150,
    minHeight: 660,
    title: 'GB Browser',
    icon: assetPath('icon.png'),
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#070708' : '#f5f6f8',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, '../renderer/preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  mainWindow.setMenuBarVisibility(false);
  for (const ev of ['restore', 'show', 'focus']) mainWindow.on(ev, () => { if (bcMissed) { bcMissed = false; broadcast(); } });
  mainWindow.on('session-end', () => { quitting = true; try { flushSave(); } catch {} }); // arrêt de Windows
  mainWindow.loadFile(path.join(__dirname, '../renderer/index.html'));
  mainWindow.webContents.on('render-process-gone', (_, d) => log(`Interface plantée : ${d.reason}`, 'error'));
  mainWindow.webContents.on('preload-error', (_, p, e) => log(`Erreur preload : ${e.message}`, 'error'));
  mainWindow.webContents.on('console-message', (e) => { // Electron 35+ : tout est dans l'évènement
    if (e.level === 'error') log(`Interface : ${e.message} (${path.basename(e.sourceId || '')}:${e.lineNumber})`, 'error');
  });
  if (process.env.GB_SCREENSHOT) {
    mainWindow.webContents.once('did-finish-load', () => setTimeout(async () => {
      const img = await mainWindow.webContents.capturePage();
      fs.writeFileSync(process.env.GB_SCREENSHOT, img.toPNG());
      forceQuit = true;
      app.quit();
    }, 2500));
  }
  mainWindow.webContents.setWindowOpenHandler(({ url }) => { shell.openExternal(url); return { action: 'deny' }; });

  mainWindow.on('close', (e) => {
    if (forceQuit) return;
    if (!quitting && tray && store.settings.closeToTray !== false) {
      e.preventDefault(); mainWindow.hide();
      if (!store.settings.trayTold) { store.settings.trayTold = true; save(); notify('GB Browser tourne en fond', 'Retrouve-le près de l’horloge. Pour l’arrêter : clic droit sur l’icône, puis Quitter.'); }
      return;
    }
    const relayed = [...running].filter(([id, r]) => r.relay && openSet.has(id));
    if (!relayed.length) return;
    e.preventDefault();
    showMain();
    const choice = dialog.showMessageBoxSync(mainWindow, {
      type: 'warning',
      buttons: ['Annuler', 'Fermer GB et ces profils'],
      defaultId: 0, cancelId: 0, title: 'GB Browser',
      message: `${relayed.length} profil(s) ouvert(s) utilisent un proxy avec identifiant.`,
      detail: 'Ce proxy passe par GB Browser : si tu fermes GB, ces profils perdent leur connexion. Ils seront fermés proprement.',
    });
    quitting = choice === 1; // « Annuler » : la croix recommence à cacher la fenêtre
    if (choice === 1) {
      forceQuit = true;
      Promise.all(relayed.map(([id]) => closeProfile(id))).finally(() => mainWindow.close());
    }
  });
}

// ── IPC ───────────────────────────────────────────────
function handle(ch, fn) {
  ipcMain.handle(ch, async (_, ...args) => {
    try { return await fn(...args); } catch (e) {
      log(`Erreur ${ch} : ${e.message}`, 'error');
      return { ok: false, error: e.message };
    }
  });
}

const PROFILE_FIELDS = ['name', 'notes', 'tags', 'group', 'status', 'proxy', 'dotbAccountId', 'dotbAccountLabel', 'startUrl', 'keepAlive', 'dotbAuto', 'autoWarm', 'sourcing'];

// Ouverture en série, partagée par l'interface, l'icône près de l'horloge et Discord.
// Fermer un profil qui attend son tour l'enlève aussi de la file.
const openQueue = new Set();
const ramPleine = () => os.freemem() / os.totalmem() < 0.08;
/** RAM presque pleine : on libère et on attend un peu. Vrai s'il y a de nouveau de la place. */
async function faireDeLaPlace() {
  await purgeAll().catch(() => {});
  for (let i = 0; i < 6 && ramPleine(); i++) await sleep(5000);
  return !ramPleine();
}
// ── Les ventes décident : meilleurs vendeurs ouverts en premier, comptes sans vente fermés en dernier recours ──
const enVente = () => store.settings.heuresVente !== false && soins.heureVente(parisNow().h);
const trierVentes = (ids) => (store.settings.ventesDabord === false ? ids : soins.parVentes(ids.map(findProfile).filter(Boolean), store.ventes).map((p) => p.id));
let ramHaute = 0, placeAt = 0, ramBasse = 0;
async function gererPlace(now = Date.now()) {
  if (store.settings.ventesDabord === false || (nightOn() && inNight())) return;
  const h = parisNow().h, pct = 100 * (1 - os.freemem() / os.totalmem()), l = (store.fermesRam || []).filter((id) => findProfile(id) && !openSet.has(id));
  if ((store.fermesRam || []).length !== l.length) { store.fermesRam = l; save(); }
  ramHaute = pct >= (store.settings.heuresVente === false ? 92 : soins.seuilRam(h)) ? ramHaute + 1 : 0;
  ramBasse = pct < 65 ? ramBasse + 1 : 0;
  if (openQueue.size || launching.size || nightRunning || dotbHealBusy || gonfleBusy || now - placeAt < 10 * 60e3) return;
  if (ramHaute >= 5) { // 5 minutes de suite
    const p = soins.aSacrifier([...openSet].map(findProfile).filter((x) => x && !x.sourcing && !x.banned && visible.has(x.id) && !busy.has(x.id)), store.ventes, now, ramCache.data);
    if (!p || await withPage(p, async (_, pages) => pages.some((x) => EN_PUBLICATION.test(x.url))).catch(() => true)) return;
    placeAt = now; ramHaute = 0; store.fermesRam = p.dotbAuto ? [...l, p.id] : l; save(); // sans DotB (compte neuf après son warm), pas besoin de le rouvrir
    await closeProfile(p.id, { quiet: true, keepInList: true }).catch(() => {});
    log(`${pcode(p)} ${p.name} : fermé pour faire de la place (RAM ${Math.round(pct)} %, aucune vente en 30 jours)`, 'warn');
    notify('Fermé pour la RAM', `${pcode(p)} ${p.name} : la RAM était à ${Math.round(pct)} % et ce compte n’a rien vendu en 30 jours. ${p.dotbAuto ? 'Il rouvrira quand il y aura de la place.' : 'Tu peux le rouvrir quand tu veux.'}`);
    gbPushSoon();
  } else if (ramBasse >= 15 && l.length) { // de la place depuis 15 minutes : un seul revient à la fois
    placeAt = now; ramBasse = 0; const id = trierVentes(l)[0]; store.fermesRam = l.filter((x) => x !== id); save();
    const p = findProfile(id); if (p && !p.banned && !p.archived) { log(`${pcode(p)} : il y a de nouveau de la place, je le rouvre`, 'info'); await openProfile(id).catch(() => {}); }
  }
}
async function openMany(ids, opts = {}) {
  ids = trierVentes(ids);
  const todo = ids.filter((id) => !openQueue.has(id)), errors = [];
  todo.forEach((id) => openQueue.add(id));
  broadcast();
  let first = true, ouverts = 0;
  try {
    for (const id of todo) {
      if (!openQueue.has(id)) continue;
      // 2.9.45 (Raphaël : « un petit délai au lancement des profils pour pas cramer le VPS ») : 20 s entre deux profils
      if (!first) { busyNote('Prochain profil dans 20 s…'); await sleep(20000); if (!openQueue.has(id)) continue; }
      // RAM presque pleine : un profil de plus ferait ramer TOUS les autres. On libère, on attend un peu, puis on s'arrête là.
      if (todo.length > 3 && ramPleine()) {
        if (!(await faireDeLaPlace())) {
          const reste = todo.filter((x) => openQueue.has(x)).length;
          const msg = `RAM presque pleine : ${ouverts} profil(s) lancé(s), ${reste} pas ouvert(s). Ferme-en quelques-uns ou passe à plus de RAM.`;
          log(msg, 'warn'); notify('VPS saturé', msg); errors.push(msg);
          break;
        }
      }
      first = false;
      openQueue.delete(id);
      const r = await openProfile(id, opts);
      if (r.ok) ouverts++; else errors.push(r.error);
    }
  } finally { todo.forEach((id) => openQueue.delete(id)); broadcast(); }
  return { ok: errors.length === 0, errors };
}
async function closeMany(ids) {
  ids.forEach((id) => openQueue.delete(id));
  await Promise.all(ids.map((id) => closeProfile(id)));
  return true;
}
const groupList = () => [...new Set(store.profiles.map((p) => p.group).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'fr', { numeric: true }));
const inGroup = (g) => store.profiles.filter((p) => p.group === g);
const canOpen = (p) => !openSet.has(p.id) && !launching.has(p.id) && !openQueue.has(p.id) && !p.banned;
const canClose = (p) => openSet.has(p.id) || launching.has(p.id) || openQueue.has(p.id);

// ── Icône près de l'horloge ──
let tray = null;
function setupTray() {
  try {
    const img = nativeImage.createFromPath(assetPath(process.platform === 'win32' ? 'icon.ico' : 'icon.png'));
    tray = new Tray(process.platform === 'win32' ? img : img.resize({ width: 18, height: 18 }));
  } catch (e) { tray = null; log(`Icône près de l’horloge indisponible — ${e.message}`, 'warn'); return; }
  tray.setToolTip('GB Browser');
  const menu = () => tray.popUpContextMenu(trayMenu());
  tray.on('right-click', menu);
  tray.on('click', process.platform === 'darwin' ? menu : showMain);
}
function trayMenu() {
  const open = store.profiles.filter(canClose);
  const groups = groupList().map((g) => { const l = inGroup(g); return { label: `${g} (${l.filter((p) => openSet.has(p.id)).length}/${l.length})`, submenu: [
    { label: 'Ouvrir', enabled: l.some(canOpen), click: () => openMany(l.filter(canOpen).map((p) => p.id)) },
    { label: 'Fermer', enabled: l.some(canClose), click: () => closeMany(l.filter(canClose).map((p) => p.id)) }] }; });
  return Menu.buildFromTemplate([
    { label: 'Afficher GB Browser', click: showMain },
    { label: `${openSet.size} profil(s) ouvert(s)`, enabled: false },
    { type: 'separator' }, ...groups, ...(groups.length ? [{ type: 'separator' }] : []),
    { label: 'Fermer tous les profils', enabled: open.length > 0, click: () => {
      const n = dialog.showMessageBoxSync({ type: 'question', buttons: ['Annuler', 'Tout fermer'], defaultId: 0, cancelId: 0, title: 'GB Browser', message: `Fermer les ${open.length} profil(s) ouverts ?` });
      if (n === 1) closeMany(open.map((p) => p.id)); } },
    { label: 'Quitter', click: () => { quitting = true; if (mainWindow && !mainWindow.isDestroyed()) mainWindow.close(); else app.quit(); } },
  ]);
}

// ── Historique 24 h et bot Discord ──
const history = new History(path.join(DATA_DIR, 'history.json'));
process.on('exit', () => history.save());
let lastLoad = { cpu: 0, ram: 0 };

// ── Lien avec le bot GB (site GB SHOP) : le site affiche l'état du VPS et dépose les ordres, GB Browser les relève ──
const SITE_ALERTS = ['crash', 'proxy', 'machine', 'recours']; // le reste (ventes, comptes déconnectés, DotB) : le site prévient déjà lui-même
const siteBase = () => (store.settings.gbUrl || '').replace(/\/+$/, '');
/** Envoie une alerte par le bot GB. false = pas parti (site pas à jour, injoignable…). */
async function siteAlert(type, titre, texte, inc) {
  try {
    const r = await fetch(`${siteBase()}/api/gb/alert`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${store.settings.gbKey}` },
      body: JSON.stringify({ type, titre, texte: String(texte || ''), machine: os.hostname().slice(0, 40), ...(inc ? { cle: inc.cle, ok: inc.ok } : {}) }), signal: AbortSignal.timeout(15000) });
    return r.ok || r.status === 429;
  } catch { return false; }
}
const alertSeen = new Map();
let incidents = null; // problèmes annoncés et pas encore réglés (gardés après un redémarrage)
function alertOut(title, body) {
  const cat = catOf(title);
  if (SITE_ALERTS.includes(cat)) history.event(cat, title, body); // même si l'alerte est coupée : sert au bilan du matin
  const on = { ...DEFAULT_CATS, ...(store.settings.discordCats || {}) }[cat];
  if (!on) return;
  if (!store.settings.gbKey || !siteBase() || !SITE_ALERTS.includes(cat)) { discord.alert(title, body); return; }
  incidents = incidents || new Set(store.incidents || []);
  const inc = soins.incident(title, body);
  if (inc) { if (inc.ok) { if (!incidents.has(inc.cle)) return; incidents.delete(inc.cle); for (const x of alertSeen.keys()) if (soins.incident(...x.split('|'))?.cle === inc.cle) alertSeen.delete(x); } else incidents.add(inc.cle); store.incidents = [...incidents].slice(-80); save(); }
  const k = `${title}|${body}`, now = Date.now();
  for (const [x, t] of alertSeen) if (now - t > 600e3) alertSeen.delete(x);
  if (alertSeen.has(k)) return;
  alertSeen.set(k, now);
  siteAlert(cat, title, body, inc).then((ok) => { if (!ok) discord.alert(title, body); });
}
/** État du VPS pour le site : processeur, groupes, courbes 24 h. */
function siteEtat() {
  return { cpu: lastLoad.cpu, coeurs: os.cpus().length, ouverts: openSet.size, total: store.profiles.filter((p) => !p.archived).length, attente: openQueue.size,
    groupes: groupList().map((nom) => { const l = inGroup(nom); return { nom, ouverts: l.filter((p) => openSet.has(p.id)).length, total: l.length }; }),
    histo: history.series().map((h) => [Math.round(h.t / 60e3), h.cpu, h.ram, h.open]),
    evts: history.events().map((e) => [Math.round(e[0] / 60e3), e[1], e[2], e[3]]) };
}
// Un profil vient de s'ouvrir ou de se fermer : le site est prévenu vite, mais au plus toutes les 20 s
let pushSoon = null, lastPush = 0;
function gbPushSoon() {
  if (pushSoon || !store.settings.gbKey) return;
  pushSoon = setTimeout(() => { pushSoon = null; gbPush().catch(() => {}); }, Math.max(2000, lastPush + 20000 - Date.now()));
}
// ── Contrôle à distance (site et /capture dans Discord) ──
// Des gestes précis seulement : voir l'écran, recharger Vinted, relancer DotB ou le profil, libérer la RAM.
const VINTED_PAGE = /^https:\/\/([a-z0-9-]+\.)?vinted\.[a-z.]+\//i, EN_PUBLICATION = /vinted\.[a-z.]+\/(items\/new|items\/\d+\/edit|upload)/i;
let gesteAt = 0; // un geste récent : les ordres sont relevés toutes les 3 s au lieu de 15
async function withPage(p, fn) {
  const c = await CDP.forPort(portOf(p));
  try {
    const { targetInfos } = await c.send('Target.getTargets');
    const pages = targetInfos.filter((x) => x.type === 'page' && !/^(devtools|chrome|brave|about):/.test(x.url || ''));
    return await fn(c, pages);
  } finally { c.close(); }
}
/** Sourcing : l'extension laisse des pages ouvertes, chacune garde sa RAM. On ferme les finies, 3 onglets au plus restent. */
const ongletsVus = new Map();
let menageBusy = false;
// ── Onglets en trop des comptes de vente ──
const ongletsComptes = new Map(), ongletsDits = new Set(); let menageComptesBusy = false;
const EN_MARCHE = "[...document.querySelectorAll('button')].filter((b) => /^(arrêter|stop|pause)/i.test((b.innerText || '').trim())).length";
async function menageComptes() {
  if (menageComptesBusy || store.settings.ongletsAuto === false) return;
  menageComptesBusy = true;
  try {
    for (const id of [...ongletsComptes.keys()]) if (!openSet.has(id)) ongletsComptes.delete(id);
    for (const id of [...openSet]) {
      const p = findProfile(id);
      if (!p || !p.dotbAuto || p.sourcing || p.banned || p.aReconnecter || busy.has(id) || launching.has(id) || noDotbSessions.has(id) || headlessIds.has(id) || !visible.has(id)) continue;
      if (!p.dotbStartedAt || Date.now() - Date.parse(p.dotbStartedAt) < 4 * 60e3) continue; // DotB ouvre encore ses pages
      const vus = ongletsComptes.get(id) || new Map(); ongletsComptes.set(id, vus);
      await withPage(p, async (c, pages) => {
        if (pages.length <= 2) return;
        const l = [];
        for (const t of pages) {
          const { sessionId } = await c.send('Target.attachToTarget', { targetId: t.targetId, flatten: true }, undefined, 3000);
          const v = await c.send('Runtime.evaluate', { expression: `({ v: document.visibilityState, n: ${menage.DOTB.test(t.url) ? EN_MARCHE : 0} })`, returnByValue: true }, sessionId, 2500).catch(() => null);
          await c.send('Target.detachFromTarget', { sessionId }, undefined, 2000).catch(() => {});
          const x = v && v.result && v.result.value;
          l.push({ id: t.targetId, url: t.url, visible: !x || x.v === 'visible', actifs: x ? x.n : 1 }); // pas de réponse : dans le doute, on garde
        }
        if (l.length > 6 && !ongletsDits.has(id)) { ongletsDits.add(id); log(`${pcode(p)} : ${l.length} onglets ouverts (${l.map((x) => x.url.replace(/^https?:\/\/(www\.)?/, '').replace(/^chrome-extension:\/\/[a-p]+/, 'extension').split('#')[0].slice(0, 40)).join(', ')})`, 'info'); }
        if (busy.has(id)) return;
        let n = 0; for (const x of menage.surplus(l, vus, Date.now())) await c.send('Target.closeTarget', { targetId: x }, undefined, 3000).then(() => n++).catch(() => {});
        if (n) { log(`${pcode(p)} : ${n} onglet${n > 1 ? 's' : ''} inutile${n > 1 ? 's' : ''} fermé${n > 1 ? 's' : ''}`, 'info'); await bringDotbFront(c).catch(() => {}); }
      }).catch(() => {});
    }
  } finally { menageComptesBusy = false; }
}
async function menageSourcing() {
  const p = sourcingProfile();
  if (!p || !openSet.has(p.id) || busy.has(p.id) || launching.has(p.id) || menageBusy) return 0;
  menageBusy = true;
  try {
    return await withPage(p, async (c, pages) => {
      const l = pages.map((x) => ({ id: x.targetId, url: x.url })), debordement = l.length > 10;
      let n = 0;
      for (const id of menage.aFermer(l, ongletsVus, Date.now())) {
        if (!debordement) { // l'onglet que tu regardes n'est pas fermé
          const { sessionId } = await c.send('Target.attachToTarget', { targetId: id, flatten: true }, undefined, 3000);
          const v = await c.send('Runtime.evaluate', { expression: 'document.visibilityState', returnByValue: true }, sessionId, 2000).catch(() => null);
          await c.send('Target.detachFromTarget', { sessionId }, undefined, 2000).catch(() => {});
          if (v && v.result && v.result.value === 'visible') continue;
        }
        await c.send('Target.closeTarget', { targetId: id }, undefined, 3000).then(() => n++).catch(() => {});
      }
      if (n) log(`${pcode(p)} : ${n} page${n > 1 ? 's' : ''} SHEIN terminée${n > 1 ? 's' : ''} fermée${n > 1 ? 's' : ''}`, 'info');
      return n;
    });
  } finally { menageBusy = false; }
}
/** Profil sans compte Vinted, warm fini : il ne sert plus à rien ouvert. Fermé, sauf si tu t'en sers entre-temps. */
const apresWarm = new Map(); // id → { at, delai, urls }
const urlsDe = (p) => withPage(p, async (_, pages) => pages.map((x) => x.url).sort().join('\n'));
async function prevoirFermeture(p, delai) {
  if (p.sourcing || p.dotbAccountId || (p.vinted && p.vinted.login) || !openSet.has(p.id)) return;
  await sleep(4000);
  apresWarm.set(p.id, { at: Date.now(), delai, urls: await urlsDe(p).catch(() => '') });
}
async function fermerApresWarm() {
  for (const [id, w] of [...apresWarm]) {
    const p = findProfile(id);
    if (!p || !openSet.has(id) || busy.has(id)) { apresWarm.delete(id); continue; }
    if (Date.now() - w.at < w.delai) continue;
    apresWarm.delete(id);
    const u = await urlsDe(p).catch(() => null);
    if (u == null || u !== w.urls) continue; // les pages ont changé : tu es dessus
    await closeProfile(id, { quiet: true });
    log(`${pcode(p)} ${p.name} : warm fini, profil fermé pour libérer la RAM`, 'success');
  }
}
async function reveiller(c, targetId, sessionId) {
  const visible = async () => { const v = await c.send('Runtime.evaluate', { expression: 'document.visibilityState', returnByValue: true }, sessionId, 2000).catch(() => null); return !v || !v.result || v.result.value !== 'hidden'; };
  const attendre = async (ms) => { for (const fin = Date.now() + ms; Date.now() < fin; await sleep(60)) if (await visible()) return true; return false; };
  if (await visible()) return;
  await c.send('Page.bringToFront', {}, sessionId, 2000).catch(() => {});
  if (await attendre(600)) return;
  // Windows refuse parfois qu'une fenêtre passe devant : la réduire puis la remettre la réveille à coup sûr
  const w = await c.send('Browser.getWindowForTarget', { targetId }, undefined, 2000).catch(() => null);
  if (!w || w.windowId == null) return;
  for (const windowState of ['minimized', 'normal']) { await c.send('Browser.setWindowBounds', { windowId: w.windowId, bounds: { windowState } }, undefined, 2000).catch(() => {}); await sleep(150); }
  await attendre(1000);
}
function screenOf(p) {
  return withPage(p, async (c, pages) => {
    const t = pages.find((x) => VINTED_PAGE.test(x.url)) || pages[0];
    if (!t) return null;
    const { sessionId } = await c.send('Target.attachToTarget', { targetId: t.targetId, flatten: true });
    const shot = () => c.send('Page.captureScreenshot', { format: 'jpeg', quality: 60 }, sessionId, 8000).catch(() => null);
    // Fenêtre cachée : Chrome ne la dessine plus et la photo n'arrive jamais. On la réveille AVANT, au lieu d'attendre 8 s pour rien.
    await reveiller(c, t.targetId, sessionId);
    let r = await shot();
    if (!r) { await c.send('Page.bringToFront', {}, sessionId).catch(() => {}); await sleep(600); r = await shot(); }
    await c.send('Target.detachFromTarget', { sessionId }).catch(() => {});
    return r && r.data ? { img: r.data, url: (t.url || '').split(/[?#]/)[0].slice(0, 200) } : null;
  });
}
async function doGeste(p, geste) {
  if (geste === 'relancer') {
    if (p.banned) throw new Error('profil banni : pas relancé');
    if (busy.has(p.id)) throw new Error(`occupé (${busy.get(p.id)})`);
    if (openSet.has(p.id)) { await closeProfile(p.id, { quiet: true, keepInList: true }); await sleep(4000); }
    const r = await openProfile(p.id, p.sourcing ? { url: 'https://fr.shein.com/' } : {});
    if (!r.ok) throw new Error(r.error);
    await waitAlive(portOf(p), 20000); await sleep(6000);
    return 'profil relancé';
  }
  if (!(await portAlive(portOf(p)))) throw new Error('profil fermé');
  if (geste === 'capture') return 'capture faite';
  if (busy.has(p.id)) throw new Error(`occupé (${busy.get(p.id)})`);
  if (geste === 'ram') { await purgeRam(p.id); return 'RAM libérée'; }
  if (geste === 'dotb') { const r = await runDotbAuto(p.id); if (!r || r.ok === false) throw new Error((r && r.error) || 'DotB n’a pas démarré'); return 'DotB relancé'; }
  if (geste === 'vinted') return withPage(p, async (c, pages) => {
    if (p.sourcing) throw new Error('profil Sourcing : pas de Vinted');
    if (pages.some((x) => EN_PUBLICATION.test(x.url))) throw new Error('une annonce est en cours de publication, réessaie après');
    const t = pages.find((x) => VINTED_PAGE.test(x.url));
    if (!t) { await c.send('Target.createTarget', { url: 'https://www.vinted.fr/' }); await sleep(6000); return 'Vinted ouvert'; }
    const { sessionId } = await c.send('Target.attachToTarget', { targetId: t.targetId, flatten: true });
    await c.send('Page.reload', {}, sessionId); await sleep(5000);
    await c.send('Target.detachFromTarget', { sessionId }).catch(() => {});
    return 'Vinted rechargé';
  });
  throw new Error('geste inconnu');
}
/** Une page Vinted en panne ? 'ok', 'skip' (rien à dire) ou le motif. */
async function probeVinted(p) {
  if (busy.has(p.id) || launching.has(p.id) || openQueue.has(p.id)) return 'skip';
  return withPage(p, async (c, pages) => {
    if (pages.some((x) => EN_PUBLICATION.test(x.url))) return 'skip';
    const t = pages.find((x) => VINTED_PAGE.test(x.url));
    if (!t) return 'skip';
    const { sessionId } = await c.send('Target.attachToTarget', { targetId: t.targetId, flatten: true }, undefined, 8000);
    const r = await c.send('Runtime.evaluate', { expression: 'location.protocol', returnByValue: true }, sessionId, 10000).catch(() => null);
    if (!r || !r.result) return 'page Vinted figée';
    return r.result.value === 'chrome-error:' ? 'page Vinted en erreur' : 'ok';
  });
}
async function softRepair(p, why) {
  if (/erreur/.test(why)) return doGeste(p, 'vinted');
  // page figée : elle n'obéit plus, on la remplace par une neuve
  await withPage(p, async (c, pages) => {
    const t = pages.find((x) => VINTED_PAGE.test(x.url));
    await c.send('Target.createTarget', { url: 'https://www.vinted.fr/' });
    if (t) await c.send('Target.closeTarget', { targetId: t.targetId }).catch(() => {});
  });
  await sleep(6000);
  if (p.dotbAuto) await runDotbAuto(p.id, { quiet: true });
}
const repair = new Repair({
  list: () => (store.settings.autoRepair === false || (nightOn() && inNight()) || lastLoad.cpu >= 90 ? [] : soins.parVentes([...openSet].map(findProfile).filter((p) => p && !p.banned && !p.sourcing), store.ventes)),
  probe: probeVinted, soft: softRepair, hard: (p) => doGeste(p, 'relancer'), notify, log, code: pcode,
  fixed: (p) => { regle('Profil débloqué', `${pcode(p)} ${p.name} : la page Vinted marche à nouveau.`); regle('Profil de nouveau stable', `${pcode(p)} ${p.name} : rouvert, Vinted répond.`); },
});

/** Mini-écran pour le Mur : l'onglet réellement affiché, sans rien changer dans le profil. */
async function murShot(id) {
  const p = findProfile(id);
  if (!p || !openSet.has(id)) return { ok: false, error: 'fermé' };
  return withPage(p, async (c, pages) => {
    for (const t of pages.sort((a, b) => VINTED_PAGE.test(b.url) - VINTED_PAGE.test(a.url)).slice(0, 8)) {
      const { sessionId } = await c.send('Target.attachToTarget', { targetId: t.targetId, flatten: true }, undefined, 4000);
      try {
        const v = await c.send('Runtime.evaluate', { expression: 'document.visibilityState', returnByValue: true }, sessionId, 3000).catch(() => null);
        if (v && v.result && v.result.value === 'hidden') continue;
        const s = await c.send('Page.captureScreenshot', { format: 'jpeg', quality: 50 }, sessionId, 6000).catch(() => null);
        if (!s || !s.data) continue;
        const img = nativeImage.createFromBuffer(Buffer.from(s.data, 'base64')), w = img.getSize().width;
        return { ok: true, at: Date.now(), site: (() => { try { return new URL(t.url).hostname.replace(/^www\./, ''); } catch { return ''; } })(), img: 'data:image/jpeg;base64,' + (w > 480 ? img.resize({ width: 480, quality: 'good' }) : img).toJPEG(62).toString('base64') };
      } finally { await c.send('Target.detachFromTarget', { sessionId }, undefined, 2000).catch(() => {}); }
    }
    return { ok: false, error: 'écran illisible' };
  });
}

/** Le même geste sur plusieurs profils, l'un après l'autre. */
const LOT = { vinted: 'Rechargement de Vinted', dotb: 'Relance de DotB', ram: 'Libération de la RAM' };
let lot = null;
async function runLot(geste, ids) {
  if (!LOT[geste]) return { ok: false, error: 'Geste inconnu' };
  if (lot && lot.on) return { ok: false, error: 'Un geste groupé est déjà en cours' };
  const ps = (Array.isArray(ids) && ids.length ? ids : [...openSet]).map(findProfile).filter((p) => p && openSet.has(p.id) && !p.banned && !(p.sourcing && geste !== 'ram') && !(geste === 'dotb' && !p.dotbAccountId && !p.dotbAuto));
  if (!ps.length) return { ok: false, error: 'Aucun profil ouvert concerné' };
  const l = lot = { on: true, geste, label: LOT[geste], total: ps.length, n: 0, now: '', bad: [], stop: false };
  (async () => {
    for (const p of ps) {
      if (l.stop) break;
      l.now = pcode(p); broadcast();
      for (let i = 0; busy.has(p.id) && i < 30 && !l.stop; i++) await sleep(1000); // occupé : on lui laisse 30 s
      if (l.stop) break;
      await doGeste(p, geste).catch((e) => l.bad.push(`${pcode(p)} : ${e.message}`));
      l.n++; broadcast();
      if (l.n < l.total) await sleep(geste === 'ram' ? 500 : 3000);
    }
    l.on = false; l.now = ''; broadcast();
    log(`${l.label} : ${l.n - l.bad.length} sur ${l.total}${l.stop ? ' (arrêté)' : ''}${l.bad.length ? ' · ' + l.bad.join(' · ') : ''}`, l.bad.length ? 'warn' : 'success');
  })().catch((e) => { l.on = false; log(`${l.label} : ${e.message}`, 'error'); broadcast(); });
  return { ok: true, total: ps.length };
}

async function runGeste(cmd) {
  const p = resolveProfiles(cmd.profils)[0], headers = { 'Content-Type': 'application/json', Authorization: `Bearer ${store.settings.gbKey}` };
  const post = (route, body) => fetch(`${siteBase()}/api/gb/${route}`, { method: 'POST', headers, body: JSON.stringify(body), signal: AbortSignal.timeout(20000) }).catch(() => {});
  gesteAt = Date.now();
  let ok = true, result;
  try { if (!p) throw new Error('profil introuvable'); result = await doGeste(p, cmd.geste); } catch (e) { ok = false; result = e.message; }
  if (p && await portAlive(portOf(p))) { // l'écran après coup, même si le geste a raté : on voit pourquoi
    const s = await screenOf(p).catch(() => null);
    if (s) await post('screenshot', { commande: cmd.id, img: s.img, note: s.url });
    else if (cmd.geste === 'capture' && ok) { ok = false; result = 'écran illisible pour l’instant'; }
  }
  if (cmd.geste !== 'capture') log(`À distance · ${p ? pcode(p) : '?'} : ${result}`, ok ? 'success' : 'warn');
  await post('commands', { id: cmd.id, ok, result: String(result).slice(0, 300) });
  gesteAt = Date.now();
}

/** Ordre « ouvrir » / « fermer » du site : ne bloque pas les ordres suivants (on peut fermer pendant une longue ouverture). */
async function runOrder(c) {
  const ps = resolveProfiles(c.profils), ids = ps.map((p) => p.id), done = [];
  let ok = true;
  if (!ps.length) { ok = false; done.push('aucun profil reconnu'); }
  else if (c.action === 'fermer') {
    const l = ps.filter(canClose);
    await closeMany(l.map((p) => p.id));
    for (const p of ps) done.push(`${pcode(p)} ${l.includes(p) ? 'fermé' : 'déjà fermé'}`);
  } else {
    const l = ps.filter(canOpen);
    for (const p of l) openQueue.add(p.id); // toute la file est visible tout de suite sur le site
    gbPushSoon();
    let first = true;
    for (const p of ps) {
      if (!l.includes(p)) { done.push(`${pcode(p)} ${p.banned ? 'banni : pas ouvert' : 'déjà ouvert'}`); continue; }
      if (!first && openQueue.has(p.id)) await sleep(20000);
      if (l.length > 3 && openQueue.has(p.id) && ramPleine() && !(await faireDeLaPlace())) { // même garde-fou que « Lancer les actifs »
        const reste = l.filter((x) => openQueue.has(x.id));
        reste.forEach((x) => openQueue.delete(x.id)); ok = false;
        done.push(`RAM presque pleine, pas ouverts : ${reste.map(pcode).join(' ')}`);
        notify('VPS saturé', `RAM presque pleine : ${reste.length} profil(s) pas ouvert(s). Ferme-en quelques-uns ou passe à plus de RAM.`);
        break;
      }
      if (!openQueue.delete(p.id)) { done.push(`${pcode(p)} annulé`); continue; } // fermé entre-temps
      first = false;
      const r = await openProfile(p.id, p.sourcing ? { url: 'https://fr.shein.com/' } : {}).catch((e) => ({ ok: false, error: e.message }));
      if (!r.ok) { ok = false; done.push(`${pcode(p)} : ${r.error}`); } else done.push(`${pcode(p)} ouvert`);
    }
  }
  log(`Ordre du site : ${c.action} → ${done.join(', ')}`, ok ? 'success' : 'warn');
  await fetch(`${siteBase()}/api/gb/commands`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${store.settings.gbKey}` }, body: JSON.stringify({ id: c.id, ok, result: done.join(', ').slice(0, 500) }), signal: AbortSignal.timeout(15000) }).catch(() => {});
  gbPushSoon();
}

function setupIPC() {
  handle('gb:state', () => publicState());

  // Profils
  handle('profile:create', (data = {}) => {
    const count = Math.max(1, Math.min(100, parseInt(data.count, 10) || 1));
    const created = [];
    for (let i = 0; i < count; i++) {
      store.counter += 1;
      const d = { ...data };
      if (count > 1) d.name = `${data.name || 'Profil'} ${i + 1}`;
      const p = newProfileObj(store.counter, d);
      store.profiles.push(p);
      created.push(p);
      log(`${pcode(p)} créé : ${p.name}`, 'success');
    }
    save(); broadcast();
    for (const p of created) sync.schedulePush(p); // 22/12 : push vers GB SHOP (métadonnées uniquement)
    return created[0];
  });
  handle('profile:update', (id, data = {}) => {
    const p = findProfile(id);
    if (!p) return null;
    const proxyChanged = 'proxy' in data && data.proxy !== p.proxy;
    for (const k of PROFILE_FIELDS) if (k in data) p[k] = data[k];
    if (data.sourcing) {
      // un seul profil Sourcing ; DotB jamais lancé dedans ; l'extension Groupe Barbaray s'installe toute seule
      for (const o of store.profiles) if (o.id !== p.id && o.sourcing) o.sourcing = false;
      p.dotbAuto = false;
      log(`${pcode(p)} : profil Sourcing SHEIN (mode nuit 00h–07h)`, 'success');
      setTimeout(() => syncGbExtension().catch((e) => log(`Extension Groupe Barbaray : ${e.message}`, 'warn')), 1500);
    }
    if ('sourcing' in data && running.has(p.id)) applyTaskbarIcon(p.id).catch(() => {});
    if (proxyChanged) {
      p.proxyTest = null;
      if (openSet.has(id)) log(`${pcode(p)} : nouveau proxy appliqué à la prochaine ouverture`, 'warn');
    }
    // 22/12 : push vers GB SHOP si un champ synchronisable a changé (proxy, sourcing, prudence ne sont jamais sync)
    const syncChanged = sync.SYNC_FIELDS.some((k) => k in data);
    save(); broadcast();
    if (syncChanged) sync.schedulePush(p);
    return p;
  });
  // Groupes : un profil est dans un seul groupe ; un groupe sans profil disparaît tout seul
  handle('profile:setGroup', (ids, name) => {
    const g = String(name || '').trim().slice(0, 40);
    for (const id of ids || []) { const p = findProfile(id); if (p) p.group = g; }
    save(); broadcast(); gbPushSoon();
    return true;
  });
  handle('profile:setStatus', (ids, status) => {
    const changed = [];
    for (const id of ids) {
      const p = findProfile(id);
      if (!p) continue;
      const wasBanStatus = p.status === 'ban';
      p.status = status;
      changed.push(p);
      // 2.9.93 (Raphaël : « je veux que ça mette assez automatiquement ») :
      // le statut « Ban » applique directement tout le mode banni à vie (arrêt des relances,
      // badge rouge, bouton recours). Sortir du statut « Ban » annule le ban si c'est nous qui l'avions posé.
      if (status === 'ban' && !p.banned) {
        p.banned = true;
        p.banDate = new Date().toISOString();
        p.banSource = 'status';
        p.recoursStatus = p.recoursStatus || 'pending';
        if (openSet.has(p.id) || launching.has(p.id)) closeProfile(p.id, { quiet: true }).catch(() => {});
        store.keepOpen = (store.keepOpen || []).filter((x) => x !== p.id);
        log(`${pcode(p)} ${p.name} : statut « Ban » posé — profil désactivé, recours à envoyer`, 'warn');
      } else if (wasBanStatus && status !== 'ban' && p.banned && p.banSource === 'status') {
        p.banned = false;
        p.banDate = null;
        p.banSource = null;
        p.recoursStatus = null;
        p.currentRecoursText = null;
        p.currentRecoursUrl = null;
        p.currentRecoursMotif = null;
        log(`${pcode(p)} ${p.name} : statut « Ban » retiré — profil réactivé`, 'info');
      }
    }
    save(); broadcast();
    for (const p of changed) sync.schedulePush(p); // 22/12
    return true;
  });
  handle('profile:delete', async (ids) => {
    for (const id of ids) {
      const p = findProfile(id);
      if (!p) continue;
      if (await portAlive(portOf(p))) await closeProfile(id, { quiet: true });
      // 22/12 : soft-delete côté GB SHOP si ce device est l'origine du profil
      if (p.sync && p.sync.syncId) sync.softDelete(p.sync.syncId).catch(() => {});
      store.profiles = store.profiles.filter((x) => x.id !== id);
      try { fs.rmSync(p.dir, { recursive: true, force: true }); } catch {}
      openSet.delete(id);
      log(`${pcode(p)} supprimé : ${p.name}`, 'warn');
    }
    save(); broadcast();
    return true;
  });
  // ── Synchronisation GB Browser ↔ GB SHOP (22/12) ────────────────────────────────
  handle('sync:state', () => sync.state());
  handle('sync:pair', (opts) => sync.pair(opts || {}));
  handle('sync:unpair', () => sync.unpair());
  handle('sync:listAvailable', () => sync.listAvailable());
  handle('sync:import', (syncId) => sync.importProfile(syncId, newProfileObj));
  handle('sync:importMany', (syncIds) => sync.importMany(syncIds, newProfileObj));
  handle('sync:pullUpdates', (since) => sync.pullUpdates(since));
  handle('sync:listDevices', () => sync.listDevices());
  handle('sync:revokeDevice', (tokenId) => sync.revokeDevice(tokenId));
  handle('sync:resolveConflict', (profileId, pick) => sync.resolveConflict(profileId, pick, newProfileObj));

  // ── Handoff E2EE (canal B, transfert complet avec session active) ───────────────
  handle('handoff:state', () => handoff.state());
  handle('handoff:startWaiting', () => handoff.startWaiting());
  handle('handoff:cancelWaiting', () => handoff.cancelWaiting());
  handle('handoff:listPending', () => handoff.listPending());
  handle('handoff:acceptPending', (handoffId) => handoff.acceptPending(handoffId, newProfileObj));
  handle('handoff:listWaitingTargets', () => handoff.listWaitingTargets());
  handle('handoff:transferTo', (profileId, target) => handoff.transferTo(profileId, target));
  handle('handoff:transferManyTo', (profileIds, target) => handoff.transferManyTo(profileIds, target));
  handle('handoff:confirmTransfer', (handoffId) => handoff.confirmTransfer(handoffId));
  handle('handoff:cancelTransfer', (handoffId) => handoff.cancelTransfer(handoffId));

  handle('profile:open', async (ids, opts = {}) => {
    return openMany(ids, opts);
  });
  handle('profile:openReady', async () => {
    const ids = store.profiles.filter((p) => p.status === 'ready' && !openSet.has(p.id)).map((p) => p.id);
    const errors = [];
    for (const id of ids) {
      const r = await openProfile(id);
      if (!r.ok) errors.push(r.error);
      if (id !== ids[ids.length - 1]) { busyNote(`Prochain profil dans 20 s…`); await sleep(20000); }
    }
    if (ids.length) log(`Lancer READY : ${ids.length} profil(s)`, 'info');
    return { ok: errors.length === 0, count: ids.length, errors };
  });
  handle('profile:stopQueue', () => { const n = openQueue.size; openQueue.clear(); broadcast(); if (n) log(`Lancement arrêté : ${n} profil(s) retiré(s) de la file`, 'info'); return n; });
  handle('profile:close', (ids) => closeMany(ids));

  // ── 2.9.90 : ban à vie + recours (actions UI) ──
  // profile:markBanned → marquage manuel (bouton « Compte banni » dans l'UI) ; source = 'manual'
  handle('profile:markBanned', (id, data = {}) => {
    const p = findProfile(id); if (!p) return { ok: false, error: 'Profil introuvable' };
    if (p.banned) return { ok: true, already: true };
    p.banned = true;
    p.banDate = new Date().toISOString();
    p.banReason = data.reason || null;
    p.banSource = 'manual';
    p.recoursStatus = p.recoursStatus || 'pending';
    // Ferme le profil s'il tourne et le sort de keepOpen (économie RAM)
    if (openSet.has(id) || launching.has(id)) closeProfile(id, { quiet: true }).catch(() => {});
    store.keepOpen = (store.keepOpen || []).filter((x) => x !== id);
    save(); broadcast();
    log(`${pcode(p)} ${p.name} : marqué « banni à vie » manuellement — recours à envoyer`, 'warn');
    return { ok: true };
  });

  // profile:unmarkBanned → annulation (erreur de marquage, ou recours accepté par l'utilisateur)
  handle('profile:unmarkBanned', (id) => {
    const p = findProfile(id); if (!p) return { ok: false, error: 'Profil introuvable' };
    if (!p.banned) return { ok: true, already: true };
    p.banned = false;
    p.archived = false;
    p.banIgnore = new Date().toISOString();
    p.banDate = null;
    p.banReason = null;
    p.banSource = null;
    p.recoursStatus = null;
    p.recoursSentAt = null;
    // 2.9.91 : nettoie aussi les champs de déclenchement SaaS
    p.currentRecoursText = null;
    p.currentRecoursUrl = null;
    p.currentRecoursMotif = null;
    p.recoursRequestedAt = null;
    p.recoursHandledAt = null;
    save(); broadcast();
    log(`${pcode(p)} ${p.name} : ban annulé — profil réactivé`, 'info');
    return { ok: true };
  });

  // profile:sendRecours → lance le flow recours complet : ouvre le profil, trouve la conv si besoin,
  // pré-remplit le formulaire. L'utilisateur valide et envoie lui-même : on ne clique jamais « Envoyer » à sa place.
  handle('profile:sendRecours', async (id) => {
    const p = findProfile(id); if (!p) return { ok: false, error: 'Profil introuvable' };
    if (!p.banned) return { ok: false, error: 'Ce profil n’est pas marqué comme banni' };
    log(`${pcode(p)} ${p.name} : flow recours lancé — relis et clique Envoyer`, 'info');
    // 2.9.92 : runRecoursFlow gère tout (ouverture, recherche de la conv de blocage si pas d'URL, pré-remplissage).
    setTimeout(() => runRecoursFlow(id).catch((e) => log(`${pcode(p)} : erreur flow recours — ${e.message}`, 'error')), 500);
    return { ok: true };
  });

  // 2.9.92 : profile:findBlockingConv → bouton UI qui lance la recherche manuellement.
  // Utile si le compte n'est pas banni mais que l'utilisateur veut quand même voir où est la conv.
  handle('profile:findBlockingConv', async (id) => {
    try {
      const url = await findBlockingConvUrl(id);
      const p = findProfile(id);
      if (p) { p.currentRecoursUrl = url; save(); broadcast(); }
      return { ok: true, url };
    } catch (e) { return { ok: false, error: e.message }; }
  });

  // profile:prefillRecours → relancer le pré-remplissage (utile si l'utilisateur a navigué vers le formulaire après l'ouverture)
  handle('profile:prefillRecours', async (id) => {
    try {
      const v = await prefillRecours(id).catch((e) => { if (/fermé|Aucun onglet|introuvable/.test(e.message)) throw e; return { appealClicked: true }; }); // clic → la page change : le guet remplit
      if (!v || !(v.filled || v.deja)) guetterRecours(id).catch(() => {});
      return { ok: true, result: v };
    }
    catch (e) { return { ok: false, error: e.message }; }
  });

  // profile:markRecoursSent → l'utilisateur confirme qu'il a cliqué Envoyer sur Vinted.
  // Le profil reste banni mais passe en recoursStatus 'sent' ; il sera réhabilité par le site si Vinted accepte.
  handle('profile:markRecoursSent', (id) => {
    const p = findProfile(id); if (!p) return { ok: false, error: 'Profil introuvable' };
    if (!p.banned) return { ok: false, error: 'Profil non banni' };
    p.recoursStatus = 'sent';
    p.recoursSentAt = new Date().toISOString();
    p.recoursTexte = p.currentRecoursText || texteRecours(p); p.recoursLu = null; p.recoursNote = '';
    // 2.9.91 : nettoie les champs de déclenchement (le recours a été envoyé, plus besoin)
    p.currentRecoursText = null;
    p.currentRecoursUrl = null;
    p.currentRecoursMotif = null;
    // Ferme le profil : le recours est envoyé, pas besoin de garder la fenêtre ouverte
    if (openSet.has(id)) closeProfile(id, { quiet: true }).catch(() => {});
    save(); broadcast();
    log(`${pcode(p)} ${p.name} : recours marqué comme envoyé — en attente de la réponse de Vinted`, 'success');
    return { ok: true };
  });

  handle('profile:voirReponse', async (id) => { const p = findProfile(id); if (!p) return { ok: false, error: 'Profil introuvable' }; await ouvrirReponse(p); return { ok: true }; });
  handle('recours:verifier', () => suiviRecours());
  handle('profile:sortir', (id) => { const p = findProfile(id); if (!p) return false; p.archived = false; p.recoursStatus = 'sent'; save(); broadcast(); return true; });

  // profile:markRecoursRejected → l'utilisateur apprend que Vinted a refusé le recours.
  // Le profil reste banni définitivement ; on peut le désactiver complètement de l'UI.
  handle('profile:markRecoursRejected', (id) => {
    const p = findProfile(id); if (!p) return { ok: false, error: 'Profil introuvable' };
    rangerProfil(p);
    save(); broadcast();
    log(`${pcode(p)} ${p.name} : recours refusé, profil rangé dans « Terminés »`, 'warn');
    return { ok: true };
  });

  // 2.9.11 : « Afficher » — remet la fenêtre du profil au premier plan (plus besoin de la chercher)
  handle('profile:show', async (id) => {
    const p = findProfile(id);
    if (!p || !openSet.has(id)) return { ok: false, error: 'Profil fermé' };
    let c;
    try {
      c = await CDP.forPort(portOf(p));
      const { targetInfos } = await c.send('Target.getTargets');
      const pages = targetInfos.filter((x) => x.type === 'page' && !/^(chrome|devtools|chrome-extension):/.test(x.url || ''));
      const t = (p.sourcing ? null : dotbFrontTarget(targetInfos)) || pages[0];
      if (!t) return { ok: false, error: 'Aucun onglet' };
      const w = await c.send('Browser.getWindowForTarget', { targetId: t.targetId }).catch(() => null);
      // 2.9.14 : Windows refuse qu'une autre appli passe devant (la fenêtre clignote juste en jaune dans la barre des tâches).
      // Réduire puis restaurer la fenêtre la fait vraiment revenir au premier plan.
      if (w && w.windowId != null) {
        await c.send('Browser.setWindowBounds', { windowId: w.windowId, bounds: { windowState: 'minimized' } }).catch(() => {});
        await sleep(350);
        await c.send('Browser.setWindowBounds', { windowId: w.windowId, bounds: { windowState: 'normal' } }).catch(() => {});
        await sleep(150);
      }
      const { sessionId } = await c.send('Target.attachToTarget', { targetId: t.targetId, flatten: true });
      await c.send('Page.bringToFront', {}, sessionId).catch(() => {});
      await c.send('Target.detachFromTarget', { sessionId }).catch(() => {});
      return { ok: true };
    } finally { if (c) c.close(); }
  });
  handle('profile:warm', (id) => warmProfile(id, { minutes: 15 })); // bouton « Lancer un warm » : 15 min
  handle('profile:folder', (id) => {
    const p = findProfile(id);
    if (p) { fs.mkdirSync(p.dir, { recursive: true }); shell.openPath(p.dir); }
    return true;
  });
  handle('profile:importCookies', async ({ id, newName, text }) => {
    let pid = id;
    if (!pid) {
      store.counter += 1;
      const p = newProfileObj(store.counter, { name: newName || undefined });
      store.profiles.push(p);
      save(); broadcast();
      log(`${pcode(p)} créé : ${p.name}`, 'success');
      pid = p.id;
    }
    return importCookies(pid, text);
  });
  handle('file:readText', async (filters) => {
    const r = await dialog.showOpenDialog(mainWindow, { properties: ['openFile'], filters: filters || [] });
    if (r.canceled || !r.filePaths[0]) return null;
    return { name: path.basename(r.filePaths[0]), text: fs.readFileSync(r.filePaths[0], 'utf8') };
  });

  // Automatisations DotB
  handle('dotb:runAuto', (id) => runDotbAuto(id, { force: true }));
  handle('dotb:bulkRaise', async (id, opts = {}) => {
    const p = findProfile(id);
    if (!p || !(await portAlive(portOf(p)))) return { ok: false, error: 'Ouvre le profil d’abord' };
    const c = await CDP.forPort(portOf(p));
    try {
      // articles « vus à augmenter » pour ce compte (file de hausses du site) ; sinon tirage au hasard
      let titles = [];
      try {
        const key = store.settings.gbKey, base0 = (store.settings.gbUrl || '').replace(/\/+$/, '');
        const rs = await fetch(`${base0}/api/gb/price-raises`, { headers: { Authorization: `Bearer ${key}` } });
        if (rs.ok) { const { raises = [] } = await rs.json(); titles = raises.filter((x) => p.dotbAccountId && String(x.dotbAccountId) === String(p.dotbAccountId)).map((x) => x.title).filter(Boolean).slice(0, opts.count || 4); }
      } catch { /* pas de file : hasard */ }
      const r = await dotbauto.bulkRaise(c, { percent: opts.percent || 10, count: opts.count || 4, titles, dryRun: opts.dryRun !== false, log: (m) => log(`${pcode(p)} DotB hausse · ${m}`, 'info') });
      const dir = path.join(app.getPath('desktop'), 'GB-diagnostic-DotB');
      fs.mkdirSync(dir, { recursive: true });
      const base = path.join(dir, `hausse-${pcode(p)}-${Date.now()}`);
      fs.writeFileSync(base + '.json', JSON.stringify({ ok: r.ok, steps: r.steps }, null, 2));
      (r.shots || []).forEach((s, i) => fs.writeFileSync(`${base}-${i}-${String(s.name).replace(/[^a-z0-9]+/gi, '_')}.png`, s.png));
      shell.openPath(dir);
      return { ok: r.ok, steps: r.steps };
    } finally { c.close(); }
  });
  handle('dotb:diagnose', async (id) => {
    const p = findProfile(id);
    if (!p || !(await portAlive(portOf(p)))) return { ok: false, error: 'Ouvre le profil d’abord' };
    const c = await CDP.forPort(portOf(p));
    try {
      const { info, png } = await dotbauto.diagnose(c);
      const dir = path.join(app.getPath('desktop'), 'GB-diagnostic-DotB');
      fs.mkdirSync(dir, { recursive: true });
      const base = path.join(dir, `${pcode(p)}-${Date.now()}`);
      fs.writeFileSync(base + '.json', JSON.stringify(info, null, 2));
      if (png) fs.writeFileSync(base + '.png', png);
      shell.openPath(dir);
      log(`${pcode(p)} : diagnostic DotB enregistré sur le Bureau (GB-diagnostic-DotB)`, 'success');
      return { ok: true, dir };
    } finally { c.close(); }
  });
  handle('health:sheet', (id, sheet) => {
    const p = findProfile(id);
    if (!p) return false;
    p.sheet = { ...(p.sheet || {}), ...sheet };
    if ('closedByVinted' in sheet) { p.closedByVinted = !!sheet.closedByVinted; delete p.sheet.closedByVinted; }
    save(); broadcast();
    return true;
  });
  handle('health:addRestriction', (id, r) => { const p = findProfile(id); return p ? addRestriction(p, { ...r, source: 'manuel' }) : false; });
  handle('health:delRestriction', (id, rid) => {
    const p = findProfile(id);
    if (!p) return false;
    p.restrictions = (p.restrictions || []).filter((r) => r.id !== rid);
    save(); broadcast();
    return true;
  });
  handle('health:liftRestriction', (id, rid) => {
    const p = findProfile(id);
    const r = p && (p.restrictions || []).find((x) => x.id === rid);
    if (r) { r.liftedAt = new Date().toISOString(); save(); broadcast(); }
    return true;
  });
  handle('health:prudence', (ids, hours) => { for (const id of ids) { const p = findProfile(id); if (p) setPrudence(p, hours, false, 'posée à la main'); } return true; });
  handle('dotb:stopAuto', (id) => stopDotbAuto(id));
  handle('morning:run', () => morningCheck(true));
  handle('ram:purge', async () => { await purgeAll(); ramCache.at = 0; return true; });
  handle('update:check', async () => { if (!updater) return updateState; await updater.checkForUpdates().catch((e) => { updateState = { status: 'error', error: e.message }; }); return updateState; });
  handle('update:install', () => { if (updater && updateState.status === 'ready') { forceQuit = true; updater.quitAndInstall(false, true); } return true; });
  handle('profile:warmPlan', (id, on) => {
    const p = findProfile(id);
    if (!p) return false;
    p.warmPlan = on ? { start: new Date().toISOString() } : null;
    p.nextWarmAt = null;
    save(); broadcast();
    log(`${pcode(p)} : plan de chauffe 7 jours ${on ? 'lancé' : 'arrêté'}`);
    return true;
  });
  handle('profile:newFingerprint', async (id) => {
    const p = findProfile(id);
    if (!p) return null;
    p.fp = FP.generate(p.id + ':' + Date.now(), await realHardware());
    save(); broadcast();
    log(`${pcode(p)} : nouvelle empreinte (appliquée à la prochaine ouverture)`, 'warn');
    return p.fp;
  });
  handle('sys:ram', async () => {
    await ramFraiche();
    return { profiles: ramCache.data, total: os.totalmem(), free: os.freemem() };
  });

  // Comptes en création
  const enc = (t) => (t && safeStorage.isEncryptionAvailable() ? safeStorage.encryptString(t).toString('base64') : t ? 'plain:' + t : '');
  const dec = (t) => { if (!t) return ''; if (t.startsWith('plain:')) return t.slice(6); try { return safeStorage.decryptString(Buffer.from(t, 'base64')); } catch { return ''; } };
  handle('acc:save', (a) => {
    store.accounts = store.accounts || [];
    let rec = a.id && store.accounts.find((x) => x.id === a.id);
    if (!rec) { rec = { id: crypto.randomBytes(5).toString('hex'), createdAt: null, addedProfileId: null, at: new Date().toISOString() }; store.accounts.push(rec); }
    for (const k of ['email', 'phone', 'pseudo', 'proxy', 'notes']) if (k in a) rec[k] = String(a[k] || '').trim();
    if ('password' in a && a.password !== '__keep__') rec.password = enc(a.password || '');
    save(); broadcast();
    return rec.id;
  });
  handle('acc:delete', (id) => { store.accounts = (store.accounts || []).filter((x) => x.id !== id); save(); broadcast(); return true; });
  handle('acc:created', (id, on = true) => {
    const a = (store.accounts || []).find((x) => x.id === id);
    if (!a) return false;
    a.createdAt = on ? new Date().toISOString() : null;
    a.readyNotified = false;
    save(); broadcast();
    if (on) log(`Compte ${a.pseudo || a.email} créé — prêt dans 24 h`, 'success');
    return true;
  });
  handle('acc:password', (id) => { const a = (store.accounts || []).find((x) => x.id === id); return a ? dec(a.password) : ''; });
  handle('acc:copy', (text) => { clipboard.writeText(String(text || '')); return true; });
  handle('acc:addToBrowser', (id, { plan = true } = {}) => {
    const a = (store.accounts || []).find((x) => x.id === id);
    if (!a) return { ok: false, error: 'Compte introuvable' };
    store.counter += 1;
    const p = newProfileObj(store.counter, {
      name: a.pseudo || a.email.split('@')[0] || `Compte ${store.counter}`,
      proxy: a.proxy || '',
      notes: [a.email && `Email : ${a.email}`, a.phone && `Tél : ${a.phone}`, a.notes].filter(Boolean).join('\n'),
    });
    p.accountId = a.id;
    if (plan) p.warmPlan = { start: new Date().toISOString() };
    store.profiles.push(p);
    a.addedProfileId = p.id;
    save(); broadcast();
    log(`${pcode(p)} créé depuis le compte ${a.pseudo || a.email}${plan ? ' — plan de chauffe 7 jours lancé' : ''}`, 'success');
    return { ok: true, id: p.id };
  });

  // Scalency
  handle('scalency:list', (dir) => listScalencyProfiles(dir));
  handle('scalency:import', (items) => importScalencyProfiles(items));
  handle('profile:checkVinted', async (id) => {
    const p = findProfile(id);
    const logged = p && (await portAlive(portOf(p))) ? await refreshVinted(id) : await checkVintedHeadless(id);
    if (p) log(`${pcode(p)} : Vinted ${logged ? 'connecté' : logged === false ? 'non connecté' : 'état inconnu'}`, logged ? 'success' : 'warn');
    return logged;
  });
  handle('profile:warmVinted', (id) => warmProfile(id, { focus: 'vintedTimed', minutes: 10 })); // warm Vinted 10 min (compte existant)
  handle('profile:prepCreate', (id) => warmProfile(id, { intensity: 'court', focus: 'creation' }));
  handle('profile:warmStop', (id) => { warmStops.add(id); return true; });
  handle('profile:recopyCookies', async (id) => {
    const p = findProfile(id);
    if (!p || !p.importSource) return { ok: false, error: 'Ce profil n’a pas été importé depuis Brave ou Scalency' };
    if (await portAlive(portOf(p))) await closeProfile(id, { quiet: true });
    await transferCookies(p, p.importSource.dir, p.importSource.profile);
    const logged = await checkVintedHeadless(id);
    return { ok: true, logged };
  });
  handle('profile:warmMany', async (ids) => {
    const queue = [...ids];
    const worker = async () => { while (queue.length) await warmProfile(queue.shift(), { minutes: 15 }); };
    await Promise.all([worker(), worker()]); // 2 warms en parallèle maximum
    return true;
  });
  handle('profile:openUrl', async (id, url) => {
    const p = findProfile(id);
    if (!p) return { ok: false, error: 'Profil introuvable' };
    if (await portAlive(portOf(p))) {
      const c = await CDP.forPort(portOf(p));
      try { await c.send('Target.createTarget', { url }); } finally { c.close(); }
      return { ok: true };
    }
    return openProfile(id, { url });
  });
  handle('dotb:ensureExt', () => ensureDotb(true));
  handle('dotb:copySession', async (sourceId, targetIds) => {
    const src = findProfile(sourceId);
    if (!src) return { ok: false, error: 'Profil source introuvable' };
    let wasOpen = await portAlive(portOf(src)), cookies;
    try {
      if (!wasOpen) {
        const r = await openProfile(sourceId, { headless: true, url: 'about:blank' });
        if (!r.ok) throw new Error(r.error);
        if (!(await waitAlive(portOf(src)))) throw new Error('le profil source ne répond pas');
      }
      const c = await CDP.forPort(portOf(src));
      try { cookies = (await c.send('Storage.getCookies')).cookies.filter((k) => /(^|\.)dotb\.io$/.test(k.domain)); }
      finally {
        if (!wasOpen) await c.send('Browser.close').catch(() => {});
        c.close();
      }
      if (!wasOpen) await waitHeadlessExit(sourceId);
    } catch (e) { return { ok: false, error: e.message }; }
    if (!cookies.length) return { ok: false, error: `Aucune session DotB dans ${pcode(src)} : connecte-toi d’abord à DotB dans ce profil.` };
    const conv = cookies.map((k) => ({ ...k, expirationDate: k.expires > 0 ? k.expires : undefined, hostOnly: !k.domain.startsWith('.'), sameSite: k.sameSite }));
    let ok = 0;
    for (const id of targetIds) {
      if (id === sourceId) continue;
      const r = await importCookies(id, conv);
      if (r.ok) ok++;
    }
    log(`Session DotB de ${pcode(src)} copiée dans ${ok} profil(s) (${cookies.length} cookies dotb.io)`, ok ? 'success' : 'warn');
    return { ok: true, copied: ok, cookies: cookies.length };
  });
  handle('dotb:activity', (accountId) => dotbActivity(accountId));
  handle('dotb:overview', () => dotbOverview());

  // Brave
  handle('brave:list', () => browsers.listBraveProfiles());
  handle('brave:import', (dirs) => importBraveProfiles(dirs));

  // Proxies
  handle('proxy:set', (id, raw) => {
    const p = findProfile(id);
    if (!p) return { ok: false, error: 'Profil introuvable' };
    raw = String(raw || '').trim();
    if (raw && !proxy.parseProxy(raw)) return { ok: false, error: 'Format de proxy illisible' };
    p.proxy = raw;
    p.proxyTest = null;
    save(); broadcast();
    log(raw ? `${pcode(p)} : proxy configuré (${proxy.label(proxy.parseProxy(raw))})` : `${pcode(p)} : proxy retiré (IP réelle)`, 'info');
    if (openSet.has(id)) log(`${pcode(p)} : ferme et rouvre le profil pour appliquer le proxy`, 'warn');
    return { ok: true };
  });
  handle('proxy:test', (id) => testProfileProxy(id));
  handle('proxy:testAll', async () => {
    const ids = store.profiles.filter((p) => p.proxy).map((p) => p.id);
    for (let i = 0; i < ids.length; i += 5) await Promise.all(ids.slice(i, i + 5).map(testProfileProxy));
    return ids.length;
  });
  handle('proxy:testRaw', async (raw) => {
    const parsed = proxy.parseProxy(raw);
    if (!parsed) return { ok: false, error: 'Format illisible' };
    return proxy.testProxy(parsed, store.settings.proxyTimeout);
  });
  handle('proxy:import', ({ text, createMissing }) => {
    const lines = String(text || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    const bad = lines.filter((l) => !proxy.parseProxy(l));
    const good = lines.filter((l) => proxy.parseProxy(l));
    const free = store.profiles.filter((p) => !p.proxy).sort((a, b) => a.num - b.num);
    let assigned = 0, created = 0;
    for (const line of good) {
      let p = free.shift();
      if (!p) {
        if (!createMissing) break;
        store.counter += 1;
        p = newProfileObj(store.counter, {});
        store.profiles.push(p);
        created++;
      }
      p.proxy = line;
      p.proxyTest = null;
      assigned++;
    }
    save(); broadcast();
    log(`Import de proxies : ${assigned} attribué(s)${created ? `, ${created} profil(s) créé(s)` : ''}${bad.length ? `, ${bad.length} ligne(s) illisible(s)` : ''}`, assigned ? 'success' : 'warn');
    return { assigned, created, bad, left: good.length - assigned };
  });

  // Extensions
  handle('ext:addWebstore', (url) => (exts.webstoreId(url) === DOTB_EXT_ID ? ensureDotb(true) : addWebstore(url)));
  handle('ext:addFile', async () => {
    const r = await dialog.showOpenDialog(mainWindow, {
      title: 'Choisis l’extension (.crx ou .zip)', properties: ['openFile'],
      filters: [{ name: 'Extension', extensions: ['crx', 'zip'] }],
    });
    if (r.canceled || !r.filePaths[0]) return null;
    const rec = await installExtension(fs.readFileSync(r.filePaths[0]), { source: 'fichier' });
    log(`Extension importée : ${rec.name} ${rec.version}`, 'success');
    return { ok: true };
  });
  handle('ext:addFolder', async () => {
    const r = await dialog.showOpenDialog(mainWindow, {
      title: 'Choisis le dossier de l’extension (celui qui contient manifest.json)', properties: ['openDirectory'],
    });
    if (r.canceled || !r.filePaths[0]) return null;
    const src = r.filePaths[0];
    const manifest = exts.readManifest(src);
    if (!manifest) return { ok: false, error: 'Pas de manifest.json lisible dans ce dossier.' };
    const id = crypto.randomBytes(5).toString('hex');
    const dest = path.join(EXT_DIR, id);
    fs.cpSync(src, dest, { recursive: true });
    fs.rmSync(path.join(dest, '_metadata'), { recursive: true, force: true });
    const rec = { id, name: exts.resolveName(dest, manifest), version: manifest.version || '?', path: dest, enabled: true, source: 'dossier', updatedAt: new Date().toISOString() };
    store.extensions.push(rec);
    save(); broadcast();
    log(`Extension importée : ${rec.name} ${rec.version}`, 'success');
    return { ok: true };
  });
  handle('ext:toggle', (id) => {
    const e = store.extensions.find((x) => x.id === id);
    if (e) { e.enabled = !e.enabled; log(`Extension ${e.name} ${e.enabled ? 'activée' : 'désactivée'}`); }
    save(); broadcast();
    return true;
  });
  handle('ext:delete', (id) => {
    const e = store.extensions.find((x) => x.id === id);
    if (e) { try { fs.rmSync(e.path, { recursive: true, force: true }); } catch {} log(`Extension retirée : ${e.name}`, 'warn'); }
    if (e && e.webstoreId === DOTB_EXT_ID) store.settings.dotbRemoved = true;
    store.extensions = store.extensions.filter((x) => x.id !== id);
    save(); broadcast();
    return true;
  });
  handle('ext:updateAll', async () => { await updateWebstoreExtensions(true); return true; });

  // Journal
  handle('log:copy', () => {
    clipboard.writeText(logs.map((l) => `${l.t} [${l.level}] ${l.msg}`).join('\n'));
    return true;
  });
  handle('log:clear', () => { logs = []; send('gb:state', publicState()); return true; });

  // Paramètres
  handle('settings:save', (data = {}) => {
    const allowed = ['browserPath', 'browserEngine', 'profilesDir', 'startUrl', 'gbUrl', 'theme', 'dotbToken', 'proxyTimeout', 'warmIntensity', 'warmPaused', 'closeWelcome', 'scalencyDir', 'startUrls', 'fpEnabled', 'notify', 'ecoRam', 'lightMode', 'uiPriority', 'closeToTray', 'autoWarm', 'allow3pCookies', 'autoPrudence', 'memorySaver', 'autoUpdate', 'morningCheck', 'pubAlert', 'gbKey', 'vintedIcon', 'shieldsOffVinted', 'autoStart', 'nightlyRestart', 'shieldsOffAll', 'nightShein', 'autoRaise', 'dotbRange', 'nightWarm', 'sourcingEdge', 'recoursUrl', 'recoursTemplate', 'autoRepair', 'autoOptim', 'majNuit', 'ventesDabord', 'heuresVente', 'ongletsAuto', 'likesPrudence'];
    for (const k of allowed) if (k in data) store.settings[k] = data[k];
    if ('profilesDir' in data) {
      store.settings.profilesDir = data.profilesDir || DEFAULT_PROFILES_DIR;
      fs.mkdirSync(store.settings.profilesDir, { recursive: true });
    }
    if ('proxyTimeout' in data) store.settings.proxyTimeout = Math.max(2, Math.min(60, Number(data.proxyTimeout) || 8));
    save(); broadcast();
    if ('dotbToken' in data && data.dotbToken) setTimeout(() => dotbWatch().catch(() => {}), 500);
    if ('autoStart' in data) applyAutoStart();
    if ('lightMode' in data || 'uiPriority' in data) applyPriorities();
    return true;
  });
  handle('gb:push', () => gbPush(true));

  // Historique 24 h
  handle('vinted:connexion', async (id) => {
    const p = findProfile(id); if (!p) return { ok: false, error: 'Profil introuvable' };
    if (!openSet.has(id)) { const r = await openProfile(id, {}); if (r && !r.ok) return r; await waitAlive(portOf(p), 20000); await sleep(3000); }
    await ouvrirConnexion(p); return { ok: true };
  });
  handle('autos:relancer', async () => { for (const id of Object.keys(autosBad)) if (openSet.has(id) && !busy.has(id)) await runDotbAuto(id, { quiet: true }).catch(() => {}); setTimeout(() => dotbWatch().catch(() => {}), 60e3); return true; });
  handle('autos:voulu', () => { for (const [id, l] of Object.entries(autosBad)) { const p = findProfile(id); if (p) p.autosVoulu = [...new Set([...(p.autosVoulu || []), ...l])]; } autosBad = {}; save(); broadcast(); return true; });
  handle('oublies:garder', () => { for (const id of oublies) { const v = immobile.get(id); if (v) v.garder = true; } oublies = []; broadcast(); return true; });
  handle('mur:shot', (id) => murShot(id));
  handle('mur:geste', async (id, geste) => { const p = findProfile(id); return p ? { ok: true, result: await doGeste(p, geste) } : { ok: false, error: 'Profil introuvable' }; });
  handle('lot:run', (geste, ids) => runLot(geste, ids));
  handle('lot:stop', () => { if (lot) lot.stop = true; return true; });
  handle('optim:history', () => history.series());

  // Alertes Discord
  handle('discord:save', async (raw) => {
    const url = String(raw || '').trim();
    if (!validHook(url)) return { ok: false, error: 'Ce n’est pas un lien de webhook Discord' };
    if (!safeStorage.isEncryptionAvailable()) return { ok: false, error: 'Le chiffrement du système est indisponible : lien non enregistré' };
    const r = await discord.test(url);
    if (!r.ok) return r;
    store.settings.discordHook = safeStorage.encryptString(url).toString('base64');
    save(); broadcast(); log('Alertes Discord activées', 'success');
    return { ok: true };
  });
  handle('discord:test', async () => { const u = discordUrl(); return u ? discord.test(u) : { ok: false, error: 'Lien illisible sur ce PC : colle-le à nouveau' }; });
  handle('discord:remove', () => { delete store.settings.discordHook; save(); broadcast(); log('Alertes Discord retirées'); return true; });
  handle('discord:cat', (k, on) => { if (k in DEFAULT_CATS) { store.settings.discordCats = { ...(store.settings.discordCats || {}), [k]: !!on }; save(); broadcast(); } return true; });

  // Page Optimisation
  handle('optim:status', (o) => optimStatus(o || {}));
  handle('optim:top', () => optimize.topProcesses());
  handle('optim:max', () => optimMax());
  handle('optim:defender', async (on) => {
    const r = await optimize.defenderCalm(!!on, store.defenderBackup);
    if (r.ok) { if (on) { if (!store.defenderBackup) store.defenderBackup = r.backup; } else delete store.defenderBackup; save(); log(on ? 'Windows Defender : analyses limitées à 20 % du processeur, protection toujours active' : 'Windows Defender : réglage d’origine remis', 'success'); }
    return r;
  });
  handle('optim:undo', () => optimUndo());
  handle('optim:clean', () => optimClean());
  handle('settings:pickBrowser', async () => {
    const r = await dialog.showOpenDialog(mainWindow, {
      title: process.platform === 'darwin' ? 'Choisis le navigateur' : 'Choisis brave.exe', properties: ['openFile'],
      filters: process.platform === 'win32' ? [{ name: 'Programme', extensions: ['exe'] }] : [],
    });
    return r.canceled ? null : r.filePaths[0];
  });
  handle('settings:pickFolder', async () => {
    const r = await dialog.showOpenDialog(mainWindow, { title: 'Dossier des profils', properties: ['openDirectory', 'createDirectory'] });
    return r.canceled ? null : r.filePaths[0];
  });
  handle('app:openDataDir', () => shell.openPath(DATA_DIR));
  handle('app:openExternal', (url) => { if (/^https?:\/\//.test(url)) shell.openExternal(url); return true; });

  // DotB
  handle('dotb:get', (endpoint) => {
    if (!/^\/[a-z0-9\-_/?=&.%]*$/i.test(endpoint)) return { error: true, message: 'Endpoint invalide' };
    return dotbFetch('GET', endpoint);
  });
}

nativeTheme.on('updated', broadcast);

// ══════════════════════════════════════════════════════
// PAGE OPTIMISATION — « Puissance max » et retour en arrière
// ══════════════════════════════════════════════════════
const OPTIM_KEYS = ['lightMode', 'uiPriority', 'ecoRam', 'memorySaver'];
let optimBusy = false, optimSystem = null;

/** GB passe devant (interface réactive), les navigateurs derrière. Appliqué tout de suite aux profils ouverts par GB. */
function applyPriorities() {
  const ui = store.settings.uiPriority ? 'PRIORITY_ABOVE_NORMAL' : 'PRIORITY_NORMAL';
  optimize.setPriority(process.pid, ui);
  if (mainWindow && !mainWindow.isDestroyed()) optimize.setPriority(mainWindow.webContents.getOSProcessId(), ui);
  for (const [, r] of running) if (r.child && r.child.exitCode === null) optimize.setPriority(r.child.pid, store.settings.lightMode ? 'PRIORITY_BELOW_NORMAL' : 'PRIORITY_NORMAL');
}
let optimDefender = null;
async function optimStatus({ system = false } = {}) {
  if (system || !optimSystem) optimSystem = await optimize.readSystem();
  return {
    cpu: optimize.cpuPercent(), cores: os.cpus().length, cpuName: ((os.cpus()[0] || {}).model || '').trim(),
    ram: { total: os.totalmem(), free: os.freemem() }, disk: await optimize.disk(DATA_DIR),
    open: openSet.size, defender: system ? (optimDefender = await optimize.readDefender()) : optimDefender, system: optimSystem, active: !!store.optimBackup, busy: optimBusy,
  };
}
async function optimClean() {
  const isOpen = (p) => openSet.has(p.id) || launching.has(p.id) || busy.has(p.id) || (running.has(p.id) && running.get(p.id).child && running.get(p.id).child.exitCode === null);
  const byDir = new Map();
  for (const p of store.profiles) if (p.dir && !isOpen(p) && !(await portAlive(portOf(p)))) byDir.set(udir(p), p);
  const freed = await optimize.cleanCaches([...byDir.keys()], (d) => !isOpen(byDir.get(d)));
  log(`Optimisation : caches de ${byDir.size} profil(s) fermé(s) vidés (${Math.round(freed / 1048576)} Mo)`, 'success');
  return { freed, profiles: byDir.size };
}
/** Petit entretien toutes les 2 h : onglets inutiles, RAM si elle manque, priorités, réglages Windows remis s'ils ont sauté. */
async function optimAuto() {
  if (store.settings.autoOptim === false || optimBusy || openQueue.size || launching.size) return false;
  optimBusy = true;
  const avant = os.freemem();
  try {
    applyPriorities();
    await purgeAll({ auto: true });
    if (store.optimBackup) { const st = await optimize.readSystem(); if (st.supported && !(st.power && st.effects)) await optimize.applySystem(); }
    const d = await optimize.disk(DATA_DIR);
    if (d && d.free < 15 * 1073741824) await optimClean(); // sinon non : des caches à refaire font travailler l'antivirus
    const gain = Math.round((os.freemem() - avant) / 1048576);
    log(`Optimisation automatique faite${gain > 50 ? ` : ${gain} Mo de RAM rendus` : ''}`, 'success');
    return true;
  } finally { optimBusy = false; }
}
/** VPS saturé : on dit QUI consomme, et on fait l'entretien tout de suite. */
const GOURMANDS = { MsMpEng: 'l’antivirus Windows Defender', MpDefenderCoreService: 'l’antivirus Windows Defender', TiWorker: 'une mise à jour Windows', TrustedInstaller: 'une mise à jour Windows', SearchIndexer: 'la recherche Windows', brave: 'les profils', chrome: 'les profils' };
async function vpsSature(title, body) {
  if (title !== 'VPS saturé') return notify(title, body);
  const top = (await optimize.topProcesses().catch(() => []))[0];
  notify(title, body + (top && top.cpu >= 10 ? ` Le plus gourmand : ${GOURMANDS[top.name] || top.name} (${Math.round(top.cpu)} %).` : ''));
  optimAuto().catch(() => {});
}
async function optimMax() {
  if (optimBusy) return { ok: false, error: 'Optimisation déjà en cours' };
  optimBusy = true;
  try {
    const sys = await optimize.applySystem();
    // Une seule sauvegarde : un 2e clic ne doit pas écraser les vrais réglages d'origine
    if (!store.optimBackup) store.optimBackup = { system: sys.backup, settings: Object.fromEntries(OPTIM_KEYS.map((k) => [k, store.settings[k]])) };
    for (const k of OPTIM_KEYS) store.settings[k] = true;
    applyPriorities();
    save(); broadcast();
    const clean = await optimClean();
    const lowRam = os.freemem() / os.totalmem() < 0.35;
    if (lowRam) await purgeAll();
    optimSystem = await optimize.readSystem();
    log('Optimisation : puissance max activée', 'success');
    return { ok: true, system: optimSystem, freed: clean.freed, purged: lowRam, reopen: openSet.size };
  } finally { optimBusy = false; }
}
async function optimUndo() {
  const b = store.optimBackup;
  if (!b || optimBusy) return { ok: false, error: optimBusy ? 'Optimisation en cours' : 'Rien à annuler' };
  optimBusy = true;
  try {
    await optimize.restoreSystem(b.system);
    Object.assign(store.settings, b.settings);
    store.optimBackup = null;
    applyPriorities();
    optimSystem = await optimize.readSystem();
    save(); broadcast();
    log('Optimisation : réglages d’avant remis');
    return { ok: true };
  } finally { optimBusy = false; }
}

// ── Démarrage ─────────────────────────────────────────
app.whenReady().then(() => {
  log(`GB Browser ${app.getVersion()} démarré (Electron ${process.versions.electron})`);
  if (/vide-grenier, braderies et chez des particuliers/.test(store.settings.recoursTemplate || '')) { store.settings.recoursTemplate = ''; save(); } // ancien modèle, faux pour cette activité
  setupIPC();
  createWindow();
  setupTray();
  if (store.settings.uiPriority) mainWindow.webContents.once('did-finish-load', applyPriorities);
  const b = browsers.detect(store.settings.browserPath);
  if (b) log(`Navigateur : ${b.name} (${b.path})`);
  else log('Brave introuvable — installe Brave ou indique brave.exe dans Paramètres', 'error');
  poll();
  setInterval(poll, 3000);
  // Un profil après l'autre, toutes les 3 min (avant : tous en même temps chaque minute = pic de processeur)
  let checkingLogins = false;
  setInterval(async () => {
    if (checkingLogins) return;
    checkingLogins = true;
    try { for (const id of [...openSet]) if (openSet.has(id) && !busy.has(id)) await refreshVinted(id); } finally { checkingLogins = false; }
  }, 180000);
  setTimeout(ensureDotb, 3000);
  setInterval(() => scheduler().catch(() => {}), 60000);
  setTimeout(() => scheduler().catch(() => {}), 20000);
  setInterval(() => dotbWatch().catch(() => {}), 180000);
  setInterval(() => repair.tick().then(broadcast).catch(() => {}), 180000);
  setInterval(() => { menageSourcing().catch(() => {}); menageComptes().catch(() => {}); fermerApresWarm().catch(() => {}); }, 60e3);
  setInterval(() => { if (openSet.size) ramFraiche(240e3).then(() => soignerGonfle()).catch(() => {}); }, 5 * 60e3);
  setInterval(() => chercherOublies().catch(() => {}), 10 * 60e3);
  setInterval(() => majDeNuit().catch((e) => { majEnCours = false; log(`Mise à jour de nuit : ${e.message}`, 'warn'); }), 5 * 60e3);
  setTimeout(bilanMajNuit, 60e3);
  setInterval(() => { if (!enVente()) optimAuto().catch(() => {}); }, 2 * 3600e3);
  setInterval(() => gererPlace().catch((e) => log(`Place : ${e.message}`, 'warn')), 60e3);
  setInterval(() => pubWatch().catch(() => {}), 300000);
  setInterval(() => gbPush().catch(() => {}), 300000);
  setInterval(() => keepDotbFront().catch(() => {}), 300000);
  setInterval(() => raiseTick().catch(() => {}), 10 * 60e3);
  setTimeout(() => syncGbExtension().catch(() => {}), 90e3);
  setInterval(() => syncGbExtension().catch(() => {}), 30 * 60e3); // nouvelle version sur le site → installée en 30 min max
  let lastTick = 0;
  setInterval(() => { const now = Date.now(); if (now - lastTick < (now - gesteAt < 120e3 ? 1400 : 4900)) return; lastTick = now; gbCommandsTick().catch(() => {}); }, 1500); // ordres du site : bot GB, dashboard, connecteur Claude
  setTimeout(() => dotbAutoUpdate().catch(() => {}), 2 * 60e3); setInterval(() => dotbAutoUpdate().catch(() => {}), 30 * 60e3); // 2.9.52 : mise à jour auto de DotB
  // Nouvelles fenêtres ouvertes dans un profil : on leur remet l'icône Vinted
  setInterval(() => { for (const id of openSet) applyTaskbarIcon(id).catch(() => {}); }, 30000);
  setTimeout(() => gbPush().catch(() => {}), 45000);
  setInterval(() => { if (store.settings.ecoRam !== false) purgeAll({ auto: true }).catch(() => {}); }, 20 * 60e3);
  setTimeout(() => refreshRealIp().then(checkConflicts).catch(() => {}), 8000);
  // VPS saturé pendant 5 min → alerte
  { const cpu = optimize.cpuMeter(), watch = new LoadWatch((t, b) => vpsSature(t, b).catch(() => {})); cpu();
    const ramPct = () => Math.round(100 * (1 - os.freemem() / os.totalmem()));
    // au démarrage, GB et les profils se lancent : ce pic n'a pas de sens. On mesure une fois calmé, avant le premier envoi (45 s).
    setTimeout(() => { cpu(); setTimeout(() => { lastLoad = { cpu: cpu(), ram: ramPct() }; }, 10000); }, 30000);
    setInterval(() => { lastLoad = { cpu: cpu(), ram: ramPct() }; watch.sample(lastLoad.cpu, lastLoad.ram); history.add(lastLoad.cpu, lastLoad.ram, openSet.size); }, 60e3); }
  setupUpdater();
  applyAutoStart();
  // 2.9.23 (25/11, Raphaël) : à CHAQUE lancement (démarrage Windows, mise à jour, relance à la main) — profil Sourcing tout de suite,
  // puis les comptes Vinted qui étaient ouverts (avant : seulement au démarrage de Windows → comptes fermés après chaque mise à jour)
  setTimeout(() => reopenAfterBoot().catch(() => {}), 15000);
  setTimeout(() => dotbWatch().catch(() => {}), 30000);
  setTimeout(() => updateWebstoreExtensions(false), 15000);
});

app.on('second-instance', () => {
  showMain();
});
app.on('activate', showMain); // Mac : clic sur l'icône du Dock

app.on('window-all-closed', () => {
  for (const [, r] of running) if (r.relay) r.relay.stop();
  winicon.stop();
  app.quit();
});

process.on('uncaughtException', (err) => log(`ERREUR : ${err.stack || err.message}`, 'error'));
process.on('unhandledRejection', (r) => log(`Promesse rejetée : ${r}`, 'error'));
