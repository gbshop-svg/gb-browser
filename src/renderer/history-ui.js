/* GB Browser — courbes des dernières 24 h (page Optimisation et salon Discord) */
'use strict';
const H = { w: 1080, left: 46, right: 14, top: 28, ph: 92, gap: 34, bottom: 24, step: 300e3, day: 24 * 3600e3 };
const HIST_ROWS = [{ k: 'cpu', label: 'Processeur', unit: ' %', max: 100 }, { k: 'ram', label: 'RAM', unit: ' %', max: 100 }, { k: 'open', label: 'Profils ouverts', unit: '' }];
const H_HEIGHT = H.top + HIST_ROWS.length * H.ph + (HIST_ROWS.length - 1) * H.gap + H.bottom;
const histNow = () => Math.ceil(Date.now() / 60e3) * 60e3; // à la minute : la courbe n'est pas redessinée pour rien
const histHour = (t) => new Date(t).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });

// Trois petits graphiques empilés sur la même échelle de temps : une mesure par graphique, une seule couleur.
function histSvg(data, { dark = false, now = histNow() } = {}) {
  const c = dark ? { line: '#338ced', text: '#f4f4f5', soft: '#a1a1aa', grid: '#2a2a2e' } : { line: '#257de0', text: '#111827', soft: '#5b6472', grid: '#e5e7eb' };
  const t0 = now - H.day, W = H.w - H.left - H.right, x = (t) => H.left + ((t - t0) / H.day) * W;
  const last = data[data.length - 1] || {};
  const out = [`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${H.w} ${H_HEIGHT}" font-family="Inter, 'Segoe UI', Arial, sans-serif" role="img" aria-label="Processeur, RAM et profils ouverts sur 24 h">`];
  HIST_ROWS.forEach((r, i) => {
    const y0 = H.top + i * (H.ph + H.gap), top = r.max || Math.max(4, Math.ceil(Math.max(0, ...data.map((d) => d[r.k])) / 4) * 4), y = (v) => y0 + H.ph * (1 - v / top);
    out.push(`<text x="${H.left}" y="${y0 - 10}" font-size="13" font-weight="600" fill="${c.text}">${r.label}</text>`);
    if (last.t != null) out.push(`<text x="${H.w - H.right}" y="${y0 - 10}" font-size="13" text-anchor="end" fill="${c.soft}">maintenant ${last[r.k]}${r.unit} · max ${Math.max(...data.map((d) => d[r.k]))}${r.unit}</text>`);
    for (const v of [0, top / 2, top]) out.push(`<line x1="${H.left}" x2="${H.w - H.right}" y1="${y(v)}" y2="${y(v)}" stroke="${c.grid}"/><text x="${H.left - 8}" y="${y(v) + 4}" font-size="11" text-anchor="end" fill="${c.soft}">${v}</text>`);
    // Un trou de plus de 15 min (GB fermé) coupe la courbe au lieu de la relier
    const parts = []; let cur = null, prev = null;
    for (const d of data) { if (!cur || d.t - prev.t > 900e3) { cur = []; parts.push(cur); } cur.push(d); prev = d; }
    for (const p of parts) {
      const pts = p.map((d) => `${x(d.t).toFixed(1)},${y(d[r.k]).toFixed(1)}`);
      if (p.length === 1) out.push(`<circle cx="${pts[0].split(',')[0]}" cy="${pts[0].split(',')[1]}" r="3" fill="${c.line}"/>`);
      else out.push(`<path d="M${pts.join('L')}L${x(p[p.length - 1].t).toFixed(1)},${y(0)}L${x(p[0].t).toFixed(1)},${y(0)}Z" fill="${c.line}" fill-opacity=".1"/><path d="M${pts.join('L')}" fill="none" stroke="${c.line}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>`);
    }
  });
  const first = new Date(t0); first.setMinutes(0, 0, 0);
  for (let t = +first + 3600e3; t < now; t += 3600e3) if (new Date(t).getHours() % 3 === 0) out.push(`<text x="${x(t).toFixed(1)}" y="${H_HEIGHT - 6}" font-size="11" text-anchor="middle" fill="${c.soft}">${new Date(t).getHours()} h</text>`);
  return out.join('') + '</svg>';
}

function histCard(data) {
  const has = data && data.length > 1;
  return `<div class="card">
    <div class="card-head"><div><h3>Dernières 24 h</h3><div class="hs">Une mesure par minute, tant que GB est ouvert.</div></div>
      ${has ? `<div class="ha"><button class="btn sm" data-act="hist-table">${S.optim.table ? 'Voir les courbes' : 'Voir les chiffres'}</button></div>` : ''}</div>
    ${!has ? '<div class="opt-advice">Les courbes arrivent après une dizaine de minutes.</div>'
      : S.optim.table ? histTable(data) : `<div class="hist">${histSvg(data, { dark: !document.body.classList.contains('light') })}</div>`}
  </div>`;
}
function histTable(data) {
  const by = new Map();
  for (const d of data) { const k = Math.floor(d.t / 3600e3); if (!by.has(k)) by.set(k, []); by.get(k).push(d); }
  const avg = (l, k) => Math.round(l.reduce((a, d) => a + d[k], 0) / l.length);
  return `<table><thead><tr><th>Heure</th><th>Processeur (moyenne)</th><th>RAM (moyenne)</th><th>Profils ouverts (max)</th></tr></thead><tbody>${[...by].reverse().map(([k, l]) => `<tr><td>${histHour(k * 3600e3)}</td><td>${avg(l, 'cpu')} %</td><td>${avg(l, 'ram')} %</td><td>${Math.max(...l.map((d) => d.open))}</td></tr>`).join('')}</tbody></table>`;
}
ACTIONS['hist-table'] = () => { S.optim.table = !S.optim.table; render(); };

// Survol : trait vertical + valeurs à cette heure-là
let histTip = null;
function histHide() { if (histTip) { histTip.forEach((e) => e.remove()); histTip = null; } }
document.addEventListener('mousemove', (e) => {
  const svg = e.target.closest && e.target.closest('.hist svg'), data = S.optim && S.optim.hist;
  if (!svg || !data || !data.length) return histHide();
  const r = svg.getBoundingClientRect(), k = r.width / H.w, now = histNow();
  const t = now - H.day + (((e.clientX - r.left) / k - H.left) / (H.w - H.left - H.right)) * H.day;
  const d = data.reduce((a, b) => (Math.abs(b.t - t) < Math.abs(a.t - t) ? b : a));
  if (Math.abs(d.t - t) > 900e3) return histHide();
  if (!histTip) { histTip = ['hist-line', 'hist-tip'].map((c) => { const el = document.createElement('div'); el.className = c; document.body.appendChild(el); return el; }); }
  const [line, tip] = histTip, px = r.left + (H.left + ((d.t - now + H.day) / H.day) * (H.w - H.left - H.right)) * k;
  Object.assign(line.style, { left: `${px}px`, top: `${r.top + H.top * k}px`, height: `${(H_HEIGHT - H.top - H.bottom) * k}px` });
  tip.innerHTML = `<b>${histHour(d.t)}</b><br>Processeur ${d.cpu} %<br>RAM ${d.ram} %<br>${d.open} profil(s) ouvert(s)`;
  Object.assign(tip.style, { left: `${px + 12 + 170 > innerWidth ? px - 170 : px + 12}px`, top: `${e.clientY + 12}px` });
});
document.addEventListener('scroll', histHide, true);

// Image PNG pour Discord (fond clair, comme un document)
async function histPng(data) {
  if (!data || data.length < 2) return null;
  const img = new Image(), pad = 20, k = 1.5;
  img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(histSvg(data).replace('<svg ', `<svg width="${H.w}" height="${H_HEIGHT}" `));
  await img.decode();
  const c = document.createElement('canvas'); c.width = (H.w + pad * 2) * k; c.height = (H_HEIGHT + pad * 2) * k;
  const g = c.getContext('2d'); g.scale(k, k); g.fillStyle = '#ffffff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(img, pad, pad, H.w, H_HEIGHT);
  return c.toDataURL('image/png');
}
