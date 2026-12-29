const assert = require('assert'), { aFermer } = require('../src/main/menage.js');
const M = 60e3, P = (n, x = '') => Array.from({ length: n }, (_, i) => ({ id: 'a' + i, url: `https://fr.shein.com/p-${i}.html${x}` }));
let v = new Map(); assert.deepStrictEqual(aFermer(P(3), v, 0), []); assert.deepStrictEqual(aFermer(P(3), v, 99 * M), []); // 3 onglets : normal
v = new Map(); assert.deepStrictEqual(aFermer(P(6), v, 0), []); assert.deepStrictEqual(aFermer(P(6), v, 3 * M), []); // trop récents, l'extension s'en sert peut-être
assert.deepStrictEqual(aFermer(P(6), v, 5 * M), ['a0', 'a1', 'a2']);
v = new Map(); aFermer(P(6), v, 0); const q = P(6); q[0].url += '?b'; aFermer(q, v, 4.5 * M); assert.ok(!aFermer(q, v, 5 * M).includes('a0'), 'un onglet qui travaille reste');
v = new Map(); aFermer(P(20), v, 0); assert.strictEqual(aFermer(P(20), v, 61e3).length, 17); // débordement : après 1 min
v = new Map(); const s = [...P(4), { id: 'panier', url: 'https://fr.shein.com/cart' }, { id: 'ext', url: 'chrome-extension://x/a.html' }]; aFermer(s, v, 0);
const f = aFermer(s, v, 9 * M, 'a0'); assert.ok(!f.includes('panier') && !f.includes('ext') && !f.includes('a0') && f.length === 3);
console.log('MENAGE OK');
