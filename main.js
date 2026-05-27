const { app, BrowserWindow, Menu, dialog, ipcMain, nativeTheme, screen } = require('electron');
const path = require('path');
const fs = require('fs');
const { marked } = require('marked');

app.setName('MD View');

// --- Persistent state ---

const stateFile = path.join(app.getPath('userData'), 'state.json');
const MAX_RECENT = 10;

function loadState() {
  try {
    return JSON.parse(fs.readFileSync(stateFile, 'utf-8'));
  } catch {
    return { recentFiles: [], openFiles: [], reopenLastFiles: false };
  }
}

function saveState(patch) {
  const current = loadState();
  const merged = { ...current, ...patch };
  fs.writeFileSync(stateFile, JSON.stringify(merged, null, 2));
}

function addRecentFile(filePath) {
  const state = loadState();
  const existing = state.recentFiles.find((f) => (typeof f === 'string' ? f : f.filePath) === filePath);
  const newEntry = existing && typeof existing === 'object' ? { ...existing } : { filePath };
  state.recentFiles = [
    newEntry,
    ...state.recentFiles.filter((f) => (typeof f === 'string' ? f : f.filePath) !== filePath),
  ].slice(0, MAX_RECENT);
  saveState({ recentFiles: state.recentFiles });
  buildMenu();
}

function boundsAreOnScreen(bounds) {
  const displays = screen.getAllDisplays();
  return displays.some((display) => {
    const db = display.bounds;
    return (
      bounds.x < db.x + db.width &&
      bounds.x + bounds.width > db.x &&
      bounds.y < db.y + db.height &&
      bounds.y + bounds.height > db.y
    );
  });
}

function persistOpenFiles() {
  const openFiles = [];
  for (const [win, filePath] of windowFileMap) {
    if (filePath && !win.isDestroyed()) {
      openFiles.push({ filePath, bounds: win.getBounds() });
    }
  }
  saveState({ openFiles });
}

// --- Window management ---

let isQuitting = false;
const windowFileMap = new Map();
const windowWatcherMap = new Map();

function stopWatching(win) {
  const watcher = windowWatcherMap.get(win);
  if (watcher) {
    watcher.close();
    windowWatcherMap.delete(win);
  }
}

function startWatching(win) {
  stopWatching(win);
  const filePath = windowFileMap.get(win);
  if (!filePath) return;
  const state = loadState();
  if (state.autoRefresh === false) return;

  const dir = path.dirname(filePath);
  const fileName = path.basename(filePath);
  let debounce = null;
  const watcher = fs.watch(dir, (eventType, changedFile) => {
    if (changedFile !== fileName) return;
    if (debounce) clearTimeout(debounce);
    debounce = setTimeout(() => {
      if (!win.isDestroyed() && windowFileMap.get(win) === filePath) {
        refreshMarkdownFile(win);
      }
    }, 200);
  });
  watcher.on('error', () => stopWatching(win));
  windowWatcherMap.set(win, watcher);
}

function findBlankWindow() {
  for (const [win, filePath] of windowFileMap) {
    if (!filePath && !win.isDestroyed()) return win;
  }
  return null;
}

function openFileInWindow(filePath) {
  const blank = findBlankWindow();
  if (blank) {
    loadMarkdownFile(blank, filePath);
    blank.show();
    blank.focus();
  } else {
    createWindow(filePath);
  }
}

function createWindow(filePath, savedBounds) {
  const winOptions = {
    width: 900,
    height: 700,
    minWidth: 400,
    minHeight: 300,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
    title: 'MD View',
    show: false,
  };

  if (savedBounds && boundsAreOnScreen(savedBounds)) {
    // Restore exact bounds (reopened file)
    winOptions.x = savedBounds.x;
    winOptions.y = savedBounds.y;
    winOptions.width = savedBounds.width;
    winOptions.height = savedBounds.height;
  } else {
    // For new windows, open on the display where the last window was
    const state = loadState();
    const lb = state.lastWindowBounds;
    if (lb && boundsAreOnScreen(lb)) {
      const display = screen.getDisplayNearestPoint({ x: lb.x, y: lb.y });
      const wa = display.workArea;
      winOptions.x = Math.round(wa.x + (wa.width - winOptions.width) / 2);
      winOptions.y = Math.round(wa.y + (wa.height - winOptions.height) / 2);
    }
  }

  const win = new BrowserWindow(winOptions);

  windowFileMap.set(win, null);

  win.loadFile('index.html');

  win.webContents.on('context-menu', (_event, params) => {
    const contextMenu = Menu.buildFromTemplate([
      { role: 'copy', enabled: params.selectionText.length > 0 },
      { role: 'selectAll' },
    ]);
    contextMenu.popup();
  });

  win.on('close', () => {
    if (!win.isDestroyed()) {
      saveState({ lastWindowBounds: win.getBounds() });
    }
  });

  win.on('closed', () => {
    stopWatching(win);
    windowFileMap.delete(win);
    if (!isQuitting) {
      persistOpenFiles();
    }
    buildMenu();
  });

  win.on('focus', () => {
    buildMenu();
  });

  win.once('ready-to-show', () => {
    win.show();
    buildMenu();
    if (filePath) {
      loadMarkdownFile(win, filePath);
    } else {
      promptOpenFile(win);
    }
  });

  return win;
}

// --- File operations ---

async function promptOpenFile(parentWin) {
  const win = parentWin || BrowserWindow.getFocusedWindow()
    || BrowserWindow.getAllWindows().find((w) => !w.isDestroyed());
  const result = await dialog.showOpenDialog(win || undefined, {
    title: 'Open Markdown File',
    filters: [{ name: 'Markdown', extensions: ['md', 'markdown', 'mdown', 'mkd', 'mkdn'] }],
    properties: ['openFile', 'multiSelections'],
  });

  if (result.canceled || result.filePaths.length === 0) return;

  const paths = result.filePaths;

  // If there's a blank window, use it for the first file
  const blank = findBlankWindow();
  let startIdx = 0;
  if (blank) {
    loadMarkdownFile(blank, paths[0]);
    startIdx = 1;
  }

  // Open remaining files in new windows
  for (let i = startIdx; i < paths.length; i++) {
    createWindow(paths[i]);
  }
}

function renderMarkdown(filePath) {
  const content = fs.readFileSync(filePath, 'utf-8');
  const fileDir = path.dirname(filePath);

  const renderer = new marked.Renderer();

  renderer.heading = function ({ text, depth }) {
    const slug = text
      .toLowerCase()
      .replace(/<[^>]*>/g, '')
      .replace(/[^\w\s-]/g, '')
      .replace(/ /g, '-');
    return `<h${depth} id="${slug}">${text}</h${depth}>\n`;
  };

  const originalImage = renderer.image.bind(renderer);
  renderer.image = function ({ href, title, text }) {
    if (href && !href.startsWith('http://') && !href.startsWith('https://') && !href.startsWith('data:')) {
      if (!href.startsWith('/')) {
        href = 'file://' + path.join(fileDir, href);
      } else {
        href = 'file://' + href;
      }
    }
    return originalImage({ href, title, text });
  };

  let html = marked.parse(content, { renderer, gfm: true, breaks: false });

  // Remove <hr> immediately before h1/h2 headings to avoid double horizontal
  // rules — these headings already have a border-bottom in CSS.
  html = html.replace(/<hr>\n(<h[12][\s>])/g, '$1');

  return html;
}

function loadMarkdownFile(win, filePath) {
  const html = renderMarkdown(filePath);
  const fileName = path.basename(filePath);

  win.setTitle(fileName);
  win.webContents.send('load-markdown', html);

  windowFileMap.set(win, filePath);
  addRecentFile(filePath);
  persistOpenFiles();
  startWatching(win);
}

function refreshMarkdownFile(win) {
  const filePath = windowFileMap.get(win);
  if (!filePath || !fs.existsSync(filePath)) return;
  const html = renderMarkdown(filePath);
  win.webContents.send('update-markdown', html);
}

async function exportToPDF() {
  const win = BrowserWindow.getFocusedWindow()
    || BrowserWindow.getAllWindows().find((w) => !w.isDestroyed());
  if (!win) return;

  const filePath = windowFileMap.get(win);
  const defaultName = filePath
    ? path.basename(filePath).replace(/\.[^.]+$/, '') + '.pdf'
    : 'export.pdf';
  const defaultPath = filePath
    ? path.join(path.dirname(filePath), defaultName)
    : defaultName;

  const result = await dialog.showSaveDialog(win, {
    title: 'Export to PDF',
    defaultPath,
    filters: [{ name: 'PDF', extensions: ['pdf'] }],
  });

  if (result.canceled || !result.filePath) return;

  try {
    const data = await win.webContents.printToPDF({
      printBackground: true,
      pageSize: 'Letter',
    });
    fs.writeFileSync(result.filePath, data);
  } catch (err) {
    dialog.showErrorBox('Export Failed', err.message);
  }
}

// --- Menus ---

function buildMenu() {
  const isMac = process.platform === 'darwin';
  const state = loadState();

  const recentSubmenu = state.recentFiles.length > 0
    ? [
        ...state.recentFiles.map((entry) => {
          const fp = typeof entry === 'string' ? entry : entry.filePath;
          return {
            label: path.basename(fp),
            toolTip: fp,
            click: () => openFileInWindow(fp),
          };
        }),
        { type: 'separator' },
        {
          label: 'Clear Recent',
          click: () => {
            saveState({ recentFiles: [] });
            buildMenu();
          },
        },
      ]
    : [{ label: 'No Recent Files', enabled: false }];

  const template = [
    ...(isMac
      ? [{
          label: app.name,
          submenu: [
            { role: 'about' },
            { type: 'separator' },
            { role: 'services' },
            { type: 'separator' },
            { role: 'hide' },
            { role: 'hideOthers' },
            { role: 'unhide' },
            { type: 'separator' },
            { role: 'quit' },
          ],
        }]
      : []),
    {
      label: 'File',
      submenu: [
        {
          label: 'Open...',
          accelerator: 'CmdOrCtrl+O',
          click: () => promptOpenFile(),
        },
        {
          label: 'Recent Files',
          submenu: recentSubmenu,
        },
        { type: 'separator' },
        {
          label: 'Export to PDF...',
          accelerator: 'CmdOrCtrl+Shift+E',
          click: () => exportToPDF(),
        },
        { type: 'separator' },
        {
          label: 'Reopen Last Files on Start',
          type: 'checkbox',
          checked: state.reopenLastFiles,
          click: (menuItem) => {
            saveState({ reopenLastFiles: menuItem.checked });
          },
        },
        {
          label: 'Auto-Refresh on File Change',
          type: 'checkbox',
          checked: state.autoRefresh !== false,
          click: (menuItem) => {
            saveState({ autoRefresh: menuItem.checked });
            for (const win of windowFileMap.keys()) {
              if (!win.isDestroyed()) {
                if (menuItem.checked) {
                  startWatching(win);
                } else {
                  stopWatching(win);
                }
              }
            }
          },
        },
        { type: 'separator' },
        isMac ? { role: 'close' } : { role: 'quit' },
      ],
    },
    {
      label: 'Edit',
      submenu: [
        {
          label: 'Find',
          accelerator: 'CmdOrCtrl+F',
          click: () => {
            const win = BrowserWindow.getFocusedWindow();
            if (win) win.webContents.send('toggle-find-bar');
          },
        },
        { type: 'separator' },
        { role: 'copy' },
        { role: 'selectAll' },
      ],
    },
    {
      label: 'View',
      submenu: [
        { role: 'zoomIn' },
        { role: 'zoomOut' },
        { role: 'resetZoom' },
        { type: 'separator' },
        { role: 'togglefullscreen' },
      ],
    },
    {
      label: 'Window',
      submenu: [
        { role: 'minimize' },
        { role: 'zoom' },
        ...(isMac
          ? [
              { type: 'separator' },
              { role: 'front' },
            ]
          : [
              { role: 'close' },
            ]),
        ...(() => {
          const windows = BrowserWindow.getAllWindows().filter((w) => !w.isDestroyed());
          if (windows.length === 0) return [];
          return [
            { type: 'separator' },
            ...windows.map((win) => {
              const filePath = windowFileMap.get(win);
              const label = filePath ? path.basename(filePath) : 'MD View';
              return {
                label,
                type: 'checkbox',
                checked: win.isFocused(),
                click: () => {
                  win.show();
                  win.focus();
                },
              };
            }),
          ];
        })(),
      ],
    },
  ];

  const menu = Menu.buildFromTemplate(template);
  Menu.setApplicationMenu(menu);
}

// --- App lifecycle ---

app.whenReady().then(() => {
  buildMenu();

  const state = loadState();
  const rawEntries = state.reopenLastFiles ? (state.openFiles || []) : [];
  const filesToReopen = rawEntries
    .map((entry) => (typeof entry === 'string' ? { filePath: entry } : entry))
    .filter((entry) => fs.existsSync(entry.filePath));

  if (filesToReopen.length > 0) {
    filesToReopen.forEach((entry) => createWindow(entry.filePath, entry.bounds));
  } else {
    createWindow();
  }

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});

app.on('before-quit', () => {
  isQuitting = true;
  persistOpenFiles();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

ipcMain.handle('get-theme', () => {
  return nativeTheme.shouldUseDarkColors ? 'dark' : 'light';
});

nativeTheme.on('updated', () => {
  for (const win of windowFileMap.keys()) {
    if (!win.isDestroyed()) {
      win.webContents.send('theme-changed', nativeTheme.shouldUseDarkColors ? 'dark' : 'light');
    }
  }
});
