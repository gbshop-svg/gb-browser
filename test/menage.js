const assert = require('assert'), { aFermer } = require('../src/main/menage.js');
const M = 60e3, P = (n, x = '') => Array.from({ length: n }, (_, i) => ({ id: 'a' + i, url: `https://fr.shein.com/p-${i}.html${x}` }));
let v = new Map(); assert.deepStrictEqual(aFermer(P(3), v, 0), []); assert.deepStrictEqual(aFermer(P(3), v, 99 * M), []); // 3 onglets : normal
v = new Map(); assert.deepStrictEqual(aFermer(P(6), v, 0), []); assert.deepStrictEqual(aFermer(P(6), v, 3 * M), []); // trop récents, l'extension s'en sert peut-être
assert.deepStrictEqual(aFermer(P(6), v, 5 * M), ['a0', 'a1', 'a2']);
v = new Map(); aFermer(P(6), v, 0); const q = P(6); q[0].url += '?b'; aFermer(q, v, 4.5 * M); assert.ok(!aFermer(q, v, 5 * M).includes('a0'), 'un onglet qui travaille reste');
v = new Map(); aFermer(P(20), v, 0); assert.strictEqual(aFermer(P(20), v, 61e3).length, 17); // débordement : après 1 min
v = new Map(); const s = [...P(4), { id: 'panier', url: 'https://fr.shein.com/cart' }, { id: 'ext', url: 'chrome-extension://x/a.html' }]; aFermer(s, v, 0);
const f = aFermer(s, v, 9 * M, 'a0'); assert.ok(!f.includes('panier') && !f.includes('ext') && !f.includes('a0') && f.length === 3);
{ const { surplus } = require('../src/main/menage.js'), X = 'chrome-extension://' + 'a'.repeat(32) + '/dotb.html?site=x', g = (id, url, o = {}) => ({ id, url, visible: false, ...o });
  const base = [g('d', X + '#/automations', { actifs: 3 }), g('v', 'https://www.vinted.fr/about?d=j#d=j', { visible: true })], t = (l, min) => { const vus = new Map(); surplus(l, vus, 0); return surplus(l, vus, min * M); };
  assert.deepStrictEqual(t([...base, g('b', 'about:blank'), g('g', 'https://www.google.com/')], 1), []);
  assert.deepStrictEqual(t([...base, g('b', 'about:blank'), g('g', 'https://www.google.com/')], 3), ['b', 'g']); // la capture du 31/12
  assert.deepStrictEqual(t([...base, g('g', 'https://www.google.com/', { visible: true })], 10), []); assert.deepStrictEqual(t([...base, g('g', 'https://www.google.com/search?q=a')], 10), []);
  assert.deepStrictEqual(t([g('d2', X), ...base], 6), ['d2']); assert.deepStrictEqual(t([g('d2', X, { actifs: 1 }), ...base], 60), []); // doublon où ça tourne : gardé
  assert.deepStrictEqual(t([...base, g('v2', 'https://www.vinted.fr/'), g('v3', 'https://www.vinted.fr/about?d=j')], 999), []); // onglets épinglés de DotB
  assert.deepStrictEqual(t([...base, g('x', 'https://www.exemple.fr/')], 31), ['x']);
  for (const u of ['https://www.vinted.fr/items/new', 'https://www.vinted.fr/items/12/edit']) assert.deepStrictEqual(t([...base, g('p', u), g('b', 'about:blank')], 99), []);
  for (const u of ['https://www.vinted.fr/member/signup/select_type', 'https://www.vinted.fr/checkout?x=1', 'chrome-extension://bbb/popup.html', 'https://app.groupebarbaray.com/']) assert.deepStrictEqual(t([...base, g('p', u)], 99), []);
  assert.deepStrictEqual(t([base[0], g('b', 'about:blank'), g('g', 'https://www.google.fr/')], 99), []); assert.deepStrictEqual(t([base[1], g('b', 'about:blank')], 99), []); // il manque une des deux pages
  assert.deepStrictEqual(t([...base, g('i', 'https://www.vinted.fr/inbox/12')], 30), []); }
console.log('MENAGE OK');
