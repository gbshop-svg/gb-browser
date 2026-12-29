// Les secrets chiffrés par l'ancien moteur doivent rester lisibles avec le nouveau.
// electron test/coffre.js ecrire <dossier>   puis   electron test/coffre.js lire <dossier>
const { app, safeStorage } = require('electron'); const fs = require('fs'), path = require('path');
const [mode, dir] = process.argv.slice(-2); app.setPath('userData', dir);
app.whenReady().then(() => {
  const f = path.join(dir, 'secret.b64'); let ok = safeStorage.isEncryptionAvailable();
  if (mode === 'ecrire') fs.writeFileSync(f, safeStorage.encryptString('test-éà-123').toString('base64'));
  else ok = ok && safeStorage.decryptString(Buffer.from(fs.readFileSync(f, 'utf8'), 'base64')) === 'test-éà-123';
  console.log('COFFRE', mode, process.versions.electron, ok ? 'OK' : 'ECHEC'); process.exitCode = ok ? 0 : 1; setTimeout(() => app.quit(), 1500);
}).catch((e) => { console.log('ECHEC', e.stack); app.exit(1); });
