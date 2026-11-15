// Feladatok – fő folyamat: ablak, tálca, mentés, napváltás (átvitel), határidő-értesítések
const { app, BrowserWindow, Tray, Menu, ipcMain, Notification, nativeImage, shell, dialog, powerMonitor } = require('electron');
const path = require('path');
const fs = require('fs');
const spell = require('./spell');
const crypto = require('crypto');
const ofs = require('original-fs');
const { net } = require('electron');
const APP_VERSION = require('./package.json').version;   // a ténylegesen futó app-csomag verziója
const UPDATE_BASE = process.env.FELADATOK_UPDATE_BASE || 'https://raw.githubusercontent.com/BajdoTT-original/feladatok/updates/';

const APP_ID = 'hu.bajdo.feladatok';
const AUTOSTART_ARG = '--autostart';

app.setName('Feladatok');
if (process.platform === 'win32') app.setAppUserModelId(APP_ID);

if (!app.requestSingleInstanceLock()) { app.quit(); }

let win = null;
let tray = null;
let quitting = false;
let data = null;
const DATA_FILE = () => path.join(app.getPath('userData'), 'feladatok-adatok.json');

const DEFAULT_SETTINGS = {
  reminders: { d1: true, h3: false, h1: true, m15: true },
  closeToTray: true,
  trayHintShown: false,
  shortcutsCreated: false,
  autostart: true,          // induljon a Windows-szal (alapból BE)
  showOnAutostart: true,    // Windows indulásakor az ablak is jelenjen meg
  spell: { enabled: true, tips: true },
  autoCap: true,            // nagy kezdőbetű a feladat nevében
  userWords: [],
  lastVersion: null,
  startHiddenOnce: false,
  bounds: null,
};

// ---------- dátum segédek (helyi idő) ----------
const pad = n => String(n).padStart(2, '0');
const ymd = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const parseYmd = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const dayDiff = (a, b) => Math.round((parseYmd(b) - parseYmd(a)) / 86400000);

// ---------- adat ----------
function loadData() {
  let raw = null;
  try { raw = JSON.parse(fs.readFileSync(DATA_FILE(), 'utf8')); } catch (_) {
    try { raw = JSON.parse(fs.readFileSync(DATA_FILE() + '.bak', 'utf8')); } catch (_) {}
  }
  data = {
    version: 1,
    tasks: Array.isArray(raw?.tasks) ? raw.tasks : [],
    settings: { ...DEFAULT_SETTINGS, ...(raw?.settings || {}), reminders: { ...DEFAULT_SETTINGS.reminders, ...(raw?.settings?.reminders || {}) }, spell: { ...DEFAULT_SETTINGS.spell, ...(raw?.settings?.spell || {}) } },
    notified: raw?.notified || {},
    lastBackup: raw?.lastBackup || null,
  };
}

let writeTimer = null;
function saveData(immediate = false) {
  clearTimeout(writeTimer);
  const doWrite = () => {
    try {
      const file = DATA_FILE();
      fs.mkdirSync(path.dirname(file), { recursive: true });
      const today = ymd(new Date());
      if (data.lastBackup !== today && fs.existsSync(file)) {
        fs.copyFileSync(file, file + '.bak');
        data.lastBackup = today;
      }
      const tmp = file + '.tmp';
      fs.writeFileSync(tmp, JSON.stringify(data, null, 1), 'utf8');
      fs.renameSync(tmp, file);
    } catch (e) { console.error('Mentési hiba', e); }
  };
  if (immediate) doWrite(); else writeTimer = setTimeout(doWrite, 250);
}

function broadcast() {
  if (win && !win.isDestroyed()) win.webContents.send('data:updated', { tasks: data.tasks, settings: data.settings });
  updateTray();
}

// ---------- átvitel: el nem végzett feladat a következő (mai) napra kerül ----------
function rollover() {
  const today = ymd(new Date());
  let changed = false;
  for (const t of data.tasks) {
    if (!t.done && t.date < today) {
      const diff = dayDiff(t.date, today);
      t.rolledDays = (t.rolledDays || 0) + diff;
      t.origDate = t.origDate || t.date;
      t.date = today;
      changed = true;
    }
  }
  return changed;
}

// ---------- határidő-értesítések ----------
function dueOf(t) {
  if (!t.deadlineDate) return null;
  const [h, m] = (t.deadlineTime || '23:59').split(':').map(Number);
  const d = parseYmd(t.deadlineDate); d.setHours(h, m, t.deadlineTime ? 0 : 59, 0);
  return d;
}

function alertsFor(t) {
  const due = dueOf(t);
  if (!due) return [];
  const r = data.settings.reminders;
  const list = [];
  if (t.deadlineTime) {
    if (r.d1) list.push({ key: 'd1', at: due - 24 * 3600e3 });
    if (r.h3) list.push({ key: 'h3', at: due - 3 * 3600e3 });
    if (r.h1) list.push({ key: 'h1', at: due - 3600e3 });
    if (r.m15) list.push({ key: 'm15', at: due - 15 * 60e3 });
  } else {
    // csak dátumos határidő: előző nap 9:00 és aznap 9:00
    const day = parseYmd(t.deadlineDate);
    if (r.d1) list.push({ key: 'd1', at: new Date(day.getTime() - 86400000).setHours(9, 0, 0, 0) });
    list.push({ key: 'day', at: new Date(day).setHours(9, 0, 0, 0) });
  }
  list.push({ key: 'due', at: +due });
  return list;
}

function humanLeft(ms) {
  const abs = Math.abs(ms);
  const min = Math.round(abs / 60000);
  let s;
  if (min < 60) s = `${Math.max(1, min)} perc`;
  else if (min < 48 * 60) s = `${Math.round(min / 60)} óra`;
  else s = `${Math.round(min / 1440)} nap`;
  return s;
}

const CAT_NAME = { fo: 'Fő feladat', napi: 'Napi feladat', kiosztott: 'Kiosztott munka' };

function checkDeadlines() {
  const now = Date.now();
  let changed = false;
  for (const t of data.tasks) {
    if (t.done || !t.deadlineDate) continue;
    const sig = `${t.deadlineDate} ${t.deadlineTime || ''}`;
    let n = data.notified[t.id];
    if (!n || n.sig !== sig) { n = data.notified[t.id] = { sig, keys: [] }; changed = true; }
    const passed = alertsFor(t).filter(a => a.at <= now && !n.keys.includes(a.key));
    if (!passed.length) continue;
    passed.forEach(a => n.keys.push(a.key));
    changed = true;
    const due = dueOf(t);
    const left = due - now;
    const when = t.deadlineTime ? `${t.deadlineDate.slice(5).replace('-', '.')}. ${t.deadlineTime}` : `${t.deadlineDate.slice(5).replace('-', '.')}.`;
    const body = left <= 0
      ? `LEJÁRT a határidő (${when}) – ${humanLeft(left)} késésben.`
      : `Határidő: ${when} – még ${humanLeft(left)}.`;
    notify(`${left <= 0 ? '⛔' : '⏰'} ${t.title}`, `${body}\n${CAT_NAME[t.cat] || ''}${t.assignee ? ' · ' + t.assignee : ''}`, t.id);
  }
  // takarítás: törölt feladatok értesítési adatai
  const ids = new Set(data.tasks.map(t => t.id));
  for (const id of Object.keys(data.notified)) if (!ids.has(id)) { delete data.notified[id]; changed = true; }
  return changed;
}

function notify(title, body, taskId) {
  if (win && !win.isDestroyed() && taskId) win.webContents.send('in-app-alert', { title, body, taskId });
  if (!Notification.isSupported()) return;
  const n = new Notification({ title, body, icon: path.join(__dirname, 'assets', 'icon.png'), urgency: 'critical', timeoutType: 'never' });
  n.on('click', () => { showWindow(); if (taskId) win.webContents.send('focus-task', taskId); });
  n.show();
}

function tick() {
  const a = rollover();
  const b = checkDeadlines();
  if (a || b) saveData();
  if (a) broadcast();
}

// ---------- ablak ----------
function createWindow(show = true) {
  const b = data.settings.bounds;
  win = new BrowserWindow({
    width: b?.width || 1320, height: b?.height || 860, x: b?.x, y: b?.y,
    minWidth: 960, minHeight: 620,
    backgroundColor: '#0B0C10',
    title: 'Feladatok',
    icon: path.join(__dirname, 'assets', 'icon.ico'),
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: '#0B0C10', symbolColor: '#EDEEF2', height: 44 },
    show: false,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, spellcheck: false },
  });
  win.removeMenu();
  win.loadFile(path.join(__dirname, 'index.html'));
  win.once('ready-to-show', () => { if (show) { if (b?.maximized) win.maximize(); win.show(); } markBootOk(); });

  const rememberBounds = () => {
    if (!win || win.isDestroyed() || win.isMinimized()) return;
    data.settings.bounds = { ...(win.isMaximized() ? data.settings.bounds || {} : win.getBounds()), maximized: win.isMaximized() };
    saveData();
  };
  win.on('resize', rememberBounds);
  win.on('move', rememberBounds);

  win.on('close', e => {
    if (!quitting && data.settings.closeToTray) {
      e.preventDefault();
      win.hide();
      if (!data.settings.trayHintShown) {
        data.settings.trayHintShown = true; saveData();
        notify('Feladatok a tálcán fut tovább', 'Így a határidő előtt is szólni tudok. Kilépés: jobb klikk a tálca ikonon → Kilépés.');
      }
    }
  });
  win.webContents.setWindowOpenHandler(({ url }) => { shell.openExternal(url); return { action: 'deny' }; });
}

function showWindow() {
  if (!win || win.isDestroyed()) createWindow(true);
  if (win.isMinimized()) win.restore();
  win.show(); win.focus();
}

// ---------- tálca ----------
function updateTray() {
  if (!tray) return;
  const today = ymd(new Date());
  const open = data.tasks.filter(t => t.date === today && !t.done).length;
  const overdue = data.tasks.filter(t => !t.done && dueOf(t) && dueOf(t) < Date.now()).length;
  tray.setToolTip(`Feladatok – ma ${open} nyitott${overdue ? ` · ${overdue} lejárt` : ''}`);
  const login = !!data.settings.autostart;
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'Feladatok megnyitása', click: showWindow },
    { label: 'Új feladat…', click: () => { showWindow(); win.webContents.send('quick-add'); } },
    { type: 'separator' },
    { label: 'Indítás a Windows-szal', type: 'checkbox', checked: login, click: m => setAutostart(m.checked) },
    { type: 'separator' },
    { label: 'Kilépés', click: () => { quitting = true; app.quit(); } },
  ]));
}

function createTray() {
  const img = nativeImage.createFromPath(path.join(__dirname, 'assets', 'tray.png'));
  tray = new Tray(img);
  tray.on('click', showWindow);
  updateTray();
}

function applyAutostart() {
  if (process.platform !== 'win32' || !app.isPackaged) return;
  // minden indításkor újraírjuk, így akkor is jó marad, ha áthelyezed a mappát
  app.setLoginItemSettings({ openAtLogin: !!data.settings.autostart, path: process.execPath, args: [AUTOSTART_ARG] });
}
function setAutostart(on) {
  data.settings.autostart = !!on; saveData();
  applyAutostart(); updateTray();
}

function createShortcuts() {
  if (process.platform !== 'win32' || data.settings.shortcutsCreated || !app.isPackaged) return;
  const opts = { target: process.execPath, description: 'Feladatok – napi feladatkezelő', icon: process.execPath, iconIndex: 0, appUserModelId: APP_ID };
  try {
    shell.writeShortcutLink(path.join(app.getPath('desktop'), 'Feladatok.lnk'), 'create', opts);
    shell.writeShortcutLink(path.join(app.getPath('appData'), 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Feladatok.lnk'), 'create', opts);
    data.settings.shortcutsCreated = true; saveData();
  } catch (e) { console.error('Parancsikon hiba', e); }
}

// ---------- automatikus frissítés (GitHub Releases) ----------
let updateState = { status: 'idle' };
const UPD_DIR = () => path.join(app.getPath('userData'), 'app-update');
const vcmp = (a, b) => { const x = String(a).split('.').map(Number), y = String(b).split('.').map(Number); for (let i = 0; i < 3; i++) { if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) - (y[i] || 0); } return 0; };
function sendUpdate() { if (win && !win.isDestroyed()) win.webContents.send('update:state', { ...updateState, current: APP_VERSION }); }

async function fetchBuf(url, onProgress) {
  const res = await net.fetch(url + (url.includes('?') ? '&' : '?') + 't=' + Date.now(), { cache: 'no-store' });
  if (!res.ok) throw new Error('HTTP ' + res.status);
  const total = +res.headers.get('content-length') || 0;
  const reader = res.body.getReader(); const chunks = []; let got = 0;
  for (;;) { const { done, value } = await reader.read(); if (done) break; chunks.push(Buffer.from(value)); got += value.length; if (onProgress && total) onProgress(Math.round(got / total * 100)); }
  return Buffer.concat(chunks);
}
const sha512 = buf => crypto.createHash('sha512').update(buf).digest('base64');

let checking = false;
async function checkUpdate() {
  if (!app.isPackaged || checking || updateState.status === 'ready') return;
  checking = true;
  try {
    updateState = { status: 'checking' }; sendUpdate();
    const info = JSON.parse((await fetchBuf(UPDATE_BASE + 'version.json')).toString('utf8'));
    if (!info.version || vcmp(info.version, APP_VERSION) <= 0) { updateState = { status: 'latest', checkedAt: Date.now() }; sendUpdate(); return; }
    updateState = { status: 'downloading', version: info.version, progress: 0, notes: info.notes || '' }; sendUpdate();
    const dir = UPD_DIR(); ofs.mkdirSync(dir, { recursive: true });
    const needInstaller = info.runtime && info.runtime !== process.versions.electron;   // új Electron kell → teljes telepítő
    const asset = needInstaller ? info.installer : info.asar;
    const buf = await fetchBuf(UPDATE_BASE + asset.file, p => { updateState.progress = p; sendUpdate(); });
    if (asset.sha512 && sha512(buf) !== asset.sha512) throw new Error('Sérült letöltés');
    const target = path.join(dir, needInstaller ? `Feladatok-Setup-${info.version}.exe` : `app-${info.version}.asar`);
    ofs.writeFileSync(target + '.tmp', buf); ofs.renameSync(target + '.tmp', target);
    updateState = { status: 'ready', version: info.version, notes: info.notes || '', kind: needInstaller ? 'installer' : 'asar', file: target };
    sendUpdate();
    if (!win || win.isDestroyed() || !win.isVisible()) { applyUpdate(); return; }   // tálcán fut → csendben frissít
    notify(`Új verzió kész: v${info.version}`, 'Az appban a „Frissítés most” gombbal azonnal, különben a következő indításkor frissül.');
  } catch (e) {
    updateState = { status: 'error', error: String(e?.message || e) }; sendUpdate();
  } finally { checking = false; }
}

function activateAsar() {
  // a következő indításkor a boot.js ezt a csomagot tölti be
  const dir = UPD_DIR();
  ofs.writeFileSync(path.join(dir, 'current.json'), JSON.stringify({ version: updateState.version, file: path.basename(updateState.file), ok: false, attempts: 0 }));
}
function applyUpdate() {
  if (updateState.status !== 'ready') return;
  quitting = true;
  data.settings.startHiddenOnce = !win || win.isDestroyed() || !win.isVisible();
  saveData(true);
  if (updateState.kind === 'installer') {
    require('child_process').spawn(updateState.file, ['/S', '--force-run'], { detached: true, stdio: 'ignore' }).unref();
    app.quit();
  } else {
    activateAsar();
    app.relaunch(); app.exit(0);
  }
}
function markBootOk() {
  // sikeres indulás → a letöltött csomag megbízható; régi csomagok takarítása
  try {
    const dir = UPD_DIR(); const curFile = path.join(dir, 'current.json');
    if (ofs.existsSync(curFile)) {
      const cur = JSON.parse(ofs.readFileSync(curFile, 'utf8'));
      if (cur.version === APP_VERSION && !cur.ok) { cur.ok = true; ofs.writeFileSync(curFile, JSON.stringify(cur)); }
      for (const f of ofs.readdirSync(dir)) if ((/^app-.*\.asar$/.test(f) && f !== cur.file) || /^Feladatok-Setup-.*\.exe$/.test(f)) ofs.rmSync(path.join(dir, f), { force: true });
    }
  } catch (_) {}
}
// ha leállításkor kész asar-frissítés vár, a következő indításkor az induljon
app.on('will-quit', () => { if (updateState.status === 'ready' && updateState.kind === 'asar') { try { activateAsar(); } catch (_) {} } });

function setupUpdater() {
  if (!app.isPackaged) return;
  setTimeout(checkUpdate, 8000);
  setInterval(checkUpdate, 2 * 3600e3);
  powerMonitor.on('resume', () => setTimeout(checkUpdate, 15000));
}

// ---------- IPC ----------
ipcMain.handle('update:get', () => ({ ...updateState, current: APP_VERSION }));
ipcMain.handle('update:check', () => { if (!app.isPackaged) return false; checkUpdate(); return true; });
ipcMain.handle('update:install', () => { applyUpdate(); return true; });
ipcMain.handle('app:whatsnew', () => {
  const v = APP_VERSION, prev = data.settings.lastVersion;
  if (prev === v) return null;
  data.settings.lastVersion = v; saveData();
  return prev ? { from: prev, to: v } : null;
});
ipcMain.handle('data:load', () => { rollover(); return { tasks: data.tasks, settings: data.settings, today: ymd(new Date()) }; });
ipcMain.handle('data:save', (_e, tasks) => {
  if (Array.isArray(tasks)) { data.tasks = tasks; rollover(); checkDeadlines(); saveData(); updateTray(); }
  return true;
});
ipcMain.handle('settings:save', (_e, s) => {
  data.settings = { ...data.settings, ...s, reminders: { ...data.settings.reminders, ...(s?.reminders || {}) } };
  saveData(); return data.settings;
});
ipcMain.handle('autostart:get', () => !!data.settings.autostart);
ipcMain.handle('autostart:set', (_e, on) => { setAutostart(on); return true; });
ipcMain.handle('data:export', async () => {
  const r = await dialog.showSaveDialog(win, { title: 'Feladatok mentése', defaultPath: `feladatok-${ymd(new Date())}.json`, filters: [{ name: 'JSON', extensions: ['json'] }] });
  if (r.canceled || !r.filePath) return false;
  fs.writeFileSync(r.filePath, JSON.stringify({ tasks: data.tasks }, null, 1), 'utf8');
  return true;
});
ipcMain.handle('data:import', async () => {
  const r = await dialog.showOpenDialog(win, { title: 'Feladatok betöltése', properties: ['openFile'], filters: [{ name: 'JSON', extensions: ['json'] }] });
  if (r.canceled || !r.filePaths[0]) return null;
  try {
    const raw = JSON.parse(fs.readFileSync(r.filePaths[0], 'utf8'));
    if (!Array.isArray(raw.tasks)) throw new Error('rossz fájl');
    const ids = new Set(data.tasks.map(t => t.id));
    raw.tasks.forEach(t => { if (t && t.id && t.title && !ids.has(t.id)) data.tasks.push(t); });
    rollover(); saveData(); broadcast();
    return raw.tasks.length;
  } catch (e) { return -1; }
});
ipcMain.handle('spell:check', async (_e, text) => {
  if (!data.settings.spell?.enabled || !text) return [];
  await spell.init(data.settings.userWords);
  try { return spell.check(String(text).slice(0, 4000), { tips: data.settings.spell.tips !== false }); } catch (e) { return []; }
});
ipcMain.handle('spell:add', async (_e, word) => {
  word = String(word || '').trim(); if (!word) return false;
  if (!data.settings.userWords.includes(word)) data.settings.userWords.push(word);
  await spell.init(data.settings.userWords); spell.addWord(word); saveData();
  return true;
});
ipcMain.handle('data:folder', () => shell.openPath(app.getPath('userData')));

// ---------- indulás ----------
app.on('second-instance', () => showWindow());

app.whenReady().then(() => {
  loadData();
  if (rollover()) saveData();
  const viaAutostart = process.argv.includes(AUTOSTART_ARG) || process.argv.includes('--hidden');
  const hiddenOnce = data.settings.startHiddenOnce; if (hiddenOnce) { data.settings.startHiddenOnce = false; saveData(); }
  createWindow(!hiddenOnce && (!viaAutostart || data.settings.showOnAutostart));
  applyAutostart();
  spell.init(data.settings.userWords);
  createTray();
  setupUpdater();
  setTimeout(tick, 3000);
  setInterval(tick, 30000);
  powerMonitor.on('resume', () => setTimeout(tick, 2000));
  powerMonitor.on('unlock-screen', () => setTimeout(tick, 2000));
});

app.on('before-quit', () => { quitting = true; saveData(true); });
app.on('window-all-closed', () => { /* tálcán fut tovább */ });
