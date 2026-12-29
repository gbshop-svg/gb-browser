const { app, net } = require('electron'); const exts = require('../src/main/extensions'); const fs = require('fs'), os = require('os'), path = require('path');
const dl = (url) => new Promise((resolve, reject) => { const req = net.request({ url, redirect: 'follow' }); const c = []; let n = 0;
  req.on('response', (res) => { const s = res.statusCode; res.on('data', (d) => c.push(Buffer.from(d))); res.on('end', () => resolve({ s, type: res.headers['content-type'], buf: Buffer.concat(c) })); }); req.on('error', reject); req.end(); });
app.whenReady().then(async () => {
  for (const id of ['ancgmmmephcjikpmffmfinnlpamekedn', 'cjpalhdlnbpafiamejdnhcphjbkeiagm', 'ddkjiahejlhfcafbddmgiahcphecmpfh']) try {
    const r = await dl(exts.crxUrl(id)); console.log('DIAG', process.versions.electron, id.slice(0, 6), r.s, r.type, r.buf.length, r.buf.slice(0, 4).toString('latin1'));
    if (r.buf.length > 100) { const d = path.join(os.tmpdir(), 'x' + Date.now()); const m = await exts.installFromBuffer(r.buf, d); console.log('DIAG install', !!m.manifest, m.manifest && m.manifest.version); }
  } catch (e) { console.log('DIAG err', process.versions.electron, id.slice(0, 6), e.message); }
  app.exit(0);
});
