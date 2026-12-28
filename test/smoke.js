// Lance GB Browser avec 34 profils fictifs (aucun vrai compte, aucun vrai navigateur).
const http = require('http'), fs = require('fs'), path = require('path'), os = require('os'), assert = require('assert');
const { app, BrowserWindow } = require('electron');
const ud = fs.mkdtempSync(path.join(os.tmpdir(), 'gb-test-'));
app.setPath('userData', ud); app.commandLine.appendSwitch('user-data-dir', ud);
const D = path.join(ud, 'GBBrowser'); fs.mkdirSync(D, { recursive: true });
fs.writeFileSync(path.join(D, 'store.json'), JSON.stringify({ profiles: Array.from({ length: 34 }, (_, i) => ({ id: 't' + i, num: i + 1, name: 'Test ' + i, dir: path.join(D, 'profiles', 't' + i), proxy: '', tags: [], status: 'none' })), extensions: [], settings: { autoUpdate: false, nightShein: false, nightlyRestart: false, morningCheck: { enabled: false } } }));
let stall = false, polls = 0; const errs = [];
const servers = [1, 2, 3, 4, 5].map((i) => http.createServer((q, r) => { if (stall && i === 1) return setTimeout(() => r.end('{}'), 1500); r.end('{}'); }).listen(10000 + i, '127.0.0.1'));
const get = http.get; http.get = function (o, ...a) { if (o && o.path === '/json/version' && o.timeout === 600) polls++; return get.call(this, o, ...a); };
app.on('web-contents-created', (_, wc) => wc.on('console-message', (_e, l, m) => { if (l >= 3 && !/ERR_|Failed to load resource/.test(m)) errs.push(m); }));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
app.whenReady().then(async () => {
  try {
    await wait(9000);
    const win = BrowserWindow.getAllWindows()[0], js = (x) => win.webContents.executeJavaScript(`(async()=>{${x}})()`);
    const open = () => js("return (await gb.invoke('gb:state')).profiles.filter(p=>p.open).length");
    assert.strictEqual(await open(), 5, 'profils ouverts');
    const p0 = polls; await wait(30000); console.log('tests de profils en 30 s :', polls - p0); assert(polls - p0 < 120);
    stall = true; await wait(4500); stall = false; await wait(1500);
    assert.strictEqual(await open(), 5, 'profil lent déclaré fermé à tort');
    servers[4].closeAllConnections(); servers[4].close(); await wait(16000);
    assert.strictEqual(await open(), 4, 'fermeture réelle non détectée');
    // chaque page s'affiche ; le journal survit aux mises à jour
    for (const pg of ['profiles', 'proxies', 'extensions', 'journal', 'settings', 'health', 'accounts', 'sync', 'dotb']) assert(await js(`goPage('${pg}'); return document.querySelector('#main').innerText.length > 20`), 'page ' + pg);
    assert(await js("goPage('settings'); return !!document.querySelector('[data-k=lightMode]')"), 'réglage mode léger');
    await js("document.querySelector('[data-k=lightMode]').click()"); await wait(900);
    assert.strictEqual(await js("return S.data.settings.lightMode === true && S.data.logs.length > 0"), true, 'mode léger enregistré');
    // fenêtre réduite puis rouverte : l'interface rattrape son retard
    win.minimize(); await wait(500); await js("await gb.invoke('settings:save',{theme:'dark'})"); await wait(800); win.restore(); win.show(); win.focus(); await wait(1200);
    assert.strictEqual(await js('return S.data.settings.theme'), 'dark', 'rattrapage après réduction');
    assert.deepStrictEqual(errs, []);
    const log = fs.readFileSync(path.join(ud, 'gb-debug.log'), 'utf8'); assert(!/ERREUR|Promesse rejet/.test(log), log);
    js("gb.invoke('settings:save',{theme:'light'})"); await wait(60);
    app.once('will-quit', () => {});
    process.on('exit', () => { const s = JSON.parse(fs.readFileSync(path.join(D, 'store.json'))); if (s.settings.theme !== 'light' || s.profiles.length !== 34) { console.log('ECHEC sauvegarde à la fermeture'); process.exitCode = 1; } else console.log('SMOKE OK'); });
    app.quit();
  } catch (e) { console.log('ECHEC', e.stack); app.exit(1); }
});
require('../src/main/index.js');
