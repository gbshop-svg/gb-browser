'use strict';
// Alertes sur Discord (webhook d'un salon). Le lien est un secret : jamais renvoyé à l'interface ni écrit dans le journal.
const HOOK_RE = /^https:\/\/(?:(?:ptb|canary)\.)?discord(?:app)?\.com\/api\/webhooks\/\d{5,25}\/[\w-]{20,200}$/;

// Catégorie de chaque alerte, d'après son titre
const CATS = {
  crash: ['Profil planté', 'Profil relancé', 'Relance suspendue', 'Mode nuit', 'Ouverture incomplète', 'Profil bloqué', 'Vinted ne répond plus', 'Automatisation arrêtée', 'À reconnecter à Vinted', 'Reconnecté à Vinted', 'Automatisations relancées', 'Profil débloqué', 'Profil de nouveau stable'],
  proxy: ['Proxy hors ligne', 'Proxy de nouveau en ligne', 'IP changée de pays', 'IP partagée entre comptes', 'Empreinte partagée'],
  account: ['Compte Vinted déconnecté', 'Restriction Vinted', 'Recours à envoyer'],
  recours: ['Compte banni à vie', 'Compte réhabilité', 'Recours accepté', 'Recours refusé', 'Recours : réponse à lire'],
  dotb: ['DotB : démarrage incomplet', 'DotB ne démarre pas', 'DotB hors ligne', 'Beaucoup de publications'],
  order: ['Nouvelle commande Vinted'],
  machine: ['Fermé pour la RAM', 'VPS saturé', 'VPS de nouveau fluide', 'Profils oubliés', 'Mise à jour installée'],
  info: [], // tout le reste (contrôle du matin, fin de chauffe, mise à jour prête…)
};
const DEFAULT_CATS = { crash: true, proxy: true, account: true, recours: true, dotb: true, order: true, machine: true, info: false };
const catOf = (title) => Object.keys(CATS).find((k) => CATS[k].includes(title)) || 'info';
const COLORS = { crash: 0xef4444, proxy: 0xf59e0b, account: 0xef4444, recours: 0x1e3a6e, dotb: 0xf59e0b, order: 0x22c55e, machine: 0xf97316, info: 0x64748b };

const validUrl = (u) => HOOK_RE.test(String(u || '').trim());
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function post(url, embeds, { fetchFn = fetch, tries = 4 } = {}) {
  for (let i = 0; i < tries; i++) {
    let res;
    try {
      res = await fetchFn(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'GB Browser', embeds, allowed_mentions: { parse: [] } }), signal: AbortSignal.timeout(15000) });
    } catch { await sleep(2000 * (i + 1)); continue; }
    if (res.ok) return { ok: true };
    if (res.status === 429) { // trop de messages : Discord dit combien de temps attendre
      const j = await res.json().catch(() => ({}));
      await sleep(Math.min(60000, Math.max(500, (Number(j.retry_after) || 2) * 1000)));
      continue;
    }
    if (res.status === 401 || res.status === 404) return { ok: false, gone: true, error: 'Discord ne reconnaît pas ce lien : le webhook a peut-être été supprimé' };
    if (res.status < 500) return { ok: false, error: `Discord a refusé le message (${res.status})` };
    await sleep(2000 * (i + 1));
  }
  return { ok: false, error: 'Discord ne répond pas' };
}

/** File d'envoi : regroupe les alertes proches (10 par message) et ignore les répétitions pendant 10 min. */
class Discord {
  constructor({ getUrl, getCats, machine, log = () => {}, delay = 4000, fetchFn }) {
    Object.assign(this, { getUrl, getCats, machine, log, delay, fetchFn });
    this.queue = []; this.seen = new Map(); this.timer = null; this.sending = false; this.lastError = '';
  }

  alert(title, body) {
    const cat = catOf(title);
    if (!{ ...DEFAULT_CATS, ...(this.getCats() || {}) }[cat] || !this.getUrl()) return false;
    const now = Date.now(), key = `${title}|${body}`;
    for (const [k, t] of this.seen) if (now - t > 600e3) this.seen.delete(k);
    if (this.seen.has(key)) return false;
    this.seen.set(key, now);
    this.queue.push(this.embed(title, body, cat));
    if (this.queue.length > 100) this.queue.shift();
    if (!this.timer && !this.sending) this.timer = setTimeout(() => this.flush(), this.delay);
    return true;
  }

  embed(title, body, cat) {
    return { title: String(title).slice(0, 250), description: String(body || '').slice(0, 1500), color: COLORS[cat], footer: { text: this.machine }, timestamp: new Date().toISOString() };
  }

  async flush() {
    this.timer = null; this.sending = true;
    try {
      while (this.queue.length) {
        const url = this.getUrl();
        if (!url) { this.queue = []; break; }
        const batch = [];
        let size = 0; // Discord refuse plus de 6000 caractères par message
        while (this.queue.length && batch.length < 10) {
          const n = this.queue[0].title.length + this.queue[0].description.length + this.machine.length;
          if (batch.length && size + n > 5500) break;
          size += n; batch.push(this.queue.shift());
        }
        const r = await post(url, batch, { fetchFn: this.fetchFn });
        if (!r.ok && r.error !== this.lastError) this.log(`Discord : ${r.error}`, 'warn');
        this.lastError = r.ok ? '' : r.error;
        if (r.gone) { this.queue = []; break; }
        if (this.queue.length) await sleep(1000);
      }
    } finally { this.sending = false; }
  }

  test(url) { return post(url, [this.embed('GB Browser est connecté', 'Les alertes arriveront dans ce salon.', 'order')], { fetchFn: this.fetchFn, tries: 2 }); }
}

/** Alerte « VPS saturé » : seulement si ça dure 5 min, puis une fois par heure au plus, et une quand ça redescend. */
class LoadWatch {
  constructor(onAlert) { this.onAlert = onAlert; this.high = 0; this.low = 0; this.alerted = 0; this.active = false; }
  sample(cpu, ram, now = Date.now()) {
    if (cpu >= 90 || ram >= 92) {
      this.high++; this.low = 0;
      if (this.high >= 5 && now - this.alerted > 3600e3) { this.alerted = now; this.active = true; this.onAlert('VPS saturé', `Processeur ${cpu} %, RAM ${ram} % depuis 5 minutes.`); }
    } else {
      this.high = 0;
      if (this.active && ++this.low >= 5) { this.active = false; this.low = 0; this.onAlert('VPS de nouveau fluide', `Processeur ${cpu} %, RAM ${ram} %.`); }
    }
  }
}

module.exports = { Discord, LoadWatch, validUrl, catOf, DEFAULT_CATS, CATS };
