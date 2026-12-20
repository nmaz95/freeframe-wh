'use strict';

// Main process of the FreeFrame panel. DaVinci Resolve Studio starts this file
// (manifest.xml names it) in its own Electron, from Workspace > Workflow
// Integrations > FreeFrame. Everything that needs Node lives here: the FreeFrame
// API calls and the Resolve scripting bridge. The page talks to it over IPC.

const os = require('os');
const path = require('path');
const { app, BrowserWindow, ipcMain, safeStorage } = require('electron');

const { FreeFrameClient, discoverApiBase, normalizeServerUrl } = require('./lib/api');
const { SettingsStore } = require('./lib/store');

// Must equal <Id> in manifest.xml.
const PLUGIN_ID = 'com.freeframe.resolve';
const SETTINGS_DIR = path.join(os.homedir(), 'Library', 'Application Support', 'FreeFrame Resolve');

let store = null;
let client = null;

// ---------------------------------------------------------------- Resolve

// Blackmagic's native module, copied next to this file by install-macos.sh. It
// is not ours to ship, so its absence is a message in the panel, not a crash.
let workflowIntegration = null;
let resolveLoadError = null;
let resolveObj = null;

async function getResolve() {
  if (resolveObj) return resolveObj;
  if (!workflowIntegration) {
    try {
      // eslint-disable-next-line global-require
      workflowIntegration = require('./WorkflowIntegration.node');
    } catch (err) {
      resolveLoadError = `WorkflowIntegration.node could not be loaded (${err.message}). Run install-macos.sh again.`;
      throw new Error(resolveLoadError);
    }
  }
  // Awaited throughout: the module's calls return plain values in some Resolve
  // versions and promises in others, and `await` reads both.
  const ok = await workflowIntegration.Initialize(PLUGIN_ID);
  if (!ok) throw new Error('DaVinci Resolve refused the plugin id');
  resolveObj = await workflowIntegration.GetResolve();
  if (!resolveObj) throw new Error('DaVinci Resolve did not answer');
  return resolveObj;
}

/** What the panel shows about the open project, to prove the bridge works. */
async function resolveInfo() {
  const resolve = await getResolve();
  const info = { version: await resolve.GetVersionString(), project: null, timeline: null };
  const manager = await resolve.GetProjectManager();
  const project = manager ? await manager.GetCurrentProject() : null;
  if (!project) return info;
  info.project = await project.GetName();
  const timeline = await project.GetCurrentTimeline();
  if (!timeline) return info;
  info.timeline = {
    name: await timeline.GetName(),
    frameRate: await timeline.GetSetting('timelineFrameRate'),
    startTimecode: await timeline.GetStartTimecode(),
  };
  return info;
}

// --------------------------------------------------------------- FreeFrame

function makeClient(apiBase, refreshToken) {
  return new FreeFrameClient({
    apiBase,
    refreshToken,
    onRefreshToken: (token) => store.setRefreshToken(token),
  });
}

/** A client for the address in the sign-in form, remembered on success. */
async function signIn({ serverUrl, email }, authenticate) {
  const normalized = normalizeServerUrl(serverUrl);
  const apiBase = await discoverApiBase(normalized);
  const candidate = makeClient(apiBase, null);
  await authenticate(candidate);
  store.setAccount({ serverUrl: normalized, apiBase, email });
  client = candidate;
  return state();
}

async function state() {
  const account = store.getAccount();
  if (!client || !client.signedIn) return { signedIn: false, account };
  try {
    return { signedIn: true, account, user: await client.me() };
  } catch (err) {
    if (err.code === 'session_expired') return { signedIn: false, account, notice: err.message };
    // Offline or the server is down: still signed in, say why nothing loads.
    return { signedIn: true, account, user: null, notice: err.message };
  }
}

function requireClient() {
  if (!client || !client.signedIn) {
    const err = new Error('Sign in to FreeFrame');
    err.code = 'session_expired';
    throw err;
  }
  return client;
}

// --------------------------------------------------------------------- IPC

/** Errors lose their fields across IPC, so every handler answers an envelope. */
function handle(channel, fn) {
  ipcMain.handle(channel, async (event, args) => {
    try {
      return { ok: true, data: await fn(args || {}) };
    } catch (err) {
      return { ok: false, error: { message: err.message || String(err), code: err.code || 'error' } };
    }
  });
}

function registerHandlers() {
  handle('ff:state', () => state());
  handle('ff:login', ({ serverUrl, email, password }) =>
    signIn({ serverUrl, email }, (c) => c.login(email, password)));
  handle('ff:send-code', async ({ serverUrl, email }) => {
    const apiBase = await discoverApiBase(serverUrl);
    await makeClient(apiBase, null).sendMagicCode(email);
  });
  handle('ff:verify-code', ({ serverUrl, email, code }) =>
    signIn({ serverUrl, email }, (c) => c.verifyMagicCode(email, code)));
  handle('ff:logout', () => {
    if (client) client.logout();
    else store.setRefreshToken(null);
    client = null;
    return state();
  });
  handle('ff:projects', () => requireClient().listProjects());
  handle('resolve:info', () => resolveInfo());
}

// ------------------------------------------------------------------ window

function createWindow() {
  const win = new BrowserWindow({
    width: 420,
    height: 720,
    minWidth: 340,
    minHeight: 420,
    title: 'FreeFrame',
    backgroundColor: '#1b1b1f',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  win.setMenuBarVisibility(false);
  // The panel shows one local page; a link in server text must not replace it.
  win.webContents.on('will-navigate', (event) => event.preventDefault());
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.loadFile(path.join(__dirname, 'index.html'));
}

app.whenReady().then(() => {
  let cipher = null;
  try {
    if (safeStorage && safeStorage.isEncryptionAvailable()) {
      cipher = {
        encrypt: (text) => safeStorage.encryptString(text),
        decrypt: (buffer) => safeStorage.decryptString(buffer),
      };
    }
  } catch (err) {
    cipher = null;
  }
  store = new SettingsStore(SETTINGS_DIR, cipher);
  const { apiBase } = store.getAccount();
  const refreshToken = store.getRefreshToken();
  if (apiBase && refreshToken) client = makeClient(apiBase, refreshToken);

  registerHandlers();
  createWindow();
});

app.on('window-all-closed', () => {
  try {
    if (workflowIntegration) workflowIntegration.CleanUp();
  } catch (err) {
    // Resolve is already gone; nothing left to release.
  }
  app.quit();
});
