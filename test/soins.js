const a = require('assert'), { manquantes, mauvaisLiens, suite } = require('../src/main/soins');
const b = (o) => ({ connected: true, automations: Object.entries(o).map(([key, state]) => ({ key, state })) }), tout = { item_likes: 'running', smart_agent_v2: 'running', order_flows: 'running' };
a.deepEqual(manquantes(b(tout)), []);
a.deepEqual(manquantes(b({ ...tout, smart_agent_v2: 'paused' })), ['smart_agent_v2']);
a.deepEqual(manquantes(b({ smart_agent_v2: 'running', order_flows: 'running' }), { prudence: true }), []);
a.deepEqual(manquantes(b({ smart_agent_v2: 'running', order_flows: 'running' })), ['item_likes']); // prudence finie
a.deepEqual(manquantes(b({ ...tout, smart_agent_v2: 'paused' }), { voulu: ['smart_agent_v2'] }), []);
a.deepEqual(manquantes({ connected: false, automations: [] }), []); a.deepEqual(manquantes(null), []);
const c = [{ id: 1, login: 'paulinea277' }, { id: 2, login: 'mailysa265' }], v = (login, logged = true) => ({ login, logged });
const ps = [{ id: 'p5', dotbAccountId: '1', vinted: v('paulinea277') }, { id: 'p14', dotbAccountId: '1', vinted: v('Mailysa265') }, { id: 'x', dotbAccountId: '1', vinted: v('mailysa265', null) }, { id: 'y', dotbAccountId: '1', vinted: v('inconnu') }];
a.deepEqual(mauvaisLiens(ps, c), [{ id: 'p14', compte: c[1] }]);
const s = {}, M = 60e3, r = []; for (let t = 0; t <= 24 * 60; t += 5) { const e = suite(s, true, 1e12 + t * M); if (e) r.push(e + '@' + t); }
console.log(r.join(' ')); a.deepEqual(r.slice(0, 3).map((x) => x.split('@')[0]), ['relancer', 'rouvrir', 'prevenir']); a(r.length <= 6);
suite(s, false, 2e12); a.equal(suite(s, true, 2e12), null); a.equal(suite(s, true, 2e12 + 7 * M), 'relancer');
const { gonfle, incident } = require('../src/main/soins'), G = 1073741824, vu = new Map(), ram = { a: 0.7 * G, b: 0.8 * G, c: 0.9 * G, d: 2.4 * G };
a.equal(gonfle(vu, ram, 90, 1e12), null); a.equal(gonfle(vu, ram, 90, 1e12), null); a.equal(gonfle(vu, ram, 90, 1e12), 'd');
a.equal(gonfle(vu, ram, 60, 1e12), null); a.equal(gonfle(vu, ram, 90, 1e12, (x) => x !== 'd'), null);
vu.get('d').fait = 1e12; a.equal(gonfle(vu, ram, 90, 1e12 + 3600e3), null); a.equal(gonfle(vu, ram, 90, 1e12 + 7 * 3600e3), 'd');
{ const v2 = new Map(), tous = { a: 2 * G, b: 2.1 * G, c: 2.2 * G, d: 2.4 * G }; for (let i = 0; i < 5; i++) a.equal(gonfle(v2, tous, 95, 1e12), null); } // tous lourds : aucun n'est anormal
a.deepEqual(incident('VPS saturé', 'x'), { cle: 'vps', ok: false }); a.deepEqual(incident('Reconnecté à Vinted', 'P005 pauline est'), { cle: 'vinted:P005', ok: true });
a.deepEqual(incident('Profil planté', 'P006 jade a'), { cle: 'plantage:P006', ok: false }); a.equal(incident('Relance suspendue', 'P006 jade a'), null); a.equal(incident('Compte banni à vie', 'P006 jade'), null); a.equal(incident('Proxy hors ligne', 'zzz'), null);
{ const { parVentes, aSacrifier, heureVente, seuilRam } = require('../src/main/soins'), V = { 1: [0, 4], 2: [5, 20], 3: [0, 0], 4: [0, 0] }, t = 1e12, p = (id, d, min = 60) => ({ id, dotbAccountId: d, lastOpened: new Date(t - min * 60e3).toISOString() }), l = [p('a', '1'), p('b', '3'), p('c', '2'), p('d', null), p('e', '9')];
  a.deepEqual(parVentes(l, V).map((x) => x.id), ['c', 'a', 'b', 'd', 'e']); a.deepEqual(parVentes(l, null).map((x) => x.id), ['a', 'b', 'c', 'd', 'e']);
  a.equal(aSacrifier(l, V, t).id, 'b'); a.equal(aSacrifier([p('a', '1'), p('d', null), p('e', '9')], V, t), null); a.equal(aSacrifier([p('b', '3', 5)], V, t), null); a.equal(aSacrifier([p('b', '3'), p('z', '4')], V, t, { b: 1, z: 2 }).id, 'z'); a.equal(aSacrifier(l, undefined, t), null);
  a.deepEqual([17, 18, 22, 23].map(heureVente), [false, true, true, false]); a.deepEqual([10, 17, 20].map(seuilRam), [92, 85, Infinity]); }
console.log('SOINS OK');
{ // déconnexion Vinted : rouvert à chaque fois, sans boucle
  const { peutRouvrir } = require('../src/main/soins'), H = 3600e3, t0 = 1e12, x = { faits: [] };
  a.equal(peutRouvrir(x, t0), true); x.faits.push(t0);
  a.equal(peutRouvrir(x, t0 + 10 * 60e3), false); a.equal(peutRouvrir(x, t0 + 102 * 60e3), true, 'le cas P070 : 2e déconnexion le même jour');
  x.echec = t0; a.equal(peutRouvrir(x, t0 + 2 * H), false); a.equal(peutRouvrir(x, t0 + 3 * H), true);
  delete x.echec; x.faits = [1, 2, 3, 4, 5, 6].map((n) => t0 + n * H); a.equal(peutRouvrir(x, t0 + 8 * H), false); a.equal(peutRouvrir(x, t0 + 26 * H), true);
  console.log('REOUVERTURE OK');
}
