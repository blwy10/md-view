const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('mdView', {
  onLoadMarkdown: (callback) => {
    ipcRenderer.on('load-markdown', (_event, html) => callback(html));
  },
  onUpdateMarkdown: (callback) => {
    ipcRenderer.on('update-markdown', (_event, html) => callback(html));
  },
  onThemeChanged: (callback) => {
    ipcRenderer.on('theme-changed', (_event, theme) => callback(theme));
  },
  getTheme: () => ipcRenderer.invoke('get-theme'),
  onToggleFindBar: (callback) => {
    ipcRenderer.on('toggle-find-bar', () => callback());
  },
});
