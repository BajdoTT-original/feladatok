// Feladatok – indító: ha van letöltött, újabb app-csomag (frissítés), azt indítja, különben a beépítettet.
const { app } = require('electron');
const path = require('path');
const ofs = require('original-fs');

app.setName('Feladatok');
const BUNDLED = require('./package.json').version;
const cmp = (a, b) => { const x = a.split('.').map(Number), y = b.split('.').map(Number); for (let i = 0; i < 3; i++) { if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) - (y[i] || 0); } return 0; };

let entry = path.join(__dirname, 'main.js');
try {
  const dir = path.join(app.getPath('userData'), 'app-update');
  const curFile = path.join(dir, 'current.json');
  const cur = JSON.parse(ofs.readFileSync(curFile, 'utf8'));
  const asar = path.join(dir, cur.file);
  if (cur.version && cmp(cur.version, BUNDLED) > 0 && ofs.existsSync(asar)) {
    if (!cur.ok) {
      cur.attempts = (cur.attempts || 0) + 1;
      ofs.writeFileSync(curFile, JSON.stringify(cur));
    }
    if (cur.ok || cur.attempts <= 2) entry = path.join(asar, 'main.js');   // 2 sikertelen indítás után visszaáll a beépítettre
  }
} catch (_) { /* nincs frissítés */ }

global.FELADATOK_BUNDLED = BUNDLED;
require(entry);
