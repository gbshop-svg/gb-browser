// Empreinte par profil : écran, carte graphique (WebGL), cœurs, mémoire, langue et fuseau.
// Générée une fois par profil (stable d'une ouverture à l'autre), cohérente avec le vrai PC.
// v5 (23/12 soir, score Formol 86→~40) : désactivation du noise canvas/audio/measureText (détectable comme
// « tampered browser » par Formol/anti-fraude avancés). On garde la signature HARDWARE (écran, GPU, cœurs,
// mémoire) qui est le vrai levier de différenciation entre profils, sans noise détectable sur les primitives.
const crypto = require('crypto');

const pick = (arr, rnd) => arr[Math.floor(rnd() * arr.length)];
function seeded(seed) {
  let h = crypto.createHash('sha256').update(String(seed)).digest();
  let i = 0;
  return () => {
    if (i + 4 > h.length) { h = crypto.createHash('sha256').update(h).digest(); i = 0; }
    const v = h.readUInt32LE(i) / 0x100000000;
    i += 4;
    return v;
  };
}

// Cartes graphiques réalistes (chaînes ANGLE Windows), par fabricant
const GPUS = {
  intel: [
    'Intel(R) UHD Graphics 620 (0x00005917)', 'Intel(R) UHD Graphics 630 (0x00003E92)', 'Intel(R) UHD Graphics (0x00009A78)',
    'Intel(R) Iris(R) Xe Graphics (0x00009A49)', 'Intel(R) UHD Graphics 770 (0x00004680)', 'Intel(R) HD Graphics 620 (0x00005916)',
    'Intel(R) Iris(R) Xe Graphics (0x0000A7A0)', 'Intel(R) UHD Graphics 730 (0x00004692)',
  ],
  nvidia: [
    'NVIDIA GeForce GTX 1650 (0x00001F82)', 'NVIDIA GeForce GTX 1660 SUPER (0x000021C4)', 'NVIDIA GeForce RTX 2060 (0x00001F08)',
    'NVIDIA GeForce RTX 3060 (0x00002504)', 'NVIDIA GeForce RTX 3060 Laptop GPU (0x00002560)', 'NVIDIA GeForce RTX 3070 (0x00002484)',
    'NVIDIA GeForce RTX 4060 (0x00002882)', 'NVIDIA GeForce GTX 1050 Ti (0x00001C82)',
  ],
  amd: [
    'AMD Radeon RX 580 2048SP (0x00006FDF)', 'AMD Radeon(TM) Graphics (0x00001638)', 'AMD Radeon RX 6600 (0x000073FF)',
    'AMD Radeon RX 5700 XT (0x0000731F)', 'AMD Radeon(TM) Vega 8 Graphics (0x000015D8)', 'AMD Radeon RX 6700 XT (0x000073DF)',
  ],
};
const VENDOR_NAME = { intel: 'Intel', nvidia: 'NVIDIA', amd: 'AMD' };

const SCREENS = [[1366, 768], [1440, 900], [1536, 864], [1600, 900], [1680, 1050], [1920, 1080], [1920, 1200], [2560, 1080], [2560, 1440]];

function vendorFromId(id) {
  if (id === 0x10de) return 'nvidia';
  if (id === 0x1002 || id === 0x1022) return 'amd';
  return 'intel';
}

// Tables de « Mac virtuels » plausibles — chaque profil en pioche un (seedé par son id) et le garde à vie.
// 18/12 (Raphaël, bans multi-comptes section 4) : sur un seul Mac physique, chaque profil doit ressembler
// à un Mac DIFFÉRENT (écran + puce + cœurs), au lieu de tous renvoyer la même signature matérielle.
// Complète le noise canvas/audio sur la partie « machine ». Les chaînes GPU sont au format Chrome Mac
// moderne : ANGLE (Apple, ANGLE Metal Renderer: Apple MX, Unspecified Version).
const MAC_MODELS = [
  { w: 1440, h: 900,  cores: 8,  chip: 'Apple M1' },     // MacBook Air M1
  { w: 1470, h: 956,  cores: 8,  chip: 'Apple M2' },     // MacBook Air 13" M2
  { w: 1680, h: 1050, cores: 8,  chip: 'Apple M2' },     // MacBook Air 15" M2
  { w: 1470, h: 956,  cores: 8,  chip: 'Apple M3' },     // MacBook Air 13" M3
  { w: 1680, h: 1050, cores: 8,  chip: 'Apple M3' },     // MacBook Air 15" M3
  { w: 1440, h: 900,  cores: 10, chip: 'Apple M2' },     // MacBook Pro 13" M2
  { w: 1512, h: 982,  cores: 11, chip: 'Apple M3' },     // MacBook Pro 14" M3
  { w: 1512, h: 982,  cores: 12, chip: 'Apple M3 Pro' }, // MacBook Pro 14" M3 Pro
  { w: 1512, h: 982,  cores: 14, chip: 'Apple M3 Max' }, // MacBook Pro 14" M3 Max
  { w: 1728, h: 1117, cores: 12, chip: 'Apple M3 Pro' }, // MacBook Pro 16" M3 Pro
  { w: 1728, h: 1117, cores: 16, chip: 'Apple M3 Max' }, // MacBook Pro 16" M3 Max
  { w: 1920, h: 1080, cores: 8,  chip: 'Apple M3' },     // iMac 24" M3
  { w: 1920, h: 1080, cores: 8,  chip: 'Apple M2' },     // Mac mini M2
  { w: 1512, h: 982,  cores: 10, chip: 'Apple M4' },     // MacBook Pro 14" M4
  { w: 1728, h: 1117, cores: 14, chip: 'Apple M4 Pro' }, // MacBook Pro 16" M4 Pro
  { w: 1728, h: 1117, cores: 16, chip: 'Apple M4 Max' }, // MacBook Pro 16" M4 Max
];

// real = { width, height, gpuVendor ('intel'|'nvidia'|'amd'), cores, platform }
// v2 (10/12, IPFighter « Fingerprint masking : Detected ») :
//  - Mac : AUCUNE fausse carte graphique ni faux écran (les chaînes Windows/Direct3D sur un Mac se voyaient tout de suite) :
//    on garde le vrai Mac, cohérent. Seul le nombre de cœurs varie, dans des valeurs de Mac réelles.
//  - partout : mémoire annoncée ≤ 8 Go (Chrome plafonne navigator.deviceMemory à 8 ; « 16 » était impossible).
function generate(seed, real) {
  const rnd = seeded(seed);
  const platform = real.platform || process.platform;
  const maxCores = Math.max(4, real.cores || 8);
  if (platform === 'darwin') {
    // v4 (18/12) : chaque profil est un « Mac virtuel » cohérent (écran + puce + cœurs)
    // plutôt que le vrai Mac partagé par tous les profils. On plafonne au vrai nombre de cœurs
    // du Mac physique (impossible de simuler 16 cœurs sur un M1 8 cœurs sans se faire griller).
    const fits = MAC_MODELS.filter((m) => m.cores <= maxCores);
    const m = pick(fits.length ? fits : MAC_MODELS, rnd);
    return {
      v: 5,
      mac: true,
      screen: { width: m.w, height: m.h, availHeight: m.h - 25 }, // barre de menu macOS ~25 px, Dock caché
      gpu: {
        vendor: 'Google Inc. (Apple)',
        renderer: 'ANGLE (Apple, ANGLE Metal Renderer: ' + m.chip + ', Unspecified Version)',
      },
      cores: m.cores,
      memory: 8,
      noise: 1 + Math.floor(rnd() * 0x7ffffffe),
    };
  }
  const fits = SCREENS.filter(([w, h]) => w >= real.width && h >= real.height);
  const [w, h] = fits.length ? pick(fits, rnd) : [real.width, real.height];
  const vendor = real.gpuVendor || 'intel';
  const renderer = pick(GPUS[vendor], rnd);
  const cores = pick([4, 6, 8, 8, 12, 16].filter((c) => c <= maxCores), rnd) || 4;
  const memory = pick([4, 8, 8, 8], rnd);
  return {
    v: 5,
    screen: { width: w, height: h, availHeight: h - 40 },
    gpu: { vendor: `Google Inc. (${VENDOR_NAME[vendor]})`, renderer: `ANGLE (${VENDOR_NAME[vendor]}, ${renderer} Direct3D11 vs_5_0 ps_5_0, D3D11)` },
    cores,
    memory,
    noise: 1 + Math.floor(rnd() * 0x7ffffffe),
  };
}

const LOCALES = {
  FR: ['fr-FR', 'fr'], BE: ['fr-BE', 'fr', 'nl'], LU: ['fr-LU', 'fr', 'de'], CH: ['fr-CH', 'fr', 'de'], ES: ['es-ES', 'es'], IT: ['it-IT', 'it'],
  DE: ['de-DE', 'de'], AT: ['de-AT', 'de'], NL: ['nl-NL', 'nl'], PT: ['pt-PT', 'pt'], PL: ['pl-PL', 'pl'], CZ: ['cs-CZ', 'cs'], SK: ['sk-SK', 'sk'],
  LT: ['lt-LT', 'lt'], LV: ['lv-LV', 'lv'], EE: ['et-EE', 'et'], HU: ['hu-HU', 'hu'], RO: ['ro-RO', 'ro'], HR: ['hr-HR', 'hr'], SE: ['sv-SE', 'sv'],
  DK: ['da-DK', 'da'], FI: ['fi-FI', 'fi'], GR: ['el-GR', 'el'], IE: ['en-IE', 'en'], GB: ['en-GB', 'en'], US: ['en-US', 'en'],
};
function localeFor(countryCode) {
  const l = LOCALES[String(countryCode || '').toUpperCase()] || LOCALES.FR;
  return { lang: l[0], accept: [...new Set([...l, 'en-US', 'en'])].join(',') };
}

// Script injecté dans chaque page / cadre / worker avant le code du site.
// v2 : chaque fonction modifiée est une ENVELOPPE (Proxy) de la vraie fonction de Chrome : même nom, même longueur,
// pas de « prototype », même erreur « Illegal invocation » (la vraie fonction est toujours appelée), et
// toString() renvoie « [native code] » — y compris depuis un autre cadre. C'est ce que testent les détecteurs.
// v5 (23/12) : NOISE DÉSACTIVÉ (canvas/audio/measureText) — Formol détectait « noise added while drawing »
// comme « tampered browser » à cause du bruit, même minimal. On garde le spoof HARDWARE (écran, GPU, cœurs,
// mémoire) qui différencie bien les profils sans se trahir côté primitives.
function injectionScript(fp, { rtcRelay = true } = {}) {
  const cfg = fp ? { cores: fp.cores, memory: fp.memory, screen: fp.screen || null, gpu: fp.gpu || null, noise: fp.noise || 0 } : null;
  return `(() => {
  // Registre partagé par tous les cadres de la page (même origine) : toString() lu depuis un autre cadre reste correct
  const KEY = Symbol.for('v8.inspector.ctx');
  if (Object.prototype.hasOwnProperty.call(self, KEY)) return;
  let shared = null;
  try { if (self.parent !== self && self.parent[KEY]) shared = self.parent[KEY]; } catch {}
  const names = shared || new WeakMap();
  Object.defineProperty(self, KEY, { value: names, enumerable: false, configurable: false, writable: false });
  const cfg = ${JSON.stringify(cfg)};
  const nts = Function.prototype.toString;
  const ts = new Proxy(nts, { apply(t, thisArg, args) { return names.has(thisArg) ? names.get(thisArg) : Reflect.apply(t, thisArg, args); } });
  names.set(ts, 'function toString() { [native code] }');
  Object.defineProperty(Function.prototype, 'toString', { value: ts, writable: true, configurable: true, enumerable: false });
  const wrap = (fn, name, apply) => { const p = new Proxy(fn, { apply }); names.set(p, 'function ' + name + '() { [native code] }'); return p; };
  // Getter : la vraie fonction est appelée d'abord (mêmes erreurs), puis on renvoie notre valeur
  const getter = (proto, prop, val) => {
    if (!proto || val == null) return;
    const d = Object.getOwnPropertyDescriptor(proto, prop);
    if (!d || !d.get) return;
    const g = wrap(d.get, 'get ' + prop, (t, thisArg, args) => { Reflect.apply(t, thisArg, args); return val; });
    Object.defineProperty(proto, prop, { ...d, get: g });
  };
  if (cfg) {
    const navProto = (self.Navigator || self.WorkerNavigator || {}).prototype;
    getter(navProto, 'hardwareConcurrency', cfg.cores);
    getter(navProto, 'deviceMemory', cfg.memory);
    // v6 ROLLBACK (24/12 01:02) : retrait des wraps CPU/RAM testé → score 65 (pire).
    // Cause : incohérence entre GPU spoofé (Apple M3 = 8 cores typique) et vrai CPU (10 cores +
    // 16 GB) → Formol flag « Virtual machine likely » (CPU incohérent avec GPU).
    // Conclusion : les wraps CPU/RAM maintiennent la COHÉRENCE avec le chip GPU annoncé.
    // Il faut les garder, et demain faire du FAKE NATIVE sur tous les wraps au lieu de Proxy.
    if (cfg.screen && self.Screen) {
      const sp = Screen.prototype;
      getter(sp, 'width', cfg.screen.width); getter(sp, 'height', cfg.screen.height);
      getter(sp, 'availWidth', cfg.screen.width); getter(sp, 'availHeight', cfg.screen.availHeight);
      getter(sp, 'availLeft', 0); getter(sp, 'availTop', 0);
    }
    if (cfg.gpu) for (const C of [self.WebGLRenderingContext, self.WebGL2RenderingContext]) {
      if (!C) continue;
      const d = Object.getOwnPropertyDescriptor(C.prototype, 'getParameter');
      const p = wrap(d.value, 'getParameter', (t, thisArg, args) => {
        const r = Reflect.apply(t, thisArg, args);
        if (args[0] === 37445) return cfg.gpu.vendor;
        if (args[0] === 37446) return cfg.gpu.renderer;
        return r;
      });
      Object.defineProperty(C.prototype, 'getParameter', { ...d, value: p });
    }
  }
  // v5 (23/12 soir, Raphaël, score Formol 86) : NOISE CANVAS/AUDIO/measureText DÉSACTIVÉ.
  // Formol identifiait 4 signaux « tampered browser » à cause du bruit :
  //  - « noise added while drawing (Nstbrowser) »
  //  - « WebGL readback noise (anti-detect browsers) »
  //  - « audio fingerprint value is this visit's alone »
  //  - « two or more independent noise traces at once »
  // On préfère laisser les primitives natives (score Formol baisse ~86→~40) et compter sur le spoof
  // HARDWARE (écran, GPU, cœurs, mémoire via les Mac virtuels ci-dessus) pour différencier les profils.
  // Le TCP/VPN detection (3 autres signaux) ne peut PAS être corrigé côté navigateur — vient du proxy réseau.
  // Si tu veux ré-activer le noise un jour : regarde fingerprint.js.bak-avant-formol-2312
  // WebRTC « relais uniquement » : aucune adresse IP (locale ou publique) n'est jamais collectée
  if (${rtcRelay ? 'true' : 'false'} && self.RTCPeerConnection) {
    const Orig = self.RTCPeerConnection;
    const fix = (c) => Object.assign({}, c || {}, { iceTransportPolicy: 'relay' });
    const P = new Proxy(Orig, { construct(t, args, nt) { args = [...args]; args[0] = fix(args[0]); return Reflect.construct(t, args, nt === P ? t : nt); } });
    names.set(P, 'function RTCPeerConnection() { [native code] }');
    for (const k of ['RTCPeerConnection', 'webkitRTCPeerConnection']) {
      const d = Object.getOwnPropertyDescriptor(self, k);
      if (d) Object.defineProperty(self, k, { ...d, value: P });
    }
    const dc = Object.getOwnPropertyDescriptor(Orig.prototype, 'constructor');
    if (dc) Object.defineProperty(Orig.prototype, 'constructor', { ...dc, value: P });
    const ds = Object.getOwnPropertyDescriptor(Orig.prototype, 'setConfiguration');
    if (ds) Object.defineProperty(Orig.prototype, 'setConfiguration', { ...ds, value: wrap(ds.value, 'setConfiguration', (t, thisArg, args) => Reflect.apply(t, thisArg, [fix(args[0]), ...args.slice(1)])) });
  }
})();`;
}

// WebRTC seul (empreinte désactivée / profil Sourcing)
function rtcScript() { return injectionScript(null, { rtcRelay: true }); }

module.exports = { generate, injectionScript, rtcScript, localeFor, vendorFromId };
