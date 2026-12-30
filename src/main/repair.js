'use strict';
// Réparation automatique des pages Vinted bloquées (erreur, page figée ou plantée).
// Un essai doux, puis un essai fort ; l'utilisateur n'est prévenu que si les deux ont raté.
// Une page qui demande quelque chose (connexion, vérification) n'est PAS une panne : on n'y touche pas.
const PAUSE = 2 * 3600e3;

class Repair {
  /** deps : list() → profils à surveiller, probe(p) → 'ok' | 'skip' | motif de panne, soft(p, motif), hard(p), notify(titre, texte), log(texte, type), code(p) */
  constructor(deps) { this.d = deps; this.st = new Map(); this.running = false; this.general = false; this.last = []; }
  note(p, text, ok) { this.last.unshift({ at: Date.now(), code: this.d.code(p), text, ok }); this.last.length = Math.min(this.last.length, 6); }
  async tick(now = Date.now()) {
    if (this.running) return;
    this.running = true;
    try {
      const ps = this.d.list(), down = [];
      let seen = 0;
      for (const p of ps) {
        const r = await this.d.probe(p).catch(() => 'skip');
        if (r === 'skip') continue;
        seen++;
        if (r !== 'ok') { down.push([p, r]); continue; }
        const s = this.st.get(p.id);
        if (s && s.step) { this.d.log(`${this.d.code(p)} : page Vinted réparée`, 'success'); this.note(p, 'Page Vinted réparée', true); }
        if (this.d.fixed) this.d.fixed(p);
        this.st.delete(p.id);
      }
      // Tout tombe en même temps : c'est Internet ou Vinted, relancer 30 profils ne ferait qu'aggraver
      if (down.length >= 3 && down.length * 2 > seen) {
        if (!this.general) { this.general = true; this.d.notify('Vinted ne répond plus', `${down.length} profils sur ${seen} affichent une erreur en même temps : GB attend que ça revienne, sans rien relancer.`); }
        return;
      }
      this.general = false;
      for (const [p, why] of down) {
        const s = this.st.get(p.id) || { bad: 0, step: 0, until: 0 };
        this.st.set(p.id, s);
        if (now < s.until) continue;
        if (++s.bad < 2) continue; // une seule mesure ne suffit pas
        if (s.step === 0) {
          s.step = 1; this.d.log(`${this.d.code(p)} : ${why} → je recharge Vinted`, 'warn');
          await this.d.soft(p, why).catch(() => {});
        } else if (s.step === 1) {
          s.step = 2; this.d.log(`${this.d.code(p)} : ${why}, toujours bloqué → je relance le profil`, 'warn');
          await this.d.hard(p).catch(() => {});
        } else {
          s.step = 0; s.bad = 0; s.until = now + PAUSE;
          this.note(p, 'Toujours bloqué après deux essais', false);
          this.d.notify('Profil bloqué', `${this.d.code(p)} ${p.name} : ${why}. Rechargé puis relancé, sans succès. Regarde-le sur le Mur.`);
        }
      }
    } finally { this.running = false; }
  }
}
module.exports = { Repair };
