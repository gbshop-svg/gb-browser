const assert = require('assert'), { lire } = require('../src/main/recours.js');
const ban = "Vinted\nTon compte a été bloqué définitivement pour activité automatisée.\nTu peux faire appel de cette décision dans les 6 mois.\nNotre décision est maintenue sauf recours de ta part.";
const mien = 'Je vous demande de réexaminer cette décision et de rétablir mon compte si aucun contenu illicite n’est établi.';
const e = (s, avant = ban) => lire(ban + '\n' + mien + '\n' + s, avant, mien).etat;
assert.strictEqual(e(''), 'attente'); assert.strictEqual(e('Il y a 2 jours\nHier à 14 h 20, message reçu'), 'attente');
for (const s of ['Bonne nouvelle : ton compte a été débloqué.', 'Tu peux désormais à nouveau publier des articles.', 'Nous avons rétabli ton compte.', 'Ta contestation a été acceptée.', 'Your account has been reinstated.']) assert.strictEqual(e(s), 'accepte', s);
for (const s of ['Après examen, nous maintenons notre décision.', 'Ton compte restera définitivement bloqué.', 'Ton recours a été rejeté.', "Ta contestation n'a pas été acceptée.", 'Your appeal was rejected.']) assert.strictEqual(e(s), 'refuse', s);
for (const s of ["Ton compte n'a pas été débloqué pour le moment, merci d'envoyer une preuve d'achat.", 'Merci de nous envoyer un justificatif pour étudier ta contestation.', 'Nous avons bien reçu ton recours, il est en cours de traitement.', 'Ton compte a été débloqué.\nNous maintenons notre décision.']) assert.strictEqual(e(s), 'a_lire', s);
assert.strictEqual(e('', ''), 'attente'); // sans point de départ : le message du ban n'est jamais pris pour un refus
assert.strictEqual(lire(ban + '\nTon compte a été débloqué.', '', mien).etat, 'accepte');
console.log('RECOURS OK');
