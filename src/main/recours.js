'use strict';
// Lit la réponse de Vinted à un recours. Ne devine jamais : au moindre doute, 'a_lire' (l'utilisateur lit lui-même).
const plat = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[’`]/g, "'").replace(/\s+/g, ' ').trim().toLowerCase();
const lignes = (t) => String(t || '').split('\n').map(plat).filter((l) => l.length >= 15);

const ACCEPTE = /compte (a ete|est|sera|vient d'etre) (de nouveau |a nouveau )?(debloque|retabli|reactive|restaure)|(avons|a) (debloque|retabli|reactive|restaure) (ton|votre) compte|(peux|pouvez) (desormais |maintenant )?(a nouveau|de nouveau) (utiliser|acceder|vendre|publier|modifier|mettre|ajouter)|(decision|blocage|restriction) (a ete|est) (annulee?|levee?)|account (has been|was|is) (now )?(unblocked|unlocked|reinstated|restored)/;
const REFUSE = /(maintenons|maintenir|avons maintenu|confirmons|avons confirme) [^.]{0,60}(decision|blocage|suspension)|(decision|blocage|suspension) (est|a ete|reste|sera) (maintenue?|confirmee?)|(compte|acces) (reste|restera|demeure) (definitivement )?(bloque|suspendu|desactive)|(recours|appel|contestation|reclamation|demande) (a ete|est|n'a pas ete|n'est pas) (rejetee?|refusee?|acceptee?|retenue?)|(appeal|complaint) (was|has been|is) (rejected|denied|declined)|decision (has been|was|is) upheld/;
const NEGATION = /(n'a pas ete|n'est pas|ne sera pas|n'avons pas|ne peut pas|ne pouvons pas|ne peux pas|ne pouvez pas|not been|if|si (ton|votre|ta|la)|not) [^.]{0,40}$/;
const SUJET = /recours|contest|decision|reexamin|reclamation|appel|debloqu|blocage|bloque|preuve|piece d'identite|justificatif|appeal/;
const ACCEPTE_REFUS = /(recours|appel|contestation|reclamation|demande) (a ete|est) (acceptee?|retenue?)/;

/** texte : la conversation maintenant ; avant : la même au moment du recours ; mien : le texte envoyé par l'utilisateur. */
function lire(texte, avant, mien = '') {
  const connu = new Set([...lignes(avant), ...lignes(mien)]);
  const neuf = lignes(texte).filter((l) => !connu.has(l) && !plat(mien).includes(l));
  const sans = (l, re) => { const m = re.exec(l); return m && !NEGATION.test(l.slice(0, m.index)) ? m : null; };
  const oui = neuf.filter((l) => sans(l, ACCEPTE) || ACCEPTE_REFUS.test(l)), non = avant ? neuf.filter((l) => REFUSE.test(l) && !ACCEPTE_REFUS.test(l)) : []; // sans « avant », le message du ban lui-même passerait pour un refus
  const extrait = (l) => (l[0] || '').slice(0, 220);
  if (oui.length && !non.length) return { etat: 'accepte', extrait: extrait(oui) };
  if (non.length && !oui.length) return { etat: 'refuse', extrait: extrait(non) };
  if (oui.length || non.length) return { etat: 'a_lire', extrait: extrait([...oui, ...non]) };
  const autre = avant ? neuf.filter((l) => l.length >= 40 && SUJET.test(l)) : [];
  return autre.length ? { etat: 'a_lire', extrait: extrait(autre) } : { etat: 'attente', extrait: '' };
}
module.exports = { lire };
