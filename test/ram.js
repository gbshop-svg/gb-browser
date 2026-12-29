const assert = require('assert'), { execSync, spawn } = require('child_process'), fs = require('fs'), os = require('os'), path = require('path'), o = require('../src/main/optimize.js');
const r = o.sumByProfile([{ pid: 1, ppid: 0, ram: 10, cmd: 'chrome.exe --user-data-dir=C:\\P\\ab --x' }, { pid: 2, ppid: 1, ram: 5, cmd: 'chrome.exe --type=renderer' }, { pid: 3, ppid: 2, ram: 1, cmd: '' }, { pid: 4, ppid: 0, ram: 7, cmd: '"chrome.exe" "--user-data-dir=C:\\P\\abc"' }, { pid: 5, ppid: 0, ram: 99, cmd: 'chrome.exe' }], { a: 'C:\\P\\ab', b: 'c:\\p\\ABC' });
assert.deepStrictEqual(r, { a: { ram: 16, n: 3 }, b: { ram: 7, n: 1 } });
(async () => { // un vrai Chrome, mesuré
  const exe = ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe', '/usr/bin/google-chrome'].find((x) => fs.existsSync(x)); if (!exe) return console.log('RAM OK (sans Chrome)');
  const d = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'gbram-')), 'profil'), c = spawn(exe, ['--user-data-dir=' + d, '--no-first-run', '--no-sandbox', 'about:blank'], { stdio: 'ignore' });
  await new Promise((x) => setTimeout(x, 9000)); const m = await o.ramByProfile({ p: d, vide: d + 'x' }); console.log(m);
  assert(m.p && m.p.n >= 3 && m.p.ram > 40e6 && m.p.ram < 3e9 && !m.vide); console.log('RAM OK');
  try { process.platform === 'win32' ? execSync(`taskkill /PID ${c.pid} /T /F`, { stdio: 'ignore' }) : c.kill('SIGKILL'); } catch {} process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
