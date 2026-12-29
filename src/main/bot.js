'use strict';
// Bot Discord : pilote GB Browser depuis un salon (/gb …), sans dépendance.
// Sécurité : seules les personnes reliées avec le code affiché dans GB peuvent agir ; un seul serveur ;
// uniquement ouvrir, fermer et consulter. Les autres commandes du bot ne sont jamais modifiées.
const crypto = require('crypto');
const API = 'https://discord.com/api/v10';
const MARK = 'Piloter GB Browser';
const PERMS = 1024 + 2048 + 16384 + 32768; // voir le salon, écrire, intégrer des liens, joindre des images
const EPHEMERAL = 64;
const FATAL = { 4004: 'Token du bot refusé par Discord', 4010: 'Shard invalide', 4011: 'Bot trop gros pour une seule connexion', 4012: 'Version Discord non prise en charge', 4013: 'Intents invalides', 4014: 'Intents non autorisés' };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const target = (name, description) => ({ type: 1, name, description, options: [
  { type: 3, name: 'groupe', description: 'Un groupe de profils', autocomplete: true },
  { type: 3, name: 'profil', description: 'Un seul profil', autocomplete: true }] });
const command = (name) => ({ name, type: 1, description: MARK, contexts: [0], default_member_permissions: '0', options: [
  { type: 1, name: 'etat', description: 'Processeur, RAM et profils ouverts' },
  target('ouvrir', 'Ouvrir un groupe ou un profil'), target('fermer', 'Fermer un groupe ou un profil'),
  { type: 1, name: 'historique', description: 'Courbes des dernières 24 h' },
  { type: 1, name: 'salon', description: 'Afficher l’état en direct dans ce salon' },
  { type: 1, name: 'lier', description: 'Autoriser ton compte avec le code affiché dans GB', options: [{ type: 3, name: 'code', description: 'Code à 8 chiffres', required: true }] }] });

class Bot {
  /** cfg() → objet enregistré { guildId, owners, live, commandId } ; saveCfg() l'enregistre ; act : actions de GB. */
  constructor({ cfg, saveCfg, act, log = () => {}, onChange = () => {}, fetchFn = (...a) => fetch(...a), WS = globalThis.WebSocket }) {
    Object.assign(this, { cfg, saveCfg, act, log, onChange, fetchFn, WS });
    this.status = { state: 'off' }; this.run = 0; this.code = null;
  }
  set(state, extra = {}) { this.status = { state, ...extra }; this.onChange(); }

  async api(method, path, body, { file, auth = true } = {}) {
    for (let i = 0; i < 4; i++) {
      const headers = auth ? { Authorization: `Bot ${this.token}` } : {};
      let data;
      if (file) {
        data = new FormData();
        data.append('payload_json', JSON.stringify(body));
        data.append('files[0]', new Blob([file.data], { type: 'image/png' }), file.name);
      } else if (body !== undefined) { headers['Content-Type'] = 'application/json'; data = JSON.stringify(body); }
      const res = await this.fetchFn(API + path, { method, headers, body: data, signal: AbortSignal.timeout(20000) });
      if (res.status === 429) { const j = await res.json().catch(() => ({})); await sleep(Math.min(30000, (Number(j.retry_after) || 1) * 1000 + 100)); continue; }
      const j = res.status === 204 ? null : await res.json().catch(() => null);
      if (res.ok) return j;
      const e = new Error((j && j.message) || `Discord : erreur ${res.status}`); e.status = res.status; e.code = j && j.code; throw e;
    }
    throw new Error('Discord demande de ralentir');
  }
  invite() { return this.app ? `https://discord.com/oauth2/authorize?client_id=${this.app.id}&scope=bot%20applications.commands&permissions=${PERMS}` : ''; }

  async start(token) {
    this.stop();
    const run = ++this.run;
    this.token = token;
    this.set('connecting');
    let wait = 5000;
    for (;;) {
      try {
        this.app = await this.api('GET', '/applications/@me');
        const guilds = (await this.api('GET', '/users/@me/guilds')).map((g) => ({ id: g.id, name: g.name }));
        if (run !== this.run) return;
        const info = { bot: this.app.name, guilds, invite: this.invite() };
        if (this.app.interactions_endpoint_url) return this.set('error', { ...info, error: 'Ce bot envoie déjà ses commandes à un site (Interactions Endpoint URL). Crée un bot à part pour GB.' });
        const c = this.cfg();
        let g = guilds.find((x) => x.id === c.guildId);
        if (!g && guilds.length === 1) { g = guilds[0]; c.guildId = g.id; c.owners = []; c.live = null; this.saveCfg(); }
        if (!g) return this.set(guilds.length ? 'choose' : 'noguild', info);
        this.info = { ...info, guild: g.name };
        await this.register(g.id);
        if (run !== this.run) return;
        this.gateway = (await this.api('GET', '/gateway/bot')).url;
        if (run === this.run) this.connect(run);
        return;
      } catch (e) {
        if (run !== this.run) return;
        if (e.status === 401) return this.set('error', { error: FATAL[4004] });
        if (e.status === 403) return this.set('error', { ...this.info, invite: this.invite(), error: 'Le bot n’a pas le droit d’ajouter des commandes : réinvite-le avec le lien ci-dessous.' });
        this.set('retry', { ...this.info, error: 'Discord injoignable, nouvel essai…' });
        await sleep(wait); wait = Math.min(300000, wait * 2);
        if (run !== this.run) return;
      }
    }
  }
  stop() {
    this.run++;
    clearInterval(this.beat); clearTimeout(this.firstBeat); clearTimeout(this.retry); clearInterval(this.liveTimer);
    const ws = this.ws; this.ws = null; this.session = null;
    if (ws) try { ws.close(1000); } catch {}
    if (this.status.state !== 'off') this.set('off');
  }

  // Ajoute UNE commande (jamais de remplacement en bloc) ; si « gb » est déjà pris par autre chose, « gbrowser »
  async register(guildId) {
    const base = `/applications/${this.app.id}`;
    const all = [...await this.api('GET', `${base}/guilds/${guildId}/commands`), ...await this.api('GET', `${base}/commands`)];
    const name = all.some((c) => c.name === 'gb' && c.description !== MARK) ? 'gbrowser' : 'gb';
    const r = await this.api('POST', `${base}/guilds/${guildId}/commands`, command(name));
    this.commandId = r.id; this.info.command = name;
  }

  // ── Connexion permanente ──
  connect(run, tries = 0) {
    const resume = !!(this.session && this.session.url);
    const ws = this.ws = new this.WS(`${resume ? this.session.url : this.gateway}/?v=10&encoding=json`);
    let acked = true, ready = false;
    const send = (op, d) => { try { ws.send(JSON.stringify({ op, d })); } catch {} };
    const heartbeat = () => { if (!acked) return ws.close(4000); acked = false; send(1, this.seq ?? null); };
    let closed = false;
    const again = (code) => {
      if (closed) return; closed = true;
      if (run !== this.run || this.ws !== ws) return; // connexion remplacée : ne pas toucher à la nouvelle
      clearInterval(this.beat); clearTimeout(this.firstBeat); clearInterval(this.liveTimer);
      if (FATAL[code]) { this.set('error', { ...this.info, error: FATAL[code] }); return; }
      if ([4007, 4009].includes(code) || tries >= 3) this.session = null;
      this.set('retry', { ...this.info, error: 'Connexion coupée, reconnexion…' });
      const n = ready ? 0 : tries + 1;
      this.retry = setTimeout(() => { if (run === this.run) this.connect(run, n); }, Math.min(300000, 2000 * 2 ** n) * (0.8 + Math.random() * 0.4));
    };
    ws.addEventListener('close', (e) => again(e.code));
    ws.addEventListener('error', () => { try { ws.close(); } catch {} again(0); });
    ws.addEventListener('message', (ev) => {
      let m; try { m = JSON.parse(ev.data); } catch { return; }
      if (run !== this.run || this.ws !== ws) return;
      if (m.s != null) this.seq = m.s;
      if (m.op === 10) {
        this.firstBeat = setTimeout(() => { heartbeat(); this.beat = setInterval(heartbeat, m.d.heartbeat_interval); }, m.d.heartbeat_interval * Math.random());
        if (resume) send(6, { token: this.token, session_id: this.session.id, seq: this.seq });
        else send(2, { token: this.token, intents: 0, properties: { os: process.platform, browser: 'gb-browser', device: 'gb-browser' } });
      } else if (m.op === 11) acked = true;
      else if (m.op === 1) { acked = true; heartbeat(); }
      else if (m.op === 7) { ws.close(4000); again(4000); }
      else if (m.op === 9) { if (!m.d) this.session = null; setTimeout(() => { ws.close(4000); again(4000); }, 1500); }
      else if (m.op === 0 && (m.t === 'READY' || m.t === 'RESUMED')) {
        ready = true;
        if (m.t === 'READY') this.session = { id: m.d.session_id, url: m.d.resume_gateway_url };
        this.set('on', this.info);
        this.updateLive(); clearInterval(this.liveTimer); this.liveTimer = setInterval(() => this.updateLive(), 300e3);
      } else if (m.op === 0 && m.t === 'INTERACTION_CREATE') this.interaction(m.d).catch((e) => this.log(`Bot Discord : ${e.message}`, 'warn'));
    });
  }

  // ── Code de liaison : 8 chiffres, 10 min, 5 essais ──
  newCode() { this.code = { v: String(crypto.randomInt(0, 1e8)).padStart(8, '0'), until: Date.now() + 600e3, left: 5 }; return this.code.v; }
  tryCode(v) {
    const c = this.code;
    if (!c || Date.now() > c.until) { this.code = null; return false; }
    const a = Buffer.from(String(v).replace(/\s/g, '').padEnd(8).slice(0, 8)), b = Buffer.from(c.v);
    if (a.length === b.length && crypto.timingSafeEqual(a, b)) { this.code = null; return true; }
    if (--c.left <= 0) this.code = null;
    return false;
  }

  reply(i, type, data) { return this.api('POST', `/interactions/${i.id}/${i.token}/callback`, { type, data }, { auth: false }); }
  say(i, content) { return this.reply(i, 4, { content, flags: EPHEMERAL, allowed_mentions: { parse: [] } }); }

  async interaction(i) {
    if (!i.data || i.data.id !== this.commandId || i.guild_id !== this.cfg().guildId) return; // une autre commande du bot
    const user = i.member && i.member.user;
    if (!user || user.bot) return;
    const sub = (i.data.options || [])[0] || {}, opts = sub.options || [];
    const c = this.cfg(), allowed = (c.owners || []).some((o) => o.id === user.id);
    if (i.type === 4) { // suggestions pendant la frappe
      const f = opts.find((o) => o.focused);
      return this.reply(i, 8, { choices: allowed && f ? this.act.suggest(f.name, String(f.value || ''), sub.name).slice(0, 25) : [] });
    }
    if (i.type !== 2) return;
    if (sub.name === 'lier') {
      if (allowed) return this.say(i, 'Ton compte est déjà autorisé.');
      if (!this.tryCode((opts[0] || {}).value || '')) { this.onChange(); return this.say(i, 'Code faux ou expiré. Prends-en un nouveau dans GB : Paramètres › Bot Discord.'); }
      c.owners = [...(c.owners || []), { id: user.id, name: user.global_name || user.username }]; this.saveCfg();
      this.log(`Bot Discord : ${user.username} peut maintenant piloter GB`, 'success'); this.onChange();
      return this.say(i, 'C’est bon, tu peux piloter GB. Essaie `/' + this.info.command + ' etat`.');
    }
    if (!allowed) return this.say(i, 'Ton compte n’est pas autorisé à piloter GB.');
    if (sub.name === 'ouvrir' || sub.name === 'fermer') {
      const get = (n) => (opts.find((o) => o.name === n) || {}).value;
      const g = get('groupe'), p = get('profil');
      if (!!g === !!p) return this.say(i, 'Choisis un groupe ou un profil, pas les deux.');
      const msg = this.act[sub.name]({ groupe: g, profil: p });
      this.log(`Bot Discord : ${user.username} → ${sub.name} ${g || p}`);
      return this.say(i, msg);
    }
    await this.reply(i, 5, { flags: EPHEMERAL }); // la réponse peut prendre quelques secondes
    let out;
    try {
      if (sub.name === 'etat') out = { embeds: [this.act.embed()] };
      else if (sub.name === 'historique') out = await this.liveBody();
      else if (sub.name === 'salon') {
        const old = c.live, body = await this.liveBody();
        const m = await this.api('POST', `/channels/${i.channel_id}/messages`, body.json, { file: body.file });
        c.live = { channel: i.channel_id, message: m.id }; this.saveCfg(); this.onChange();
        if (old) this.api('DELETE', `/channels/${old.channel}/messages/${old.message}`).catch(() => {});
        out = { content: 'L’état de GB s’affiche ici, mis à jour toutes les 5 min.' };
      }
    } catch (e) { out = { content: e.status === 403 ? 'Le bot n’a pas le droit d’écrire dans ce salon. Donne-lui : voir le salon, envoyer des messages, intégrer des liens, joindre des fichiers.' : `Ça n’a pas marché : ${e.message}` }; }
    if (out) await this.api('PATCH', `/webhooks/${this.app.id}/${i.token}/messages/@original`, out.json || out, { file: out.file, auth: false });
  }

  async liveBody() {
    const png = await this.act.chart().catch(() => null), embed = this.act.embed();
    if (!png) return { json: { embeds: [embed], attachments: [] } };
    return { json: { embeds: [{ ...embed, image: { url: 'attachment://gb-24h.png' } }], attachments: [{ id: 0, filename: 'gb-24h.png' }] }, file: { name: 'gb-24h.png', data: png } };
  }
  async updateLive() {
    const c = this.cfg(), live = c.live;
    if (!live || this.updating) return;
    this.updating = true;
    try {
      const b = await this.liveBody();
      await this.api('PATCH', `/channels/${live.channel}/messages/${live.message}`, b.json, { file: b.file });
    } catch (e) {
      if (e.status === 404 || e.status === 403) { c.live = null; this.saveCfg(); this.onChange(); this.log('Bot Discord : le message d’état n’existe plus, refais « salon » dans Discord', 'warn'); }
    } finally { this.updating = false; }
  }
}
module.exports = { Bot, command, MARK };
