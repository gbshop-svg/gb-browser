// Empreinte par profil : écran, carte graphique (WebGL), cœurs, mémoire, langue et fuseau.
// Générée une fois par profil (stable d'une ouverture à l'autre), cohérente avec le vrai PC.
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
      v: 4,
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
    v: 3,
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
  // v3 (11/12) : signatures canvas / audio propres à chaque profil.
  // Bruit DÉTERMINISTE (même profil = même signature à chaque fois), minuscule (±1 sur une couleur),
  // seulement sur les pixels de contour (jamais sur une zone unie : un fond blanc relu reste blanc),
  // identique dans toDataURL, toBlob et getImageData (les détecteurs comparent les trois).
  if (cfg && cfg.noise) {
    const seed = cfg.noise >>> 0;
    const h32 = (x, y) => { let h = (seed ^ Math.imul(x, 374761393) ^ Math.imul(y, 668265263)) >>> 0; h = Math.imul(h ^ (h >>> 13), 1274126177); return (h ^ (h >>> 16)) >>> 0; };
    const MAXPX = 1500000;
    const noisePixels = (d, w, hgt) => {
      if (!d || w * hgt > MAXPX || w < 2) return;
      for (let y = 0; y < hgt; y++) for (let x = 0; x < w - 1; x++) {
        const h = h32(x, y);
        if ((h & 15) !== 0) continue;                     // ~1 pixel sur 16 candidats
        const i = (y * w + x) * 4;
        if (d[i + 3] !== 255) continue;                   // seulement les pixels opaques (Chrome arrondit les semi-transparents : l'aller-retour resterait détectable)
        const j = i + 4;                                  // voisin de droite
        // zone unie (au bit près) : intacte — comparaison sans le dernier bit, pour que le bruit soit idempotent
        if ((d[i] >> 1) === (d[j] >> 1) && (d[i + 1] >> 1) === (d[j + 1] >> 1) && (d[i + 2] >> 1) === (d[j + 2] >> 1) && d[i + 3] === d[j + 3]) continue;
        const c = i + ((h >>> 4) % 3);
        d[c] = (d[c] & 0xFE) | ((h >>> 6) & 1);           // on FIXE le dernier bit : réappliquer le bruit ne change plus rien
      }
    };
    const C2D = self.CanvasRenderingContext2D, HC = self.HTMLCanvasElement;
    if (C2D && HC && self.document) {
      const dGID = Object.getOwnPropertyDescriptor(C2D.prototype, 'getImageData');
      const nGID = dGID.value, nPID = C2D.prototype.putImageData, nDraw = C2D.prototype.drawImage;
      const nGetCtx = HC.prototype.getContext, nCreate = Document.prototype.createElement;
      const dURL = Object.getOwnPropertyDescriptor(HC.prototype, 'toDataURL'), dBlob = Object.getOwnPropertyDescriptor(HC.prototype, 'toBlob');
      // Copie bruitée d'un canvas (2D ou WebGL) : c'est elle qu'on exporte, l'original n'est jamais modifié
      const noisyCopy = (cv) => {
        const w = cv.width, hgt = cv.height;
        if (!w || !hgt || w * hgt > MAXPX) return null;
        try {
          const cp = Reflect.apply(nCreate, document, ['canvas']); cp.width = w; cp.height = hgt;
          const cx = Reflect.apply(nGetCtx, cp, ['2d']);
          Reflect.apply(nDraw, cx, [cv, 0, 0]);
          const img = Reflect.apply(nGID, cx, [0, 0, w, hgt]);
          noisePixels(img.data, w, hgt);
          Reflect.apply(nPID, cx, [img, 0, 0]);
          return cp;
        } catch (e) { return null; }                      // canvas « teinté » (image d'un autre site) : on laisse faire le vrai
      };
      Object.defineProperty(C2D.prototype, 'getImageData', { ...dGID, value: wrap(nGID, 'getImageData', (t, thisArg, args) => {
        const img = Reflect.apply(t, thisArg, args);       // vraie fonction d'abord (mêmes erreurs)
        try {
          const [sx, sy] = [Math.trunc(args[0]) || 0, Math.trunc(args[1]) || 0];
          const cv = thisArg.canvas, w = img.width, hgt = img.height;
          if (cv && cv.width * cv.height <= MAXPX) {
            // même bruit que l'export : on calcule sur la toile entière puis on découpe la zone demandée
            if (sx === 0 && sy === 0 && w === cv.width && hgt === cv.height) noisePixels(img.data, w, hgt);
            else { const full = Reflect.apply(t, thisArg, [0, 0, cv.width, cv.height]); noisePixels(full.data, cv.width, cv.height);
              for (let y = 0; y < hgt; y++) for (let x = 0; x < w; x++) { const X = x + sx, Y = y + sy; if (X < 0 || Y < 0 || X >= cv.width || Y >= cv.height) continue;
                const a = (y * w + x) * 4, b = (Y * cv.width + X) * 4; img.data[a] = full.data[b]; img.data[a + 1] = full.data[b + 1]; img.data[a + 2] = full.data[b + 2]; img.data[a + 3] = full.data[b + 3]; } }
          }
        } catch (e) {}
        return img;
      }) });
      Object.defineProperty(HC.prototype, 'toDataURL', { ...dURL, value: wrap(dURL.value, 'toDataURL', (t, thisArg, args) => {
        const cp = thisArg instanceof HC ? noisyCopy(thisArg) : null;
        return Reflect.apply(t, cp || thisArg, args);
      }) });
      if (dBlob) Object.defineProperty(HC.prototype, 'toBlob', { ...dBlob, value: wrap(dBlob.value, 'toBlob', (t, thisArg, args) => {
        const cp = thisArg instanceof HC ? noisyCopy(thisArg) : null;
        return Reflect.apply(t, cp || thisArg, args);
      }) });
    }
    // v4 (18/12) : perturbation measureText.width — différencie la signature de fontes entre profils.
    // Variation déterministe par (profil, fonte, texte), ±0.04 px : invisible visuellement mais deux profils
    // sur le même Mac ne retournent plus les mêmes largeurs pour les mêmes tests de fonte.
    // Le getter patché vit sur TextMetrics.prototype.width (pas d'own-property sur l'instance retournée).
    const TM = self.TextMetrics;
    const dWidth = TM ? Object.getOwnPropertyDescriptor(TM.prototype, 'width') : null;
    const CTX_PROTOS = [self.CanvasRenderingContext2D && self.CanvasRenderingContext2D.prototype,
      self.OffscreenCanvasRenderingContext2D && self.OffscreenCanvasRenderingContext2D.prototype].filter(Boolean);
    if (TM && dWidth && dWidth.get && CTX_PROTOS.length) {
      const nWget = dWidth.get;
      const widthMap = new WeakMap();
      Object.defineProperty(TM.prototype, 'width', { ...dWidth, get: wrap(nWget, 'get width', (t, thisArg) => {
        const v = widthMap.get(thisArg);
        return v === undefined ? Reflect.apply(t, thisArg, []) : v;
      }) });
      for (const proto of CTX_PROTOS) {
        const dMT = Object.getOwnPropertyDescriptor(proto, 'measureText');
        if (!dMT) continue;
        Object.defineProperty(proto, 'measureText', { ...dMT, value: wrap(dMT.value, 'measureText', (t, thisArg, args) => {
          const r = Reflect.apply(t, thisArg, args);
          try {
            const key = String(thisArg.font || '') + '\x00' + String(args[0] || '');
            let h = seed ^ 0x9E3779B1;
            for (let i = 0; i < key.length; i++) h = Math.imul(h ^ key.charCodeAt(i), 2654435761);
            h = (h ^ (h >>> 16)) >>> 0;
            const delta = ((h & 0xFFFF) / 0xFFFF - 0.5) * 0.08; // ±0.04 px, propre à (profil, fonte, texte)
            widthMap.set(r, Reflect.apply(nWget, r, []) + delta);
          } catch (e) {}
          return r;
        }) });
      }
    }
    // Audio : bruit infime et stable sur les échantillons rendus (empreinte « OfflineAudioContext »)
    const AB = self.AudioBuffer;
    if (AB) {
      const done = new WeakSet();
      const dGet = Object.getOwnPropertyDescriptor(AB.prototype, 'getChannelData'), dCopy = Object.getOwnPropertyDescriptor(AB.prototype, 'copyFromChannel');
      const touch = (buf, data, ch) => {
        if (!data || done.has(data)) return; done.add(data);
        for (let i = 0; i < data.length; i++) { const h = h32(i, ch + 7); if ((h & 63) === 0 && data[i] !== 0) data[i] += ((h >>> 6) & 1 ? 1 : -1) * 1e-7; }
      };
      Object.defineProperty(AB.prototype, 'getChannelData', { ...dGet, value: wrap(dGet.value, 'getChannelData', (t, thisArg, args) => {
        const d = Reflect.apply(t, thisArg, args); touch(thisArg, d, args[0] | 0); return d;
      }) });
      if (dCopy) Object.defineProperty(AB.prototype, 'copyFromChannel', { ...dCopy, value: wrap(dCopy.value, 'copyFromChannel', (t, thisArg, args) => {
        try { const d = Reflect.apply(dGet.value, thisArg, [args[1] | 0]); touch(thisArg, d, args[1] | 0); } catch (e) {}
        return Reflect.apply(t, thisArg, args);
      }) });
    }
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

module.exports = { generate, injectionScript, rtcScript, localeFor, vendorFromId };
