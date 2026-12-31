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
/** Profil qui gonfle : plus de 1,8 Go, au moins 1,8 fois le profil du milieu, 3 mesures de suite, et la machine manque de RAM (80 %). → le plus lourd, ou null */
function gonfle(vu, ram, ramPct, now, eligible = () => true) {
  const l = Object.entries(ram).filter(([, b]) => b > 0), t = l.map(([, b]) => b).sort((a, b) => a - b), milieu = t.length ? t[Math.floor((t.length - 1) / 2)] : 0;
  for (const id of [...vu.keys()]) if (!(ram[id] > 0)) vu.delete(id);
  for (const [id, b] of l) { const v = vu.get(id) || { n: 0, fait: 0 }; v.n = b > 1.8 * 1073741824 && b >= 1.8 * milieu ? v.n + 1 : 0; vu.set(id, v); }
  if (ramPct < 80 || l.length < 3) return null;
  const c = l.filter(([id]) => { const v = vu.get(id); return v.n >= 3 && now - v.fait > 6 * 3600e3 && eligible(id); }).sort((a, b) => b[1] - a[1])[0];
  return c ? c[0] : null;
}

/** Un problème = un seul message Discord, mis à jour. → { cle, ok } ou null (message à part) */
function incident(titre, texte) {
  if (titre === 'VPS saturé') return { cle: 'vps', ok: false };
  if (titre === 'VPS de nouveau fluide') return { cle: 'vps', ok: true };
  const m = /^(P\d{3,4})\b/.exec(String(texte || '')); if (!m) return null;
  const F = { vinted: ['À reconnecter à Vinted', 'Reconnecté à Vinted'], auto: ['Automatisation arrêtée', 'Automatisations relancées'], proxy: ['Proxy hors ligne', 'Proxy de nouveau en ligne'], page: ['Profil bloqué', 'Profil débloqué'] };
  for (const [k, [ko, ok]] of Object.entries(F)) if (titre === ko || titre === ok) return { cle: `${k}:${m[1]}`, ok: titre === ok };
  if (titre === 'Profil de nouveau stable') return { cle: `plantage:${m[1]}`, ok: true };
  return ['Profil planté', 'Profil relancé'].includes(titre) ? { cle: `plantage:${m[1]}`, ok: false } : null;
}
// ── Ventes : l'ordre des comptes. ventes = { idDotB: [ventes 7 j, ventes 30 j] }, envoyé par le site ──
const ventesDe = (p, ventes) => (p && p.dotbAccountId && ventes && Array.isArray(ventes[String(p.dotbAccountId)]) ? ventes[String(p.dotbAccountId)] : null);
const points = (p, ventes) => { const v = ventesDe(p, ventes); return v ? v[0] * 3 + v[1] : 0; };
/** Les meilleurs vendeurs d'abord ; à égalité, l'ordre d'avant est gardé. */
const parVentes = (profils, ventes) => profils.map((p, i) => [p, i]).sort((a, b) => points(b[0], ventes) - points(a[0], ventes) || a[1] - b[1]).map((x) => x[0]);
/** RAM pleine : le seul profil qu'on a le droit de fermer est un compte connu du site qui n'a RIEN vendu en 30 jours. */
function aSacrifier(profils, ventes, now, ram = {}) {
  return profils.filter((p) => { const v = ventesDe(p, ventes); return v && v[1] === 0 && p.lastOpened && now - Date.parse(p.lastOpened) > 30 * 60e3; }).sort((a, b) => (ram[b.id] || 0) - (ram[a.id] || 0))[0] || null;
}
/** 18 h - 23 h : on vend, on ne ferme rien. Juste avant (17 h), on fait de la place plus tôt. */
const heureVente = (h) => h >= 18 && h < 23;
const seuilRam = (h) => (heureVente(h) ? Infinity : h === 17 ? 85 : 92);
/** Compte Vinted déconnecté : a-t-on le droit de fermer et rouvrir le profil ? 6 fois par 24 h au plus, 20 min entre deux ; après un échec (vraie déconnexion), 3 h, pour ne pas gêner quelqu'un qui se connecte. */
function peutRouvrir(s, now) {
  s.faits = (s.faits || []).filter((t) => now - t < 24 * 3600e3);
  if (s.faits.length >= 6 || (s.echec && now - s.echec < 3 * 3600e3)) return false;
  return !s.faits.length || now - s.faits[s.faits.length - 1] >= 20 * 60e3;
}
module.exports = { peutRouvrir, parVentes, aSacrifier, heureVente, seuilRam, gonfle, incident, AUTOS, manquantes, mauvaisLiens, suite };
