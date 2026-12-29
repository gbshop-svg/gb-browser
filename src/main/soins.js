'use strict';
// Décisions pures (testées) : automatisations DotB arrêtées, mauvais lien DotB, compte Vinted déconnecté.
const AUTOS = { item_likes: 'Messages aux likes', smart_agent_v2: 'Smart Agent', order_flows: 'Commandes' };

/** Automatisations qui devraient tourner et ne tournent pas. En prudence, GB coupe lui-même les messages aux likes. */
function manquantes(bridge, { prudence = false, voulu = [] } = {}) {
  if (!bridge || !bridge.connected || !Array.isArray(bridge.automations)) return [];
  return Object.keys(AUTOS).filter((k) => !(prudence && k === 'item_likes') && !voulu.includes(k) && (bridge.automations.find((x) => x.key === k) || {}).state !== 'running');
}

/** Profils reliés au compte DotB d'un autre : [{ id, compte }]. Seul un pseudo Vinted confirmé fait foi. */
function mauvaisLiens(profils, comptes) {
  const n = (x) => String(x || '').trim().toLowerCase(), out = [];
  for (const p of profils) {
    if (!p.dotbAccountId || !p.vinted || p.vinted.logged !== true || !p.vinted.login) continue;
    const a = comptes.find((x) => String(x.id) === String(p.dotbAccountId)), bon = comptes.find((x) => n(x.login) === n(p.vinted.login));
    if (a && bon && a !== bon) out.push({ id: p.id, compte: bon });
  }
  return out;
}

/** Suite à donner pour un compte. s = { depuis, etape, at, fini } gardé d'un passage à l'autre. → null | 'relancer' | 'rouvrir' | 'prevenir' */
function suite(s, malade, now, { attente = 6 * 60e3, entre = 10 * 60e3, etapes = ['relancer', 'rouvrir', 'prevenir'] } = {}) {
  if (!malade) { delete s.depuis; s.etape = 0; delete s.fini; return null; }
  if (!s.depuis) { s.depuis = now; s.etape = 0; }
  if (s.fini && now - s.fini < 20 * 3600e3) return null; // déjà tenté et signalé : pas de boucle, on réessaie le lendemain
  if (s.fini) { delete s.fini; s.etape = 0; }
  if (now - s.depuis < attente || (s.etape && now - s.at < entre)) return null;
  const e = etapes[s.etape]; s.etape++; s.at = now;
  if (e === 'prevenir') s.fini = now;
  return e;
}
module.exports = { AUTOS, manquantes, mauvaisLiens, suite };
