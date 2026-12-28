// Windows : 200 passages d'icônes sur une vraie fenêtre ne doivent pas consommer de ressources.
const { spawn, execFileSync } = require('child_process');
const path = require('path'), os = require('os'), fs = require('fs'), assert = require('assert');
const wi = require('../src/main/winicon'), browsers = require('../src/main/browsers');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const count = (pid) => +execFileSync('powershell', ['-NoProfile', '-Command', `Add-Type -Namespace G -Name U -MemberDefinition '[DllImport("user32.dll")] public static extern uint GetGuiResources(System.IntPtr h, uint f);'; [G.U]::GetGuiResources((Get-Process -Id ${pid}).Handle, 1)`], { encoding: 'utf8' }).trim();
(async () => {
  const b = browsers.detect() || browsers.detectEdge(); assert(b, 'aucun navigateur');
  const ud = fs.mkdtempSync(path.join(os.tmpdir(), 'gbi-'));
  const child = spawn(b.path, [`--user-data-dir=${ud}`, '--no-first-run', 'about:blank'], { stdio: 'ignore' });
  await wait(10000);
  const o = { ico: path.join(__dirname, '../assets/icon.ico'), appId: 'GB.Profil.1', name: 'P001 Test', cmd: '' };
  let out = ''; wi.apply(child.pid, o); const ps = wi.proc(); ps.stdout.on('data', (d) => { out += d; });
  await wait(15000); console.log(out.trim());
  assert(/^ok \d+ [1-9]/m.test(out), 'aucune fenêtre traitée : ' + out);
  const before = count(ps.pid);
  for (let i = 0; i < 200; i++) wi.apply(child.pid, o);
  await wait(8000);
  const after = count(ps.pid), done = (out.match(/^ok /gm) || []).length;
  console.log({ before, after, done, last: out.trim().split(/\r?\n/).pop() });
  assert(done >= 201, 'passages manquants'); assert(after - before < 10, 'fuite de ressources');
  wi.stop(); child.kill(); console.log('WINICON OK'); process.exit(0);
})().catch((e) => { console.log('ECHEC', e.stack); process.exit(1); });
