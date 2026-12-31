// Déconnexion Vinted : le vrai code de index.js, avec une horloge et un Vinted simulés.
const assert = require('assert'), fs = require('fs'), path = require('path');
const src = fs.readFileSync(path.join(__dirname, '../src/main/index.js'), 'utf8').replace(/\r\n/g, '\n');
const bout = (a, b) => { const i = src.indexOf(a), j = src.indexOf(b, i); assert(i >= 0 && j > i, a); return src.slice(i, j); };
const code = bout('const vintedSoin = new Map()', 'const VINTED_CONNEXION =') + bout('const vintedDoute = new Map()', '// Vérifie un profil fermé');
let now = 1.8e12; class D extends Date { constructor(...x) { super(...(x.length ? x : [now])); } static now() { return now; } }
const p = { id: 'a', name: 'x', dotbAccountId: '1', vinted: { logged: true, login: 'x' }, lastOpened: new Date(now - 9e6).toISOString() };
const vu = []; let api = true, guerit = true, pub = false;
const env = {
  Date: D, store: { settings: {} }, openSet: new Set(['a']), headlessIds: new Set(), noDotbSessions: new Set(), launching: new Set(), busy: new Map(), nightOn: () => false, inNight: () => false,
  soins: require('../src/main/soins'), findProfile: () => p, sleep: async (ms) => { now += ms; }, log: () => {}, pcode: () => 'P001', repair: { note: () => {} }, portOf: () => 1, save: () => {}, broadcast: () => {}, autoLinkDotb: () => {},
  EN_PUBLICATION: /items\/new/, withPage: async (_, f) => f({}, [{ url: pub ? 'https://www.vinted.fr/items/new' : 'https://www.vinted.fr/' }]),
  rouvrirProfil: async () => { vu.push('rouvre'); p.lastOpened = new Date(now).toISOString(); if (guerit) api = true; }, rechargerVinted: async () => { vu.push('recharge'); }, ouvrirConnexion: async () => { vu.push('connexion'); },
  aReconnecter: () => { p.aReconnecter = 'x'; vu.push('previent'); }, direDeconnecte: () => { p.aReconnecter = 'x'; vu.push('dit'); }, deRetour: () => { delete p.aReconnecter; vu.push('retour'); },
  vintedApiCheck: async () => ({ logged: api, login: api ? 'x' : '', how: 'api' }), readVintedLogin: async () => true,
};
const refresh = new Function(...Object.keys(env), code + '\nreturn refreshVinted;')(...Object.values(env));
const passe = async (min) => { for (let i = 0; i < min; i += 3) { now += 180e3; await refresh('a'); for (let k = 0; k < 200; k++) await null; await new Promise(setImmediate); } };
(async () => {
  await passe(9); assert.deepStrictEqual(vu, []);
  api = false; await passe(6); assert.deepStrictEqual(vu.splice(0), ['recharge']); api = true; await passe(9); assert.deepStrictEqual(vu, [], 'fausse alerte horaire : rien');
  api = false; await passe(18); assert.deepStrictEqual(vu.splice(0), ['recharge', 'rouvre'], '1re déconnexion'); assert.strictEqual(p.vinted.logged, true);
  await passe(60); api = false; await passe(18); assert.deepStrictEqual(vu.splice(0), ['recharge', 'rouvre'], '2e le même jour');
  await passe(60); pub = true; api = false; await passe(15); assert.deepStrictEqual(vu.splice(0), ['recharge'], 'annonce en cours : on attend'); pub = false; await passe(6); assert.deepStrictEqual(vu.splice(0), ['rouvre']);
  await passe(60); guerit = false; api = false; await passe(120); assert.deepStrictEqual(vu.splice(0), ['recharge', 'rouvre', 'previent', 'connexion'], 'vraie déconnexion : un seul message');
  await passe(120); assert.deepStrictEqual(vu.splice(0), ['rouvre', 'connexion'], 'réessayé 3 h après, sans nouveau message');
  api = true; await passe(3); assert.deepStrictEqual(vu.splice(0), ['retour']);
  console.log('RECONNEXION OK');
})().catch((e) => { console.error(e); process.exit(1); });
