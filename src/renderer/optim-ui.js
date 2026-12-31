/* GB Browser — page Optimisation */
'use strict';
S.optim = { st: null, top: null, topBusy: false, busy: '' };
const goOf = (b) => (b / 1073741824).toFixed(b < 10737418240 ? 1 : 0).replace('.', ',') + ' Go';
const PROC_NAMES = { brave: 'Brave (les profils)', chrome: 'Chrome', msedge: 'Edge', 'GB Browser': 'GB Browser', MsMpEng: 'Antivirus Windows', TiWorker: 'Mises à jour Windows', TrustedInstaller: 'Mises à jour Windows', SearchIndexer: 'Recherche Windows', dwm: 'Affichage Windows', explorer: 'Bureau Windows', powershell: 'PowerShell', svchost: 'Services Windows' };

async function loadOptim(system = false) {
  try { const st = await gb.invoke('optim:status', { system }); if (!st || !st.ram) return; S.optim.st = st; } catch { return; }
  if (S.page === 'optim') render();
}
async function loadTop() {
  if (S.optim.topBusy) return;
  S.optim.topBusy = true; render();
  try { const t = await gb.invoke('optim:top'); if (Array.isArray(t)) S.optim.top = t; } catch {}
  S.optim.topBusy = false;
  if (S.page === 'optim') render();
}
async function loadHist() { const h = await gb.invoke('optim:history').catch(() => null); if (Array.isArray(h)) { S.optim.hist = h; if (S.page === 'optim') render(); } }
setInterval(() => { if (S.page === 'optim' && !document.hidden) loadHist(); }, 60000);
window.openOptim = () => { loadOptim(true); loadHist(); if (!S.optim.top) loadTop(); gb.invoke('sys:ram').catch(() => {}); };
setInterval(() => { if (S.page === 'optim' && !document.hidden && !S.optim.busy) loadOptim(); }, 3000);

function optStat(label, value, pct) {
  const cls = pct >= 90 ? 'hot' : pct >= 75 ? 'warn' : '';
  return `<div class="stat"><div><div class="v">${value}</div><div class="l">${label}</div>${pct == null ? '' : `<div class="opt-bar ${cls}"><i style="width:${pct}%"></i></div>`}</div></div>`;
}
function optAdvice(st) {
  const ramPct = 100 * (1 - st.ram.free / st.ram.total), out = [];
  if (st.cpu >= 90) out.push(`Le processeur est à fond (${st.cpu} %). Si ça dure avec la puissance max activée, il y a trop de profils ouverts pour ${st.cores} cœur(s) : ferme-en quelques-uns ou prends un VPS avec plus de cœurs.`);
  if (ramPct >= 88) out.push('La RAM est presque pleine : Windows se sert du disque à la place, et tout devient lent. Ferme quelques profils.');
  if (st.disk && st.disk.free < 10 * 1073741824) out.push(`Il reste ${goOf(st.disk.free)} sur le disque : fais de la place, Windows ralentit quand il est plein.`);
  const br = (S.optim.top || []).filter((x) => /^(brave|chrome)$/i.test(x.name)).reduce((a, x) => a + x.ram, 0);
  if (br && st.open) {
    const each = br / st.open, more = Math.floor((st.ram.free - st.ram.total * 0.15) / each);
    out.push(`Un profil ouvert prend environ ${goOf(each)} de RAM. ${more > 0 ? `Côté RAM, tu peux encore en ouvrir ${more} environ.` : 'Côté RAM, tu es au maximum.'}`);
  }
  return out;
}

/** RAM de chaque profil ouvert, du plus lourd au plus léger. */
function ramCard() {
  const m = S.data.ramP || {}, l = S.data.profiles.filter((p) => p.open && m[p.id]).sort((a, b) => m[b.id] - m[a.id]);
  if (!l.length) return '';
  const top = m[l[0].id], tot = l.reduce((a, p) => a + m[p.id], 0);
  return `<div class="card table-card"><div class="card-head"><div><h3>RAM par profil</h3><div class="hs">${goOf(tot)} pour ${l.length} profil${l.length > 1 ? 's' : ''}, soit ${ramTxt(tot / l.length)} en moyenne</div></div></div>
    <div class="ramp">${l.map((p) => `<div><b>${p.num}</b><span>${esc(p.name)}</span><i><u style="width:${Math.max(3, Math.round(100 * m[p.id] / top))}%"></u></i><em>${ramTxt(m[p.id])}</em><button class="btn sm ghost" data-act="close" data-id="${p.id}">Fermer</button></div>`).join('')}</div></div>`;
}
window.pageOptim = function pageOptim() {
  const o = S.optim, st = o.st, s = S.data.settings;
  if (!st) return `${head('Optimisation', 'Vitesse de GB Browser et du VPS')}<div class="page-body"><div class="card opt-advice">Analyse de la machine…</div></div>`;
  const sys = st.system || {}, busy = !!(o.busy || st.busy);
  const ramPct = Math.round(100 * (1 - st.ram.free / st.ram.total));
  const diskPct = st.disk ? Math.round(100 * (1 - st.disk.free / st.disk.total)) : null;
  const all = s.lightMode && s.uiPriority && s.ecoRam !== false && s.memorySaver !== false && (!sys.supported || (sys.power && sys.effects));
  const tg = (k, on, t, d) => `<div class="setrow"><div class="st"><b>${t}</b><span>${d}</span></div><div class="toggle ${on ? 'on' : ''}" data-act="opt-set" data-k="${k}"></div></div>`;
  const pill = (on, t, d) => `<div class="setrow"><div class="st"><b>${t}</b><span>${d}</span></div><span class="pill ${on ? 'green' : ''}">${on ? 'Activé' : 'Pas activé'}</span></div>`;
  const advice = optAdvice(st);
  return `${head('Optimisation', `${esc(st.cpuName || 'Processeur')} · ${st.cores} cœur(s) · ${goOf(st.ram.total)} de RAM`)}
  <div class="page-body">
    <div class="card opt-hero">
      <div><h2>${all ? 'Puissance max activée' : 'Puissance max'}</h2>
        <p>${all ? 'Tous les réglages de vitesse sont en place. Les profils déjà ouverts en profitent entièrement après une réouverture.' : 'Applique d’un coup tous les réglages ci-dessous et vide les caches des profils fermés. Les connexions et les cookies ne bougent pas.'}</p></div>
      <div class="oa">${st.active ? `<button class="btn" data-act="opt-undo" ${busy ? 'disabled' : ''}>Annuler</button>` : ''}
        <button class="btn primary" data-act="opt-max" ${busy ? 'disabled' : ''}>${o.busy === 'max' ? '<span class="spin"></span>Optimisation…' : `${ic('bolt')}${all ? 'Relancer' : 'Activer'}`}</button></div>
    </div>
    <div class="card opt-stats">
      ${optStat('Processeur', `${st.cpu} %`, st.cpu)}
      ${optStat(`RAM · ${goOf(st.ram.free)} libres`, `${ramPct} %`, ramPct)}
      ${st.disk ? optStat(`Disque · ${goOf(st.disk.free)} libres`, `${diskPct} %`, diskPct) : optStat('Disque', '—', null)}
      ${optStat('Profils ouverts', st.open, null)}
    </div>
    ${advice.length ? `<div class="card opt-advice">${advice.map((a) => `<div>${a}</div>`).join('')}</div>` : ''}
    ${histCard(o.hist)}
    <div class="grid2">
      <div class="card">
        <div class="card-head"><div><h3>Réglages</h3></div></div>
        ${tg('autoOptim', s.autoOptim !== false, 'Optimisation automatique', 'Toutes les 2 h, et dès que le VPS sature : onglets inutiles fermés, RAM rendue si elle manque, réglages vérifiés.')}
        ${tg('ongletsAuto', s.ongletsAuto !== false, 'Fermer les onglets inutiles', 'Chaque compte garde la page DotB et sa page Vinted. Pages vides, Google et doublons sont fermés, jamais une annonce en cours.')}
        ${tg('ventesDabord', s.ventesDabord !== false, 'Les comptes qui vendent d’abord', 'Ils s’ouvrent et se réparent en premier. Si la RAM est pleine, GB ferme un compte qui n’a rien vendu en 30 jours, puis le rouvre quand il y a de la place.')}
        ${tg('heuresVente', s.heuresVente !== false, 'Heures de vente protégées', 'De 18 h à 23 h : aucune fermeture pour la RAM ni entretien, et les pannes de DotB sont réparées deux fois plus vite.')}
        ${st.defender ? `<div class="setrow"><div class="st"><b>Antivirus plus discret</b><span>Les analyses de Windows Defender visent 20 % du processeur au maximum. La protection reste active.</span></div><div class="toggle ${st.defender.calm ? 'on' : ''}" data-act="opt-def"></div></div>` : ''}
        ${tg('uiPriority', s.uiPriority, 'GB Browser passe en premier', 'L’interface reste réactive même quand les profils travaillent.')}
        ${tg('lightMode', s.lightMode, 'Mode léger', 'Les profils cachés sans DotB automatique ralentissent, et les navigateurs passent après le reste. Si un warm se bloque sur un profil déjà ouvert, coupe-le.')}
        ${tg('ecoRam', s.ecoRam !== false, 'Économie de RAM', 'Un processus par site, cache limité à 100 Mo.')}
        ${tg('memorySaver', s.memorySaver !== false, 'Veille des onglets inactifs', 'Les onglets Vinted et DotB ne dorment jamais.')}
        ${sys.supported ? pill(sys.power, 'Windows en performances élevées', 'Le processeur ne ralentit plus pour économiser l’énergie.') + pill(sys.effects, 'Animations Windows coupées', 'Surtout utile à distance. Complet après une reconnexion à Windows.') : ''}
        <div class="setrow"><div class="st"><b>Caches des profils fermés</b><span>Libère du disque. Les pages se rechargent un peu plus lentement la première fois.</span></div>
          <button class="btn sm" data-act="opt-clean" ${busy ? 'disabled' : ''}>${o.busy === 'clean' ? '<span class="spin"></span>' : ''}Vider</button></div>
      </div>
      <div style="display:flex;flex-direction:column;gap:16px;min-width:0">${ramCard()}<div class="card table-card">
        <div class="card-head"><div><h3>Ce qui consomme le plus</h3></div><div class="ha"><button class="btn sm" data-act="opt-top" ${o.topBusy ? 'disabled' : ''}>${o.topBusy ? '<span class="spin"></span>' : ic('refresh')}Mesurer</button></div></div>
        ${o.top && o.top.length ? `<table><thead><tr><th>Programme</th><th>Processeur</th><th>RAM</th></tr></thead><tbody>${o.top.map((x) => `<tr><td>${esc(PROC_NAMES[x.name] || x.name)}${x.n > 1 ? ` <span class="muted">×${x.n}</span>` : ''}</td><td>${String(x.cpu).replace('.', ',')} %</td><td>${goOf(x.ram)}</td></tr>`).join('')}</tbody></table>`
          : `<div class="opt-advice">${o.topBusy ? 'Mesure en cours…' : sys.supported ? 'Clique sur Mesurer.' : 'Disponible sous Windows.'}</div>`}
      </div></div>
    </div>
  </div>`;
};

Object.assign(ACTIONS, {
  'opt-set': async (el) => { const k = el.dataset.k; await gb.invoke('settings:save', { [k]: !el.classList.contains('on') }); },
  'opt-top': () => loadTop(),
  'opt-def': async (el) => {
    const on = !el.classList.contains('on'); toast('Réglage de Windows Defender…');
    const r = await gb.invoke('optim:defender', on); await loadOptim(true);
    toast(r && r.ok ? (on ? 'Antivirus plus discret' : 'Réglage d’origine remis') : (r && r.error) || 'Impossible', r && r.ok ? 'ok' : 'err');
  },
  'opt-max': async () => {
    S.optim.busy = 'max'; render();
    let r; try { r = await gb.invoke('optim:max'); } catch (e) { r = { ok: false, error: e.message }; }
    S.optim.busy = ''; await loadOptim(true);
    if (!r || !r.ok) return toast((r && r.error) || 'Optimisation impossible', 'err');
    const miss = r.system.supported && !r.system.power ? ' Windows a refusé le mode performances élevées.' : '';
    toast(`Puissance max activée, ${goOf(r.freed)} libérés.${r.reopen ? ' Ferme et rouvre tes profils pour en profiter.' : ''}${miss}`, miss ? 'err' : 'ok');
    loadTop();
  },
  'opt-undo': async () => {
    S.optim.busy = 'undo'; render();
    let r; try { r = await gb.invoke('optim:undo'); } catch (e) { r = { ok: false, error: e.message }; }
    S.optim.busy = ''; await loadOptim(true);
    toast(r && r.ok ? 'Réglages d’avant remis' : (r && r.error) || 'Annulation impossible', r && r.ok ? 'ok' : 'err');
  },
  'opt-clean': async () => {
    S.optim.busy = 'clean'; render();
    let r; try { r = await gb.invoke('optim:clean'); } catch (e) { r = null; }
    S.optim.busy = ''; await loadOptim();
    toast(r && r.freed >= 0 ? `${goOf(r.freed)} libérés sur ${r.profiles} profil(s) fermé(s)` : 'Nettoyage impossible', r && r.freed >= 0 ? 'ok' : 'err');
  },
});
