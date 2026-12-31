'use strict';
// Onglets du profil Sourcing : l'extension en ouvre un par article et ne les referme pas toujours. Pur (testé).
const MAX = 3, CALME = 4 * 60e3, PRESSE = 60e3;
// Jamais fermés : le panier et la commande en cours, les pages de connexion, les pages de l'extension elle-même
const GARDER = /^(chrome-extension|extension|edge|chrome|devtools):|\/(cart|checkout|order|orders|user|login|payment)(\/|\?|$)|\/user\/auth|\/risk\//i; // /risk/ : vérification SHEIN, l'extension la laisse ouverte pour l'utilisateur

/** vus : Map(id → { url, at }) tenue d'un passage à l'autre. Rend les onglets à fermer. */
function aFermer(pages, vus, now, affiche = null) {
  const ids = new Set(pages.map((p) => p.id));
  for (const id of [...vus.keys()]) if (!ids.has(id)) vus.delete(id);
  for (const p of pages) { const v = vus.get(p.id); if (!v || v.url !== p.url) vus.set(p.id, { url: p.url, at: now }); }
  let reste = pages.length;
  if (reste <= MAX) return [];
  const delai = reste > 10 ? PRESSE : CALME; // beaucoup d'onglets : on n'attend plus
  return pages.filter((p) => p.id !== affiche && !GARDER.test(p.url) && now - vus.get(p.id).at >= delai)
    .sort((a, b) => vus.get(a.id).at - vus.get(b.id).at)
    .filter(() => (reste > MAX ? (reste--, true) : false)).map((p) => p.id);
}
// ── Comptes de vente (31/12, Raphaël : « 1 onglet DotB, celui des automatisations, et voilà ») ──
// Restent : UNE page DotB et UNE page Vinted (celle de DotB : sans elle, ses automatisations ne tournent pas).
const DOTB = /^chrome-extension:\/\/[a-p]{32}\/dotb\.html/i, VINTED = /^https:\/\/([a-z0-9-]+\.)?vinted\.[a-z.]+\//i, VINTED_DOTB = /^https:\/\/www\.vinted\.[a-z.]+\/about\?d=j/i;
const VIDE = /^(about:blank|(chrome|edge|brave):\/\/(newtab|new-tab-page|welcome|rewards)|chrome-search:|https?:\/\/(www\.)?google\.[a-z.]+\/?([?#]|$|webhp))/i;
// Jamais fermés : annonce en cours, connexion, paiement, réglages, fenêtres d'autres extensions, GB SHOP
const INTOUCHABLE = /vinted\.[a-z.]+\/(items\/new|items\/\d+\/edit|upload|member\/items|member\/(signup|login)|checkout|transaction|wallet|settings)|session-refresh|captcha|groupebarbaray|^devtools:/i;
const MIN = 60e3;
/**
 * pages : [{ id, url, visible, actifs }] (actifs = automatisations en marche dans une page DotB). vus : Map tenue d'un passage à l'autre.
 * Rien n'est fermé tant qu'il n'y a pas une page DotB ET une page Vinted.
 */
function surplus(pages, vus, now) {
  const ids = new Set(pages.map((p) => p.id)); for (const id of [...vus.keys()]) if (!ids.has(id)) vus.delete(id);
  for (const p of pages) { const v = vus.get(p.id); if (!v || v.url !== p.url) vus.set(p.id, { url: p.url, at: now }); }
  if (pages.some((p) => /vinted\.[a-z.]+\/(items\/new|items\/\d+\/edit|upload)/i.test(p.url))) return []; // DotB publie : on ne touche à rien
  const dotb = pages.filter((p) => DOTB.test(p.url)), vin = pages.filter((p) => VINTED.test(p.url) && !INTOUCHABLE.test(p.url));
  const page = [...dotb].sort((a, b) => (b.actifs || 0) - (a.actifs || 0))[0], vinted = vin.find((p) => VINTED_DOTB.test(p.url)) || vin[0];
  if (!page || !vinted) return [];
  return pages.filter((p) => {
    if (p === page || p === vinted || INTOUCHABLE.test(p.url)) return false;
    const age = now - vus.get(p.id).at;
    if (DOTB.test(p.url)) return !p.actifs && age >= 5 * MIN; // un doublon où quelque chose tourne est gardé
    if (/^(chrome-extension|edge|chrome|brave):/i.test(p.url) && !VIDE.test(p.url)) return false;
    if (p.visible) return age >= 30 * MIN; // peut-être sous tes yeux
    return age >= (VIDE.test(p.url) ? 2 : /\/inbox/i.test(p.url) ? 60 : 15) * MIN;
  }).map((p) => p.id);
}
module.exports = { aFermer, surplus, DOTB, MAX };
