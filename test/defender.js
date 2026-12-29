// Vrai Windows : le réglage change puis revient, et la protection n'est jamais coupée.
const assert = require('assert'), o = require('../src/main/optimize.js');
(async () => {
  if (process.platform !== 'win32') return console.log('DEFENDER ignoré (pas Windows)');
  const a = await o.readDefender(); console.log('avant', a);
  if (!a) return console.log('DEFENDER absent de cette machine');
  const r = await o.defenderCalm(true); assert(r.ok, r.error); const b = await o.readDefender(); console.log('discret', b);
  assert(b.calm && b.off === a.off && (!a.load || b.load <= a.load), 'jamais plus gourmand qu’avant'); const u = await o.defenderCalm(false, r.backup); assert(u.ok, u.error);
  const c = await o.readDefender(); console.log('remis', c); assert.deepStrictEqual(c, a); console.log('DEFENDER OK'); process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
