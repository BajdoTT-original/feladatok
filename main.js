// Feladatok – fő folyamat: ablak, tálca, mentés, napváltás (átvitel), határidő-értesítések
const { app, BrowserWindow, Tray, Menu, ipcMain, Notification, nativeImage, shell, dialog, powerMonitor } = require('electron');
const path = require('path');
const fs = require('fs');
const spell = require('./spell');
let autoUpdater = null;
try { ({ autoUpdater } = require('electron-updater')); } catch (_) { /* fejlesztői mód */ }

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
  win.once('ready-to-show', () => { if (show) { if (b?.maximized) win.maximize(); win.show(); } });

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
function sendUpdate() { if (win && !win.isDestroyed()) win.webContents.send('update:state', { ...updateState, current: app.getVersion() }); }
function installUpdate() {
  quitting = true;
  // ha a tálcán futott, frissítés után is csak a tálcán induljon újra
  data.settings.startHiddenOnce = !win || win.isDestroyed() || !win.isVisible();
  saveData(true);
  setImmediate(() => autoUpdater.quitAndInstall(true, true));
}
function setupUpdater() {
  if (!autoUpdater || !app.isPackaged) return;
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.on('checking-for-update', () => { if (updateState.status !== 'ready') { updateState = { status: 'checking' }; sendUpdate(); } });
  autoUpdater.on('update-available', info => { updateState = { status: 'downloading', version: info.version, progress: 0 }; sendUpdate(); });
  autoUpdater.on('update-not-available', () => { updateState = { status: 'latest', checkedAt: Date.now() }; sendUpdate(); });
  autoUpdater.on('download-progress', p => { updateState.progress = Math.round(p.percent || 0); sendUpdate(); });
  autoUpdater.on('update-downloaded', info => {
    const notes = typeof info.releaseNotes === 'string' ? info.releaseNotes : Array.isArray(info.releaseNotes) ? info.releaseNotes.map(n => n.note).join('\n') : '';
    updateState = { status: 'ready', version: info.version, notes };
    sendUpdate();
    if (!win || win.isDestroyed() || !win.isVisible()) { installUpdate(); return; } // tálcán fut → csendben frissít
    notify(`Új verzió kész: v${info.version}`, 'Az appban a „Frissítés most” gombbal azonnal, különben a következő újraindításkor frissül.');
  });
  autoUpdater.on('error', e => { if (updateState.status !== 'ready') { updateState = { status: 'error', error: String(e?.message || e).split('\n')[0] }; sendUpdate(); } });
  const check = () => autoUpdater.checkForUpdates().catch(() => {});
  setTimeout(check, 8000);
  setInterval(check, 2 * 3600e3);
  ipcMain.removeHandler('update:check');
  ipcMain.handle('update:check', () => { check(); return true; });
}

// ---------- IPC ----------
ipcMain.handle('update:get', () => ({ ...updateState, current: app.getVersion() }));
ipcMain.handle('update:check', () => false);
ipcMain.handle('update:install', () => { if (updateState.status === 'ready') installUpdate(); return true; });
ipcMain.handle('app:whatsnew', () => {
  const v = app.getVersion(), prev = data.settings.lastVersion;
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
