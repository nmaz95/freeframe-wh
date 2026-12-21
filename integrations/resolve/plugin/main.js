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
const bridge = require('./lib/resolve');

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

// The timecode each version's file starts at. A file never changes, so one
// read per version lasts the session.
const sourceTimecodes = new Map();

async function sourceTimecode(assetId, versionId) {
  if (!sourceTimecodes.has(versionId)) {
    sourceTimecodes.set(versionId, await requireClient().sourceTimecode(assetId, versionId));
  }
  return sourceTimecodes.get(versionId);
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
  handle('ff:assets', async ({ projectId }) => {
    const assets = await requireClient().listAssets(projectId);
    // What has a timeline to put markers on.
    return assets.filter((a) => a.asset_type === 'video' || a.asset_type === 'audio');
  });
  handle('ff:versions', ({ assetId }) => requireClient().listVersions(assetId));
  handle('ff:comments', async ({ assetId, versionId }) => {
    const comments = await requireClient().listComments(assetId, versionId);
    // Each timed comment also as the open timeline's timecode, when there is one.
    let info = null;
    let offset = 0;
    try {
      info = (await bridge.timelineContext(await getResolve())).info;
      offset = bridge.placement(info, await sourceTimecode(assetId, versionId)).offset;
    } catch (err) {
      info = null;
    }
    return comments.map((c) => ({
      ...c,
      timeline_timecode:
        info && typeof c.timecode_start === 'number'
          ? bridge.secondsToTimecode(info, c.timecode_start, offset)
          : null,
    }));
  });
  handle('ff:comment', async ({ assetId, versionId, body, atPlayhead, durationSeconds }) => {
    const api = requireClient();
    const seconds = atPlayhead
      ? (await bridge.playhead(await getResolve(), await sourceTimecode(assetId, versionId), durationSeconds)).seconds
      : null;
    return api.createComment(assetId, versionId, body, seconds);
  });
  handle('ff:reply', ({ assetId, versionId, commentId, body }) =>
    requireClient().replyToComment(assetId, versionId, commentId, body));
  handle('ff:resolve', ({ assetId, versionId, commentId, resolved }) =>
    requireClient().setResolved(assetId, versionId, commentId, resolved));

  handle('resolve:info', async () => {
    const info = await bridge.describe(await getResolve());
    return { ...info, link: info.timeline ? store.getLink(info.timeline.id) : null };
  });
  handle('resolve:sync', async ({ link }) => {
    const comments = await requireClient().listComments(link.assetId, link.versionId);
    const result = await bridge.syncMarkers(
      await getResolve(), comments, await sourceTimecode(link.assetId, link.versionId),
    );
    // Remembered per timeline, so the panel reopens on this version next time.
    store.setLink(result.timeline.id, link);
    return result;
  });
  handle('resolve:remove', async () => bridge.removeMarkers(await getResolve()));
  handle('resolve:goto', async ({ assetId, versionId, seconds }) =>
    bridge.goToSeconds(await getResolve(), seconds, await sourceTimecode(assetId, versionId)));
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
