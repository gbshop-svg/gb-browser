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
module.exports = { aFermer, MAX };
