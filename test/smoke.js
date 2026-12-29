// Lance GB Browser avec 34 profils fictifs (aucun vrai compte, aucun vrai navigateur).
const http = require('http'), fs = require('fs'), path = require('path'), os = require('os'), assert = require('assert');
const { app, BrowserWindow } = require('electron');
const ud = fs.mkdtempSync(path.join(os.tmpdir(), 'gb-test-'));
app.setPath('userData', ud); app.commandLine.appendSwitch('user-data-dir', ud);
const D = path.join(ud, 'GBBrowser'); fs.mkdirSync(D, { recursive: true });
fs.writeFileSync(path.join(D, 'store.json'), JSON.stringify({ profiles: Array.from({ length: 34 }, (_, i) => ({ id: 't' + i, num: i + 1, name: 'Test ' + i, dir: path.join(D, 'profiles', 't' + i), proxy: '', tags: [], status: 'none' })), extensions: [], settings: { autoUpdate: false, nightShein: false, nightlyRestart: false, morningCheck: { enabled: false } } }));
const T = Date.now(); fs.writeFileSync(path.join(D, 'history.json'), JSON.stringify(Array.from({ length: 1430 }, (_, i) => i).filter((i) => i < 500 || i > 620).map((i) => [T - (1430 - i) * 60e3, Math.round(45 + 40 * Math.sin(i / 160)), Math.round(60 + 15 * Math.sin(i / 300)), i < 300 ? 3 : i < 900 ? 9 : 5])));
let stall = false, polls = 0; const errs = [];
const servers = [1, 2, 3, 4, 5].map((i) => http.createServer((q, r) => { if (stall && i === 1) return setTimeout(() => r.end('{}'), 1500); r.end('{}'); }).listen(10000 + i, '127.0.0.1'));
const get = http.get; http.get = function (o, ...a) { if (o && o.path === '/json/version' && o.timeout === 600) polls++; return get.call(this, o, ...a); };
app.on('web-contents-created', (_, wc) => wc.on('console-message', (e) => { if (e.level === 'error' && !/ERR_|Failed to load resource/.test(e.message)) errs.push(e.message); }));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
app.whenReady().then(async () => {
  try {
    // caches et cookies fictifs : t0 est ouvert, t9 est fermé
    for (const t of ['t0', 't9']) for (const f of ['Default/Cache/x', 'Default/Network/Cookies', 'Default/Local Storage/y']) { const q = path.join(D, 'profiles', t, f); fs.mkdirSync(path.dirname(q), { recursive: true }); fs.writeFileSync(q, 'abc'); }
    fs.mkdirSync(D,{recursive:true});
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
    for (const pg of ['profiles', 'proxies', 'extensions', 'journal', 'settings', 'health', 'accounts', 'sync', 'dotb', 'optim']) assert(await js(`goPage('${pg}'); return document.querySelector('#main').innerText.length > 20`), 'page ' + pg);
    assert(await js("goPage('settings'); return !!document.querySelector('[data-k=lightMode]')"), 'réglage mode léger');
    await js("document.querySelector('[data-k=lightMode]').click()"); await wait(900);
    assert.strictEqual(await js("return S.data.settings.lightMode === true && S.data.logs.length > 0"), true, 'mode léger enregistré');
    // page redessinée par morceaux = page neuve, sur chaque page et après changements
    const same = `const m=document.querySelector('#main');const norm=(h)=>{const t=document.createElement('template');t.innerHTML=h;return t.innerHTML};`;
    for (const pg of ['profiles', 'settings', 'health', 'journal', 'optim']) assert(await js(`${same} goPage('${pg}'); await new Promise(r=>setTimeout(r,1500)); S.search='Test 1'; S.healthSearch='1'; S.logFilter='error'; render(); S.search=''; S.healthSearch=''; S.logFilter='all'; render(); const a=m.innerHTML; drawnPage=null; render(); return a===m.innerHTML`), 'rendu partiel différent : ' + pg);
    const t = await js(`goPage('profiles'); const full=()=>{drawnPage=null;render()}; const time=(f)=>{const t=performance.now();for(let i=0;i<60;i++){S.data.profiles[i%34].busy='x'+i;f();document.body.offsetHeight}return Math.round((performance.now()-t)/60*10)/10}; time(render); return {avant:time(full),apres:time(render)}`); console.log('ms par mise à jour de la page Profils :', t);
    // groupes
    await js("await gb.invoke('profile:setGroup',['t0','t1','t9'],'Matin <1>'); await gb.invoke('profile:setGroup',['t2'],'Soir')"); await wait(900);
    assert.deepStrictEqual(await js("goPage('profiles'); const n=()=>document.querySelectorAll('[data-row]').length; const chips=[...document.querySelectorAll('[data-act=group-show]')]; chips[0].click(); const a=n(); const btn=!!document.querySelector('[data-act=group-open]'); return [chips.map(c=>c.textContent.trim()),a,btn]"), [['Matin <1> 2/3', 'Soir 1/1'], 3, true], 'groupes');
    await js("ACTIONS['group-rename'](); document.querySelector('#gr-name').value='Lot 1'; document.querySelector('#gr-ok').click()"); await wait(900);
    assert.deepStrictEqual(await js("return [S.group, S.data.profiles.filter(p=>p.group==='Lot 1').length, document.querySelectorAll('[data-row]').length]"), ['Lot 1', 3, 3], 'renommage');
    if (process.env.SHOT) { await wait(400); fs.writeFileSync(process.env.SHOT.replace('.png', '-groupes.png'), (await win.webContents.capturePage()).toPNG()); }
    await js("await gb.invoke('profile:setGroup',['t0','t1','t9'],'')"); await wait(900);
    assert.deepStrictEqual(await js("return [S.group, document.querySelectorAll('[data-row]').length]"), ['', 34], 'groupe vidé');
    // Discord : mauvais lien refusé, lien jamais donné à l'interface
    assert.strictEqual((await js("return await gb.invoke('discord:save','https://evil.com/x')")).ok, false);
    assert(await js("goPage('settings'); return !!document.querySelector('#set-discord') && !('discordHook' in S.data.settings)"), 'carte Discord');
    // historique : 24 h, coupure visible, image pour Discord
    const hist = await js("return await gb.invoke('optim:history')"); assert(hist.length > 250 && hist.length < 290, 'historique ' + hist.length);
    const png = await js("const h=await gb.invoke('optim:history'); return await histPng(h)"); assert(png.startsWith('data:image/png') && png.length > 20000, 'image'); if (process.env.SHOT) fs.writeFileSync(process.env.SHOT.replace('.png', '-discord.png'), Buffer.from(png.split(',')[1], 'base64'));
    assert(await js("goPage('optim'); await loadHist(); const c=document.querySelector('.hist svg'); const ok=c.querySelectorAll('path').length===12; const r=c.getBoundingClientRect(); c.dispatchEvent(new MouseEvent('mousemove',{bubbles:true,clientX:r.left+r.width*.9,clientY:r.top+60})); const tip=document.querySelector('.hist-tip'); ACTIONS['hist-table'](); const rows=document.querySelectorAll('.card table tr').length; ACTIONS['hist-table'](); return ok && /Processeur/.test(tip.textContent) && rows>20"), 'courbes');
    // recherche rapide
    assert.deepStrictEqual(await js("document.dispatchEvent(new KeyboardEvent('keydown',{key:'k',ctrlKey:true,bubbles:true})); const q=document.querySelector('#quick-q'); const f=(v)=>{q.value=v;q.dispatchEvent(new Event('input',{bubbles:true}));return document.querySelector('.qi b')?.textContent}; return [f('12'),f('p007'),f('sante'),f('optim'),f('zzzz')]"), ['Test 11', 'Test 6', 'Santé', 'Optimisation', undefined], 'recherche');
    if (process.env.SHOT) { await js("const q=document.querySelector('#quick-q'); q.value='test 1'; q.dispatchEvent(new Event('input',{bubbles:true}))"); await wait(300); fs.writeFileSync(process.env.SHOT.replace('.png', '-recherche.png'), (await win.webContents.capturePage()).toPNG()); }
    assert(await js("const q=document.querySelector('#quick-q'); q.value='parametres'; q.dispatchEvent(new Event('input',{bubbles:true})); q.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true})); return S.page==='settings' && !document.querySelector('.quick')"), 'Entrée');
    // bot : token invalide refusé, rien de secret côté interface
    assert.strictEqual((await js("return await gb.invoke('bot:save','abc')")).ok, false);
    assert(await js("return !!document.querySelector('#set-bot') && !('botToken' in S.data.settings) && !('botCfg' in S.data.settings)"), 'carte bot');
    // la croix cache la fenêtre, GB continue
    win.close(); await wait(500); assert(!win.isDestroyed() && !win.isVisible(), 'la croix doit cacher');
    assert((await js("return await histPng(await gb.invoke('optim:history'))")).length > 20000, 'image fenêtre cachée');
    app.emit('second-instance'); await wait(500); assert(win.isVisible(), 'relancer GB doit réafficher');
    // puissance max puis annulation
    const sys0 = await js("return (await gb.invoke('optim:status',{system:true})).system");
    const mx = await js("return await gb.invoke('optim:max')"); console.log('max :', JSON.stringify(mx)); assert(mx.ok);
    if (process.platform === 'win32') assert(mx.system.effects, 'animations non coupées');
    assert(!fs.existsSync(path.join(D, 'profiles/t9/Default/Cache')), 'cache du profil fermé'); assert(fs.existsSync(path.join(D, 'profiles/t0/Default/Cache/x')), 'profil ouvert touché');
    for (const t9 of ['Default/Network/Cookies', 'Default/Local Storage/y']) assert(fs.existsSync(path.join(D, 'profiles/t9', t9)), 'données de connexion touchées');
    assert((await js("return await gb.invoke('optim:max')")).ok); // 2e clic : la sauvegarde d'origine doit rester
    if (process.env.SHOT) { await js("goPage('optim'); await loadOptim(true); await loadHist(); await loadTop()"); await wait(1500); fs.writeFileSync(process.env.SHOT, (await win.webContents.capturePage()).toPNG()); }
    const top = await js("return await gb.invoke('optim:top')"); console.log('processus :', JSON.stringify(top.slice(0, 4))); if (process.platform === 'win32') assert(top.length > 3, 'processus Windows');
    assert((await js("return await gb.invoke('optim:undo')")).ok);
    assert.deepStrictEqual(await js("return (await gb.invoke('optim:status',{system:true})).system"), sys0, 'Windows non remis comme avant');
    assert.strictEqual(await js("return (await gb.invoke('gb:state')).settings.uiPriority"), false, 'réglages non remis');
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
