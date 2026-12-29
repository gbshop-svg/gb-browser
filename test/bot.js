// Faux Discord : vérifie qui peut commander, le code de liaison, la reconnexion et que rien d'autre n'est touché.
const assert = require('assert'); const { Bot, MARK } = require('../src/main/bot');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const calls = []; let sockets = []; let existing = [], appExtra = {}, guilds = [{ id: 'G1', name: 'Mon serveur' }], forbid = false;
class WS { constructor(url) { this.url = url; this.h = {}; this.sent = []; sockets.push(this); setTimeout(() => this.emit('message', { data: JSON.stringify({ op: 10, d: { heartbeat_interval: 60 } }) }), 1); }
  addEventListener(k, f) { (this.h[k] = this.h[k] || []).push(f); } emit(k, e) { (this.h[k] || []).forEach((f) => f(e)); }
  send(x) { const m = JSON.parse(x); this.sent.push(m); if (m.op === 1 && !this.mute) this.emit('message', { data: '{"op":11}' }); if (m.op === 2) this.disp('READY', { session_id: 'S', resume_gateway_url: 'wss://resume' }); if (m.op === 6) this.disp('RESUMED', {}); }
  disp(t, d) { this.emit('message', { data: JSON.stringify({ op: 0, s: 1, t, d }) }); } close(code) { if (this.dead) return; this.dead = true; setTimeout(() => this.emit('close', { code: code || 1000 }), 1); } }
const fetchFn = async (url, o) => { const p = url.replace('https://discord.com/api/v10', ''); let body = o.body; if (body instanceof FormData) body = { form: [...body.keys()], ...JSON.parse(body.get('payload_json')) }; else if (body) body = JSON.parse(body);
  calls.push({ m: o.method, p, body, auth: !!o.headers.Authorization });
  const ok = (j) => ({ ok: true, status: j ? 200 : 204, json: async () => j });
  if (p === '/applications/@me') return ok({ id: 'APP', name: 'groupebarbaray', ...appExtra });
  if (p === '/users/@me/guilds') return ok(guilds); if (p === '/gateway/bot') return ok({ url: 'wss://gw' });
  if (p.endsWith('/commands') && o.method === 'GET') return ok(p.includes('/guilds/') ? existing : []);
  if (p.endsWith('/commands')) return ok({ id: 'CMD' });
  if (/^\/channels\/.*messages/.test(p) && forbid) return { ok: false, status: 403, json: async () => ({ message: 'Missing Access' }) };
  if (/^\/channels\/.*messages$/.test(p)) return ok({ id: 'MSG' }); return ok(null); };
let cfg = {}; const did = [];
const act = { suggest: () => [{ name: 'Matin', value: 'Matin' }], ouvrir: (o) => { did.push(['ouvrir', o]); return 'ok'; }, fermer: (o) => { did.push(['fermer', o]); return 'ok'; }, embed: () => ({ title: 'GB' }), chart: async () => Buffer.from('png') };
const bot = new Bot({ cfg: () => cfg, saveCfg() {}, act, fetchFn, WS });
let n = 0; const cmd = async (sub, options = [], { user = 'U1', guild = 'G1', id = 'CMD', type = 2 } = {}) => { const from = calls.length; sockets.at(-1).disp('INTERACTION_CREATE', { id: 'I' + ++n, token: 'T', type, guild_id: guild, channel_id: 'C1', member: { user: { id: user, username: user } }, data: { id, options: [{ name: sub, options }] } }); await wait(15); return calls.slice(from); };
const text = (c) => c[0] && c[0].body.data.content;
(async () => {
  await bot.start('tok'); await wait(20);
  assert.strictEqual(bot.status.state, 'on'); assert.strictEqual(cfg.guildId, 'G1');
  const reg = calls.filter((c) => c.m === 'POST' && c.p.endsWith('/commands')); assert.strictEqual(reg.length, 1); assert(!calls.some((c) => c.m === 'PUT')); assert.strictEqual(reg[0].body.name, 'gb'); assert.strictEqual(reg[0].body.default_member_permissions, '0');
  const g = [{ name: 'groupe', value: 'Matin' }];
  assert(/pas autorisé/.test(text(await cmd('ouvrir', g)))); assert.strictEqual(did.length, 0);
  assert(/faux/.test(text(await cmd('lier', [{ name: 'code', value: '00000000' }]))), 'aucun code créé');
  let code = bot.newCode(); const bad = code === '11111111' ? '2' : '11111111';
  for (let i = 0; i < 5; i++) await cmd('lier', [{ name: 'code', value: bad }]);
  assert(/faux/.test(text(await cmd('lier', [{ name: 'code', value: code }]))), 'bloqué après 5 essais');
  code = bot.newCode(); assert(/bon/.test(text(await cmd('lier', [{ name: 'code', value: code }]))));
  assert(/faux/.test(text(await cmd('lier', [{ name: 'code', value: code }], { user: 'U2' }))), 'code à usage unique');
  await cmd('ouvrir', g); assert.deepStrictEqual(did, [['ouvrir', { groupe: 'Matin', profil: undefined }]]);
  assert(/pas les deux/.test(text(await cmd('fermer', [...g, { name: 'profil', value: 'x' }]))));
  await cmd('ouvrir', g, { user: 'U2' }); await cmd('ouvrir', g, { guild: 'G2' }); await cmd('ouvrir', g, { id: 'AUTRE' }); assert.strictEqual(did.length, 1, 'inconnu, autre serveur ou autre commande');
  assert.deepStrictEqual((await cmd('ouvrir', [{ name: 'groupe', value: '', focused: true }], { type: 4, user: 'U2' }))[0].body.data.choices, [], 'pas de noms aux inconnus');
  assert.strictEqual((await cmd('ouvrir', [{ name: 'groupe', value: '', focused: true }], { type: 4 }))[0].body.data.choices.length, 1);
  const s = await cmd('salon'); const post = s.find((c) => c.p === '/channels/C1/messages'); assert(post.body.form.includes('files[0]')); assert.deepStrictEqual(cfg.live, { channel: 'C1', message: 'MSG' });
  assert(calls.filter((c) => c.p.startsWith('/interactions') || c.p.startsWith('/webhooks')).every((c) => !c.auth), 'token du bot envoyé pour rien');
  // coupure → reprise, puis battement sans réponse → reconnexion
  sockets.at(-1).close(1006); await wait(2600); assert.strictEqual(sockets.length, 2); assert(sockets[1].url.startsWith('wss://resume')); assert.strictEqual(bot.status.state, 'on');
  sockets[1].mute = true; await wait(2900); assert.strictEqual(sockets.length, 3); assert.strictEqual(bot.status.state, 'on');
  forbid = true; await bot.updateLive(); assert.strictEqual(cfg.live, null); forbid = false;
  sockets[2].close(4004); await wait(20); assert.strictEqual(bot.status.state, 'error'); await wait(2600); assert.strictEqual(sockets.length, 3, 'pas de boucle sur un token refusé');
  // /gb déjà pris par le bot existant ; bot branché sur un site ; plusieurs serveurs
  existing = [{ name: 'gb', description: 'autre chose' }]; await bot.start('tok'); await wait(20); assert.strictEqual(bot.info.command, 'gbrowser');
  appExtra = { interactions_endpoint_url: 'https://x' }; await bot.start('tok'); assert.strictEqual(bot.status.state, 'error'); appExtra = {};
  guilds = [{ id: 'A', name: 'a' }, { id: 'B', name: 'b' }]; cfg = {}; await bot.start('tok'); assert.strictEqual(bot.status.state, 'choose');
  bot.stop(); assert.strictEqual(bot.status.state, 'off'); console.log('BOT OK'); process.exit(0);
})().catch((e) => { console.log('ECHEC', e.stack); process.exit(1); });
