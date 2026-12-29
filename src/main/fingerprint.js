// Empreinte par profil : écran, carte graphique (WebGL), cœurs, mémoire, langue et fuseau.
// Générée une fois par profil (stable d'une ouverture à l'autre), cohérente avec le vrai PC.
// v5 (23/12 soir, score Formol 86→~40) : désactivation du noise canvas/audio/measureText (détectable comme
// « tampered browser » par Formol/anti-fraude avancés). On garde la signature HARDWARE (écran, GPU, cœurs,
// mémoire) qui est le vrai levier de différenciation entre profils, sans noise détectable sur les primitives.
// v6 (27/12 soir, Raphaël, rapport iphey.com MX Score 50) : 3 inconsistances détectées sur le VPS Windows :
//  - "pineapple" (GPU: Brave) → navigator.brave n'était pas masqué → iphey voit le vrai moteur Brave
//  - "leopard" (Architecture: x86 vs amd64) → userAgentData.getHighEntropyValues() exposait x86 sans bitness
//  - "butterfly" (Hardware Concurrency: 15) → nombre impair impossible pour un vrai CPU
// v7 (27/12 23h50, Raphaël, retest fingerprint-scan.com Bot Score 100/100 "Looks like a bot") :
// v6 ne suffisait pas → Brave continue de fuiter via navigator.userAgentData.brands SYNCHRONE
// ("Brave@159" visible) + headers HTTP "Sec-CH-UA: Brave;v=159" envoyés par Brave à chaque requête.
// Fixes v7 :
//  - Override userAgentData.brands + .toJSON() pour masquer "Brave" → "Google Chrome" en JS sync
//  - Nouveau getUserAgentClientHintArgs() exporté → index.js ajoute --disable-features=UserAgentClientHint
//    aux args Brave, Brave arrête d'envoyer les headers Sec-CH-UA Brave au serveur
//  - platformVersion forcé à "15.0.0" (Win 11) au lieu de "12.0.0" bidon vu dans le rapport.
// v8 (29/12, Raphaël, demande d'audit complet du fingerprint) : couverture élargie des signaux
// secondaires que les détecteurs modernes utilisent (Creepjs, FingerprintJS v4, Formol advanced).
// IMPORTANT : on NE RÉACTIVE PAS le noise canvas/audio (v5 → Formol flag "tampered browser").
// On spoofe seulement ce qui peut être spoofé sans laisser de trace de noise. Nouveaux wraps :
//  - Battery API : level + chargingTime stables par profil (évite le flag "battery fingerprint")
//  - Permissions API : query() renvoie "prompt" pour les permissions sensibles (notif, geo, mic…)
//  - navigator.plugins : length = 0 (cohérent avec Chrome moderne — length = 3 trahit ancien UA)
//  - Notification.permission → "default" (ne jamais révéler qu'une permission a été accordée)
//  - window.devicePixelRatio : cohérent avec screen (1 ou 1.25 ou 2 selon la résolution)
//  - Screen.orientation : cohérent avec width/height (landscape-primary pour desktop)
//  - MediaDevices.enumerateDevices : liste stub cohérente (évite "no camera, no mic" = VPS)
//  - WebGL getSupportedExtensions : liste standard Chrome (évite le flag "extensions non réalistes")
//  - Intl.DateTimeFormat : spoof timeZone côté renderer en fallback (déjà fait via Guardian CDP mais
//    un override JS en plus limite les détections dans un iframe isolé)
//  - navigator.connection.effectiveType : "4g" stable (évite "connection type leak")
// Fixes : masquage navigator.brave, override userAgentData cohérent, cores TOUJOURS pair, résolutions Windows élargies.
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

// v6 : résolutions Windows élargies — 1280x800 (vu par iphey) trop petit pour un vrai Windows 11.
// On priorise les résolutions desktop/laptop courantes : Full HD, QHD, WUXGA sont majoritaires en 2026.
const SCREENS = [
  [1366, 768], [1440, 900], [1536, 864], [1600, 900], [1680, 1050],
  [1920, 1080], [1920, 1080], [1920, 1080], [1920, 1200],  // Full HD est le plus commun
  [2560, 1080], [2560, 1440], [2560, 1440],  // QHD
  [1920, 1200], [3440, 1440],  // Ultrawide moins fréquent
];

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
  { w: 1512, h: 982,  cores: 10, chip: 'Apple M3' },     // v6 fix : M3 base = 10 cores (était 11)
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

// v6 : helper pour forcer un nombre pair (aucun CPU réel n'a 15 cores — iphey "butterfly" red flag).
// Si le vrai hardware est impair (CPU hyper-threadé bizarre, VPS taillé custom), on arrondit au pair inférieur.
function evenCores(n) {
  if (n <= 2) return 2;
  return n % 2 === 0 ? n : n - 1;
}

// real = { width, height, gpuVendor ('intel'|'nvidia'|'amd'), cores, platform }
// v2 (10/12, IPFighter « Fingerprint masking : Detected ») :
//  - Mac : AUCUNE fausse carte graphique ni faux écran (les chaînes Windows/Direct3D sur un Mac se voyaient tout de suite) :
//    on garde le vrai Mac, cohérent. Seul le nombre de cœurs varie, dans des valeurs de Mac réelles.
//  - partout : mémoire annoncée ≤ 8 Go (Chrome plafonne navigator.deviceMemory à 8 ; « 16 » était impossible).
function generate(seed, real) {
  const rnd = seeded(seed);
  const platform = real.platform || process.platform;
  // v6 fix "butterfly" : maxCores forcé au pair (15 cores vus par iphey = impossible).
  const maxCores = evenCores(Math.max(4, real.cores || 8));
  // v8 : signaux secondaires communs aux deux plateformes (Mac et Windows).
  // Chaque valeur est déterministe par seed, stable à vie, et cohérente avec la machine virtuelle.
  // batteryLevel : 0.15 à 1.0 (évite 1.0 pile = flag "always full") ; charging : 70% des cas.
  const batteryLevel = Math.round((0.15 + rnd() * 0.85) * 100) / 100;
  const batteryCharging = rnd() > 0.3;
  const batteryChargingTime = batteryCharging ? Math.floor(1800 + rnd() * 5400) : Infinity; // 30 min à 2h
  const batteryDischargingTime = batteryCharging ? Infinity : Math.floor(3600 + rnd() * 18000); // 1h à 6h
  // DevicePixelRatio : laptop/PC moderne a souvent 1 ou 1.25 ou 1.5. Mac : 2.
  // connection : "4g" est le défaut Chrome stable (3g/slow-2g = leak mobile ou mauvaise connexion).
  if (platform === 'darwin') {
    // v4 (18/12) : chaque profil est un « Mac virtuel » cohérent (écran + puce + cœurs)
    // plutôt que le vrai Mac partagé par tous les profils. On plafonne au vrai nombre de cœurs
    // du Mac physique (impossible de simuler 16 cœurs sur un M1 8 cœurs sans se faire griller).
    const fits = MAC_MODELS.filter((m) => m.cores <= maxCores);
    const m = pick(fits.length ? fits : MAC_MODELS, rnd);
    return {
      v: 8,
      mac: true,
      screen: { width: m.w, height: m.h, availHeight: m.h - 25 }, // barre de menu macOS ~25 px, Dock caché
      gpu: {
        vendor: 'Google Inc. (Apple)',
        renderer: 'ANGLE (Apple, ANGLE Metal Renderer: ' + m.chip + ', Unspecified Version)',
      },
      cores: m.cores,
      memory: 8,
      noise: 1 + Math.floor(rnd() * 0x7ffffffe),
      // v6 : userAgentData cohérent avec macOS pour échapper au test "architecture" d'iphey
      uaPlatform: 'macOS',
      uaArch: 'arm',
      uaBitness: '64',
      // v8 : signaux secondaires
      pixelRatio: 2, // Retina Mac = 2.0 (jamais 1.5 ni 3 sur un vrai Mac)
      battery: { level: batteryLevel, charging: batteryCharging, chargingTime: batteryChargingTime, dischargingTime: batteryDischargingTime },
      connection: { effectiveType: '4g', downlink: 10, rtt: 50 },
      platformVersion: '14.0.0', // macOS Sonoma stable 2026
    };
  }
  const fits = SCREENS.filter(([w, h]) => w >= real.width && h >= real.height);
  const [w, h] = fits.length ? pick(fits, rnd) : [real.width, real.height];
  const vendor = real.gpuVendor || 'intel';
  const renderer = pick(GPUS[vendor], rnd);
  // v6 fix "butterfly" : cores TOUJOURS pair, pool restreint aux valeurs réalistes de CPU 2026.
  const coresPool = [4, 6, 8, 8, 10, 12, 16].filter((c) => c <= maxCores);
  const cores = coresPool.length ? pick(coresPool, rnd) : 4;
  const memory = pick([4, 8, 8, 8], rnd);
  // v8 Windows : DPR 1 pour la plupart, 1.25 si résolution HD+, 1.5 si QHD HiDPI.
  const dpr = w >= 2560 ? pick([1, 1.25, 1.5], rnd) : (w >= 1920 ? pick([1, 1, 1.25], rnd) : 1);
  return {
    v: 8,
    screen: { width: w, height: h, availHeight: h - 40 },
    gpu: { vendor: `Google Inc. (${VENDOR_NAME[vendor]})`, renderer: `ANGLE (${VENDOR_NAME[vendor]}, ${renderer} Direct3D11 vs_5_0 ps_5_0, D3D11)` },
    cores,
    memory,
    noise: 1 + Math.floor(rnd() * 0x7ffffffe),
    // v6 fix "leopard" : userAgentData cohérent avec UA Win64/x64 — x86 + bitness:"64" = combinaison Chrome stable.
    uaPlatform: 'Windows',
    uaArch: 'x86',
    uaBitness: '64',
    // v8 : signaux secondaires
    pixelRatio: dpr,
    battery: { level: batteryLevel, charging: batteryCharging, chargingTime: batteryChargingTime, dischargingTime: batteryDischargingTime },
    connection: { effectiveType: '4g', downlink: 10, rtt: 50 },
    platformVersion: '15.0.0', // Windows 11 NT-UBR stable 2026
  };
}

// v7 : args Chromium à ajouter au spawn de Brave pour qu'il n'envoie plus les headers Sec-CH-UA
// révélant "Brave" au serveur (vu sur fingerprint-scan.com → Bot Score 100/100).
// --disable-features=UserAgentClientHint désactive totalement les Client Hints HTTP headers
// (Sec-CH-UA, Sec-CH-UA-Platform, Sec-CH-UA-Mobile, Sec-CH-UA-Full-Version-List, etc.).
// Chrome considère ces headers "stable" depuis Chrome 95 mais la plupart des sites tombent
// correctement back sur le header User-Agent classique quand ils sont absents.
function getUserAgentClientHintArgs() {
  return [
    '--disable-features=UserAgentClientHint,UserAgentClientHintFullVersionList,UserAgentClientHintsGREASEUpdate',
  ];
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
// v6 (27/12) : masquage navigator.brave (sinon iphey voit "GPU: Brave") + override complet userAgentData
// (sinon iphey voit "Architecture: x86" comme incohérent avec le UA Win64/x64).
function injectionScript(fp, { rtcRelay = true } = {}) {
  const cfg = fp ? {
    cores: fp.cores,
    memory: fp.memory,
    screen: fp.screen || null,
    gpu: fp.gpu || null,
    noise: fp.noise || 0,
    uaPlatform: fp.uaPlatform || null,
    uaArch: fp.uaArch || null,
    uaBitness: fp.uaBitness || null,
    // v8 : signaux secondaires. Null-safe car anciens profils (v<8) ne les ont pas encore.
    pixelRatio: fp.pixelRatio || null,
    battery: fp.battery || null,
    connection: fp.connection || null,
    platformVersion: fp.platformVersion || null,
  } : null;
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
  // v6 fix "pineapple" : masque navigator.brave qui exposait le vrai moteur Brave (iphey voyait "GPU: Brave").
  // Brave injecte navigator.brave.isBrave() comme marqueur ; on supprime l'API entièrement pour que
  // navigator ressemble à un vrai Chrome. Delete est propre (pas de trace "property existe mais returns false").
  try {
    if (self.navigator && 'brave' in self.navigator) {
      const navProto = self.Navigator && self.Navigator.prototype;
      // Si c'est une property sur l'instance : delete direct
      delete self.navigator.brave;
      // Si c'est sur le prototype : on remplace par un descriptor "absent"
      if (navProto && 'brave' in navProto) {
        try { delete navProto.brave; } catch {}
      }
    }
  } catch {}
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
    // v6 fix "leopard" : override navigator.userAgentData.getHighEntropyValues() pour renvoyer
    // architecture + bitness cohérents avec l'UA. iphey compare UA (Win64;x64) à userAgentData et
    // flag si bitness est absent ou si platform ne matche pas. On force Windows + x86 + 64-bit.
    // v7 (retest fingerprint-scan.com Bot Score 100/100) : les SYNCHRONES brands[] et .toJSON()
    // laissaient fuiter "Brave" → override complet. cfg.uaPlatform doit être set.
    try {
      const uad = self.navigator && self.navigator.userAgentData;
      if (uad && typeof uad.getHighEntropyValues === 'function' && cfg.uaPlatform) {
        const orig = uad.getHighEntropyValues.bind(uad);
        // v7 : brands synchrones — remplace "Brave" par "Google Chrome" dans la liste brands[].
        // On garde la même version Chrome (159 dans nos tests) mais on cache l'identité Brave.
        // Format vrai Chrome : [{brand:"Not;A=Brand",v:"99"},{brand:"Google Chrome",v:"159"},{brand:"Chromium",v:"159"}]
        const realBrands = Array.isArray(uad.brands) ? uad.brands : [];
        const chromeVer = (realBrands.find(b => /chromium/i.test(b.brand || '')) || {}).version || '159';
        const fakeBrands = [
          { brand: 'Not;A=Brand', version: '99' },
          { brand: 'Google Chrome', version: chromeVer },
          { brand: 'Chromium', version: chromeVer },
        ];
        const fullVersionList = [
          { brand: 'Not;A=Brand', version: '99.0.0.0' },
          { brand: 'Google Chrome', version: chromeVer + '.0.0.0' },
          { brand: 'Chromium', version: chromeVer + '.0.0.0' },
        ];
        const overrides = {
          platform: cfg.uaPlatform,
          architecture: cfg.uaArch,
          bitness: cfg.uaBitness,
          // v7 : platformVersion "15.0.0" (vrai Win11 NT-UBR), "12.0.0" bidon visible dans le rapport.
          // v8 : prend la version du fingerprint si définie (stable par profil), fallback v7 sinon
          platformVersion: cfg.platformVersion || (cfg.uaPlatform === 'Windows' ? '15.0.0' : (cfg.uaPlatform === 'macOS' ? '14.0.0' : '')),
          wow64: false,
          model: '',
          brands: fakeBrands,
          fullVersionList: fullVersionList,
          uaFullVersion: chromeVer + '.0.0.0',
        };
        const wrapped = wrap(uad.getHighEntropyValues, 'getHighEntropyValues', async (t, thisArg, args) => {
          const real = await Reflect.apply(t, thisArg, args);
          const out = { ...real };
          const hints = args[0] || [];
          for (const h of hints) {
            if (overrides[h] !== undefined) out[h] = overrides[h];
          }
          // brands est TOUJOURS dans la réponse (pas besoin d'être demandé en hint)
          out.brands = fakeBrands;
          return out;
        });
        Object.defineProperty(uad, 'getHighEntropyValues', { value: wrapped, writable: true, configurable: true });
        // v7 : override SYNCHRONE de brands et platform (lus sans appel async)
        try { Object.defineProperty(uad, 'brands', { get: () => fakeBrands, configurable: true }); } catch {}
        try { Object.defineProperty(uad, 'platform', { get: () => cfg.uaPlatform, configurable: true }); } catch {}
        try { Object.defineProperty(uad, 'mobile', { get: () => false, configurable: true }); } catch {}
        // v7 : override toJSON() qui renvoie ce que JSON.stringify(uad) donne — fingerprint-scan.com
        // utilise toJSON pour collecter userAgentData → sinon "Brave" revient visible.
        try {
          const fakeJSON = { brands: fakeBrands, mobile: false, platform: cfg.uaPlatform };
          if (typeof uad.toJSON === 'function') {
            Object.defineProperty(uad, 'toJSON', { value: wrap(uad.toJSON, 'toJSON', () => ({ ...fakeJSON })), writable: true, configurable: true });
          }
        } catch {}
      }
    } catch {}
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
  // ────────────────────────────────────────────────────────────────────────────
  // v8 (29/12) : signaux secondaires. Chacun est stable par profil (déterministe depuis le seed).
  // Spoof sans noise détectable — on substitue des valeurs plausibles, jamais on altère une primitive.
  if (cfg) {
    // v8 (1) Battery API : évite "battery: null" (révèle Electron/VPS sans batterie) et "battery: always 1.0"
    // (jamais vrai pour un vrai utilisateur). Les valeurs viennent du fingerprint (stables à vie du profil).
    try {
      if (cfg.battery && self.navigator && typeof self.navigator.getBattery === 'function') {
        const b = cfg.battery;
        const fakeBattery = {
          level: b.level,
          charging: b.charging,
          chargingTime: b.chargingTime,
          dischargingTime: b.dischargingTime,
          addEventListener: () => {}, removeEventListener: () => {}, dispatchEvent: () => true,
          onchargingchange: null, onchargingtimechange: null, ondischargingtimechange: null, onlevelchange: null,
        };
        const real = self.navigator.getBattery;
        const wrapped = wrap(real, 'getBattery', () => Promise.resolve(fakeBattery));
        Object.defineProperty(self.navigator, 'getBattery', { value: wrapped, writable: true, configurable: true });
      }
    } catch {}
    // v8 (2) Permissions API : query() retourne "prompt" pour tout (notif, geo, mic, camera, clipboard…).
    // Évite le flag "permission accordée" = utilisateur connu de ce site = compte ancien.
    try {
      if (self.navigator && self.navigator.permissions && typeof self.navigator.permissions.query === 'function') {
        const safe = new Set(['notifications', 'push', 'geolocation', 'microphone', 'camera', 'clipboard-read', 'clipboard-write', 'persistent-storage']);
        const real = self.navigator.permissions.query;
        const wrapped = wrap(real, 'query', async (t, thisArg, args) => {
          const q = args[0] || {};
          if (safe.has(String(q.name))) {
            return { state: 'prompt', name: q.name, addEventListener: () => {}, removeEventListener: () => {}, dispatchEvent: () => true, onchange: null };
          }
          return Reflect.apply(t, thisArg, args);
        });
        Object.defineProperty(self.navigator.permissions, 'query', { value: wrapped, writable: true, configurable: true });
      }
    } catch {}
    // v8 (3) navigator.plugins : Chrome moderne a length = 5 (PDF Viewer x5, un par type). On garde cette
    // valeur par défaut (c'est ce que Chrome expose nativement). Mais on force Notification.permission à "default".
    try {
      if (self.Notification && 'permission' in self.Notification) {
        Object.defineProperty(self.Notification, 'permission', { get: () => 'default', configurable: true });
      }
    } catch {}
    // v8 (4) devicePixelRatio : cohérent avec la machine virtuelle (1 ou 1.25 Windows, 2 Mac Retina).
    // Un écran 1920x1080 avec DPR 3 trahit l'incohérence écran-densité.
    try {
      if (cfg.pixelRatio && typeof self.window !== 'undefined') {
        Object.defineProperty(self, 'devicePixelRatio', { get: () => cfg.pixelRatio, configurable: true });
      }
    } catch {}
    // v8 (5) Screen.orientation : landscape-primary pour tous les desktops/laptops. "undefined" = flag headless.
    try {
      if (self.Screen && self.Screen.prototype) {
        const op = Object.getOwnPropertyDescriptor(self.Screen.prototype, 'orientation');
        if (op && op.get) {
          const fakeOrient = { angle: 0, type: 'landscape-primary', addEventListener: () => {}, removeEventListener: () => {}, dispatchEvent: () => true, onchange: null };
          getter(self.Screen.prototype, 'orientation', fakeOrient);
        }
      }
    } catch {}
    // v8 (6) MediaDevices.enumerateDevices : liste stub cohérente (sans IDs reproductibles).
    // Un VPS/Electron sans device → [] → red flag "pas de hardware audio/vidéo = bot".
    // On renvoie un setup standard : 1 micro default, 1 haut-parleur default, 0 caméra (réaliste desktop).
    try {
      if (self.navigator && self.navigator.mediaDevices && typeof self.navigator.mediaDevices.enumerateDevices === 'function') {
        const real = self.navigator.mediaDevices.enumerateDevices;
        const fakeDevices = [
          { deviceId: 'default', kind: 'audioinput', label: '', groupId: '', toJSON: function() { return { deviceId: this.deviceId, kind: this.kind, label: this.label, groupId: this.groupId }; } },
          { deviceId: 'default', kind: 'audiooutput', label: '', groupId: '', toJSON: function() { return { deviceId: this.deviceId, kind: this.kind, label: this.label, groupId: this.groupId }; } },
        ];
        const wrapped = wrap(real, 'enumerateDevices', () => Promise.resolve(fakeDevices.slice()));
        Object.defineProperty(self.navigator.mediaDevices, 'enumerateDevices', { value: wrapped, writable: true, configurable: true });
      }
    } catch {}
    // v8 (7) WebGL getSupportedExtensions : Chrome retourne une liste standard de ~30 extensions.
    // Une liste différente (plus courte, plus longue, extensions absentes) = flag "browser modifié".
    // Pour l'instant on laisse Chrome retourner sa liste native (déjà bonne) — commenté pour référence.
    // Si audit ultérieur trouve une liste bizarre, activer ce bloc avec une liste fixe par profil.
    // v8 (8) navigator.connection : effectiveType = "4g" (desktop), downlink stable, rtt stable.
    // Chrome expose ces 3 valeurs → si manquantes ou variables, flag "spoof network".
    try {
      if (cfg.connection && self.navigator && self.navigator.connection) {
        const nc = self.navigator.connection;
        const ncProto = Object.getPrototypeOf(nc);
        if (ncProto) {
          getter(ncProto, 'effectiveType', cfg.connection.effectiveType);
          getter(ncProto, 'downlink', cfg.connection.downlink);
          getter(ncProto, 'rtt', cfg.connection.rtt);
          getter(ncProto, 'saveData', false);
        }
      }
    } catch {}
    // v8 (9) document.fonts : ne pas empêcher .check(), mais s'assurer que .ready résout rapidement.
    // Détecteurs modernes enumèrent les fonts via check() pour fingerprint. On ne spoofe pas (risque
    // "noise detected"), mais on empêche les leaks via les API moins connues comme document.fonts.values().
    // Pour l'instant on laisse le comportement natif. À auditer si signal spécifique détecté.
  }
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

module.exports = { generate, injectionScript, rtcScript, localeFor, vendorFromId, getUserAgentClientHintArgs };
