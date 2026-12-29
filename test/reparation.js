// Réparation automatique : deux essais, puis une seule alerte ; rien pendant une panne générale.
const assert = require('assert'), { Repair } = require('../src/main/repair.js');
(async () => {
  const ps = [1, 2, 3, 4, 5].map((n) => ({ id: 'p' + n, name: 'n' + n })), etat = {}, vu = [];
  const r = new Repair({ list: () => ps, probe: async (p) => etat[p.id] || 'ok', soft: async (p) => { vu.push('doux ' + p.id); }, hard: async (p) => { vu.push('fort ' + p.id); if (etat.guerit) delete etat[p.id]; }, notify: (t) => vu.push(t), log: () => {}, code: (p) => p.id });
  let t = 0; const tick = (n = 1) => (async () => { while (n--) await r.tick(t += 180e3); })();
  etat.p1 = 'page figée'; await tick(1); assert.deepStrictEqual(vu, []); // une mesure ne suffit pas
  await tick(3); assert.deepStrictEqual(vu.splice(0), ['doux p1', 'fort p1', 'Profil bloqué']);
  await tick(20); assert.deepStrictEqual(vu, [], 'silence pendant 2 h');
  t += 7200e3; etat.guerit = true; await tick(4); assert.deepStrictEqual(vu.splice(0), ['doux p1', 'fort p1']); assert.strictEqual(r.last[0].ok, true);
  delete etat.guerit; for (const p of ps.slice(0, 4)) etat[p.id] = 'erreur';
  await tick(5); assert.deepStrictEqual(vu.splice(0), ['Vinted ne répond plus']); // panne générale : une alerte, aucune relance
  for (const p of ps) delete etat[p.id]; await tick(2);
  etat.p2 = 'skip'; await tick(6); assert.deepStrictEqual(vu, []); // publication en cours, vérification demandée…
  console.log('REPARATION OK');
})().catch((e) => { console.error(e); process.exit(1); });
