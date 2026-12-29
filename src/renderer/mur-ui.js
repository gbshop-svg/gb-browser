/* GB Browser — Mur d'écrans : ce que montre chaque profil ouvert */
'use strict';
S.mur = { shots: {}, on: false };
const murOuverts = () => S.data.profiles.filter((p) => p.open && !p.archived).sort((a, b) => a.num - b.num);
const murIci = () => S.page === 'mur' && !document.hidden;

async function murOne(id) {
  const old = S.mur.shots[id] || {};
  let r; try { r = await gb.invoke('mur:shot', id); } catch { r = null; }
  S.mur.shots[id] = r && r.ok ? { img: r.img, at: r.at, site: r.site, seen: Date.now() } : { ...old, ko: (r && r.error) || 'écran illisible', seen: Date.now() };
}
// Un écran à la fois, le plus ancien d'abord, et seulement pendant qu'on regarde la page : le VPS ne le sent pas.
window.openMur = async function openMur() {
  if (S.mur.on) return;
  S.mur.on = true;
  try {
    while (murIci()) {
      const l = murOuverts(), ids = new Set(l.map((p) => p.id));
      for (const id of Object.keys(S.mur.shots)) if (!ids.has(id)) delete S.mur.shots[id];
      const p = l.filter((x) => !(S.mur.shots[x.id] && Date.now() - S.mur.shots[x.id].seen < 45000)).sort((a, b) => ((S.mur.shots[a.id] || {}).seen || 0) - ((S.mur.shots[b.id] || {}).seen || 0) || a.num - b.num)[0];
      if (p) { await murOne(p.id); if (murIci()) render(); }
      await new Promise((r) => setTimeout(r, p ? 700 : 3000));
    }
  } finally { S.mur.on = false; }
};
document.addEventListener('visibilitychange', () => { if (murIci()) window.openMur(); });

function murAge(s) { const n = Math.round((Date.now() - s.at) / 1000); return n < 60 ? 'à l’instant' : `il y a ${Math.round(n / 60)} min`; }
function tuile(p) {
  const s = S.mur.shots[p.id] || {}, bad = souci(p), b = (act, icon, t) => `<button class="btn icon ghost" data-act="${act}" data-id="${p.id}" title="${t}" aria-label="${t}">${ic(icon)}</button>`;
  return `<div class="ecran${bad ? ' souci' : ''}">
    <button class="vue" data-act="show" data-id="${p.id}" title="Afficher ${esc(p.name)}">${s.img ? `<img src="${s.img}" alt="Écran de ${esc(p.name)}">` : `<span>${s.ko ? 'Fenêtre cachée : clique pour l’afficher' : 'Lecture de l’écran…'}</span>`}${p.busy ? `<em><span class="spin"></span>${esc(p.busy)}</em>` : ''}</button>
    <div class="ep"><b>${p.num}</b><div><div class="en">${esc(p.name)}</div><div class="es">${bad ? `<span class="bad">${bad}</span>` : s.img ? `${esc(s.site || '')}${s.ko ? ', ancienne image' : `, ${murAge(s)}`}` : ''}</div></div>
      ${p.sourcing ? '' : b('mur-vinted', 'refresh', 'Recharger Vinted') + b('mur-dotb', 'bolt', 'Relancer DotB')}${b('mur-relancer', 'power', 'Relancer le profil')}</div>
  </div>`;
}
window.pageMur = function pageMur() {
  const l = murOuverts(), d = S.data, run = d.lot && d.lot.on ? 'disabled' : '', rep = d.repairs || [];
  return `${head('Mur d’écrans', l.length ? `${l.length} profil${l.length > 1 ? 's' : ''} ouvert${l.length > 1 ? 's' : ''}. Clique sur un écran pour afficher sa fenêtre.` : 'Aucun profil ouvert', l.length ? `
      <button class="btn" data-act="lot" data-k="vinted" ${run}>${ic('refresh')}Recharger Vinted partout</button>
      <button class="btn" data-act="lot" data-k="dotb" ${run}>${ic('bolt')}Relancer DotB partout</button>` : '')}
  <div class="page-body">
    ${lotBar()}
    ${l.length ? `<div class="mur">${l.map(tuile).join('')}</div>` : `<div class="card empty"><h3>Rien à montrer pour l’instant</h3><div>Les écrans apparaissent ici dès qu’un profil est ouvert.</div><button class="btn primary" data-go="profiles">Voir les profils</button></div>`}
    <div class="card"><div class="setrow" style="border-top:none"><div class="st"><b>Réparation automatique</b><span>Si Vinted se bloque ou si DotB décroche, GB relance tout seul. Tu n’es prévenu que si deux essais n’ont rien donné. Une page qui demande une vérification n’est jamais touchée.</span></div>
      <div class="toggle ${d.settings.autoRepair !== false ? 'on' : ''}" data-act="opt-set" data-k="autoRepair"></div></div>
      ${rep.map((x) => `<div class="log-line ${x.ok ? 'success' : 'warn'}"><span class="li">${ic(x.ok ? 'check' : 'alert')}</span><span class="t">${timeFr(x.at)}</span><span class="m">${esc(x.code)} : ${esc(x.text)}</span></div>`).join('')}</div>
  </div>`;
};
async function murGeste(id, geste, quoi) {
  const p = prof(id); toast(`${pcode(p.num)} : ${quoi}…`);
  const r = await gb.invoke('mur:geste', id, geste);
  toast(`${pcode(p.num)} : ${r && r.ok ? r.result : (r && r.error) || 'pas de réponse'}`, r && r.ok ? 'ok' : 'err');
  if (S.mur.shots[id]) S.mur.shots[id].seen = 0; // nouvelle image en priorité
}
Object.assign(ACTIONS, {
  lot: (el) => runLot(el.dataset.k),
  'mur-vinted': (el) => murGeste(el.dataset.id, 'vinted', 'je recharge Vinted'),
  'mur-dotb': (el) => murGeste(el.dataset.id, 'dotb', 'je relance DotB'),
  'mur-relancer': (el) => murGeste(el.dataset.id, 'relancer', 'je relance le profil'),
});
