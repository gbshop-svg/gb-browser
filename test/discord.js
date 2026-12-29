const assert = require('assert');
const { Discord, LoadWatch, validUrl, catOf } = require('../src/main/discord');
const ok = 'https://discord.com/api/webhooks/123456789012345678/' + 'a'.repeat(68);
assert(validUrl(ok) && validUrl(ok.replace('discord.com', 'ptb.discord.com')));
for (const bad of ['', 'http://discord.com/api/webhooks/123456/' + 'a'.repeat(68), 'https://evil.com/?https://discord.com/api/webhooks/123456/' + 'a'.repeat(68), 'https://discord.com.evil.com/api/webhooks/123456/' + 'a'.repeat(68), ok + '/../x']) assert(!validUrl(bad), bad);
assert.strictEqual(catOf('Profil planté'), 'crash'); assert.strictEqual(catOf('Contrôle du matin'), 'info');
(async () => {
  const sent = []; let first = true, url = ok;
  const mk = (fetchFn) => new Discord({ getUrl: () => url, getCats: () => ({ order: false }), machine: 'VPS-1', delay: 20, fetchFn });
  const res = (status, j = {}) => ({ ok: status < 300, status, json: async () => j });
  const d = mk(async (u, o) => { if (first) { first = false; return res(429, { retry_after: 0.5 }); } sent.push(JSON.parse(o.body)); return res(204); });
  for (let i = 0; i < 12; i++) d.alert('Profil planté', 'P' + i);
  assert.strictEqual(d.alert('Profil planté', 'P0'), false, 'répétition');
  assert.strictEqual(d.alert('Nouvelle commande Vinted', '1'), false, 'catégorie coupée');
  assert.strictEqual(d.alert('Contrôle du matin', 'x'), false, 'infos coupées par défaut');
  await new Promise((r) => setTimeout(r, 2500));
  assert.deepStrictEqual(sent.map((m) => m.embeds.length), [10, 2]);
  assert.deepStrictEqual(sent[0].allowed_mentions, { parse: [] }); assert.strictEqual(sent[0].embeds[0].footer.text, 'VPS-1');
  const gone = await mk(async () => res(404)).test(ok); assert(!gone.ok && /supprimé/.test(gone.error) && !gone.error.includes('webhooks/'));
  url = ''; assert.strictEqual(d.alert('Profil planté', 'z'), false, 'sans lien');
  // VPS saturé : pas avant 5 min, pas deux fois dans l'heure
  const a = []; const w = new LoadWatch((t) => a.push(t)); let t = 1e13; const s = (c, n) => { for (let i = 0; i < n; i++) w.sample(c, 50, t += 60e3); };
  s(95, 4); s(20, 1); s(95, 4); assert.deepStrictEqual(a, []); s(95, 20); assert.deepStrictEqual(a, ['VPS saturé']); s(20, 10); s(95, 10);
  assert.deepStrictEqual(a, ['VPS saturé', 'VPS de nouveau fluide']);
  console.log('DISCORD OK');
})().catch((e) => { console.log('ECHEC', e.stack); process.exit(1); });
