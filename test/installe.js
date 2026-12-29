// Lance l'appli fabriquée (comme une fois installée) et vérifie qu'elle démarre sans erreur.
const { spawn, execFileSync } = require('child_process'); const fs = require('fs'), os = require('os'), path = require('path');
const ud = fs.mkdtempSync(path.join(os.tmpdir(), 'gb-inst-'));
fs.mkdirSync(path.join(ud, 'GBBrowser'), { recursive: true });
fs.writeFileSync(path.join(ud, 'GBBrowser/store.json'), JSON.stringify({ profiles: [], extensions: [], settings: { autoUpdate: false, autoStart: false } }));
const c = spawn(path.join(__dirname, '../dist/win-unpacked/GB Browser.exe'), ['--user-data-dir=' + ud], { stdio: 'ignore' });
setTimeout(() => {
  const f = path.join(ud, 'gb-debug.log'), log = fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : ''; console.log(log);
  const ok = c.exitCode === null && /démarré \(Electron 45/.test(log) && /DotB installée/.test(log) && !/ERREUR|Interface plantée|Promesse rejet|Erreur preload/.test(log);
  try { execFileSync('taskkill', ['/PID', String(c.pid), '/T', '/F']); } catch {}
  console.log(ok ? 'INSTALLE OK' : 'ECHEC'); process.exit(ok ? 0 : 1);
}, 25000);
