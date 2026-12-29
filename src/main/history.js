'use strict';
// Historique de la machine : une mesure par minute, gardée 24 h, dans son propre fichier.
const fs = require('fs');
const DAY = 24 * 3600e3;

class History {
  constructor(file) {
    this.file = file; this.rows = []; this.evts = []; this.dirty = 0;
    try { const j = JSON.parse(fs.readFileSync(file, 'utf8')), r = Array.isArray(j) ? j : j.rows; if (Array.isArray(j.evts)) this.evts = j.evts.filter((x) => Array.isArray(x) && Number.isFinite(x[0]) && x.length === 4).map((x) => [x[0], ...x.slice(1).map(String)]); if (Array.isArray(r)) this.rows = r.filter((x) => Array.isArray(x) && x.length === 4 && x.every(Number.isFinite)); } catch {}
  }
  add(cpu, ram, open, now = Date.now()) {
    this.rows.push([now, cpu, ram, open]);
    while (this.rows.length && this.rows[0][0] < now - DAY) this.rows.shift();
    if (++this.dirty >= 10) this.save();
  }
  /** Plantages, proxys coupés, VPS saturé : gardés 24 h, pour le bilan du matin. */
  event(type, titre, texte, now = Date.now()) {
    this.evts.push([now, type, String(titre).slice(0, 80), String(texte || '').slice(0, 120)]);
    this.evts = this.evts.filter((e) => e[0] >= now - DAY).slice(-60);
    this.dirty++;
  }
  events(now = Date.now()) { return this.evts.filter((e) => e[0] >= now - DAY); }
  save() {
    if (!this.dirty) return;
    this.dirty = 0;
    try { fs.writeFileSync(this.file + '.tmp', JSON.stringify({ rows: this.rows, evts: this.evts })); fs.renameSync(this.file + '.tmp', this.file); } catch {}
  }
  /** Moyennes par tranche de 5 min : [{ t, cpu, ram, open }]. Une tranche sans mesure (GB fermé) est absente. */
  series(step = 300e3, now = Date.now()) {
    const by = new Map();
    for (const [t, cpu, ram, open] of this.rows) {
      if (t < now - DAY || t > now) continue;
      const k = Math.floor(t / step) * step, g = by.get(k) || { t: k, cpu: 0, ram: 0, open: 0, n: 0 };
      g.cpu += cpu; g.ram += ram; g.open = Math.max(g.open, open); g.n++; by.set(k, g);
    }
    return [...by.values()].sort((a, b) => a.t - b.t).map((g) => ({ t: g.t, cpu: Math.round(g.cpu / g.n), ram: Math.round(g.ram / g.n), open: g.open }));
  }
}
module.exports = { History };
