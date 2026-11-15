const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('api', {
  load: () => ipcRenderer.invoke('data:load'),
  save: tasks => ipcRenderer.invoke('data:save', tasks),
  saveSettings: s => ipcRenderer.invoke('settings:save', s),
  getAutostart: () => ipcRenderer.invoke('autostart:get'),
  setAutostart: on => ipcRenderer.invoke('autostart:set', on),
  exportData: () => ipcRenderer.invoke('data:export'),
  importData: () => ipcRenderer.invoke('data:import'),
  openFolder: () => ipcRenderer.invoke('data:folder'),
  spellCheck: text => ipcRenderer.invoke('spell:check', text),
  spellAdd: word => ipcRenderer.invoke('spell:add', word),
  getUpdate: () => ipcRenderer.invoke('update:get'),
  checkUpdate: () => ipcRenderer.invoke('update:check'),
  installUpdate: () => ipcRenderer.invoke('update:install'),
  whatsNew: () => ipcRenderer.invoke('app:whatsnew'),
  onUpdateState: cb => ipcRenderer.on('update:state', (_e, s) => cb(s)),
  onUpdated: cb => ipcRenderer.on('data:updated', (_e, d) => cb(d)),
  onFocusTask: cb => ipcRenderer.on('focus-task', (_e, id) => cb(id)),
  onQuickAdd: cb => ipcRenderer.on('quick-add', () => cb()),
  onAlert: cb => ipcRenderer.on('in-app-alert', (_e, a) => cb(a)),
});
