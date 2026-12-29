const { app, net } = require('electron'); const exts = require('../src/main/extensions'); const fs = require('fs'), os = require('os'), path = require('path'); const { spawnSync } = require('child_process');
app.whenReady().then(() => { const req = net.request({ url: exts.crxUrl('ancgmmmephcjikpmffmfinnlpamekedn'), redirect: 'follow' }); const c = [];
  req.on('response', (res) => { res.on('data', (d) => c.push(Buffer.from(d))); res.on('end', () => {
    const buf = Buffer.concat(c), z = path.join(os.tmpdir(), 'd.zip'); fs.writeFileSync(z, exts.parseCrx ? exts.parseCrx(buf).zip : buf.slice(12 + buf.readUInt32LE(8)));
    const go = (n, cmd, args, env) => { const o = path.join(os.tmpdir(), 'o-' + n); fs.mkdirSync(o, { recursive: true }); const t = Date.now(); const r = spawnSync(cmd, args(o), { encoding: 'utf8', env }); console.log('DIAG', n, 'code', r.status, 'ms', Date.now() - t, 'files', fs.readdirSync(o).length, 'manifest', fs.existsSync(path.join(o, 'manifest.json')), (r.stderr || '').replace(/\s+/g, ' ').slice(0, 300)); };
    const ps = (o) => ['-NoProfile', '-NonInteractive', '-Command', `Expand-Archive -LiteralPath '${z}' -DestinationPath '${o}' -Force`];
    const env = { ...process.env }; for (const k of Object.keys(env)) if (/^psmodulepath$/i.test(k)) delete env[k];
    go('ps', 'powershell', ps); go('ps-propre', 'powershell', ps, env);
    go('tar', path.join(process.env.SystemRoot, 'System32', 'tar.exe'), (o) => ['-xf', z, '-C', o]); app.exit(0);
  }); }); req.end(); });
