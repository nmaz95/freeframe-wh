'use strict';

// FreeFrame API client for the Resolve panel. Plain Node (http/https only), so
// it runs in whatever Electron Resolve ships and is testable without Resolve.

const http = require('http');
const https = require('https');

const REQUEST_TIMEOUT_MS = 20000;

class FreeFrameError extends Error {
  /**
   * @param {string} message what to show the user
   * @param {{status?: number, code?: string}} [info] `code` is one of
   *   `network`, `not_freeframe`, `session_expired`, `http`.
   */
  constructor(message, info = {}) {
    super(message);
    this.name = 'FreeFrameError';
    this.status = info.status || 0;
    this.code = info.code || 'http';
  }
}

/** One HTTP exchange. Resolves with `{status, body}`; `body` is parsed JSON or null. */
function httpRequest(method, url, { headers = {}, body, timeoutMs = REQUEST_TIMEOUT_MS } = {}) {
  return new Promise((resolve, reject) => {
    let target;
    try {
      target = new URL(url);
    } catch (err) {
      reject(new FreeFrameError(`Not a valid address: ${url}`, { code: 'network' }));
      return;
    }
    const payload = body === undefined ? null : Buffer.from(JSON.stringify(body));
    const req = (target.protocol === 'http:' ? http : https).request(
      target,
      {
        method,
        headers: {
          Accept: 'application/json',
          ...(payload ? { 'Content-Type': 'application/json', 'Content-Length': payload.length } : {}),
          ...headers,
        },
      },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          let parsed = null;
          if (text) {
            try {
              parsed = JSON.parse(text);
            } catch (err) {
              parsed = null;
            }
          }
          resolve({ status: res.statusCode, body: parsed });
        });
      },
    );
    req.setTimeout(timeoutMs, () => {
      req.destroy(new Error('timed out'));
    });
    req.on('error', (err) => {
      reject(new FreeFrameError(`Cannot reach ${target.host}: ${err.message}`, { code: 'network' }));
    });
    if (payload) req.write(payload);
    req.end();
  });
}

/**
 * The address a user types, as an origin plus path with no trailing slash and
 * no trailing `/api`: `freeframe.example.com/` -> `https://freeframe.example.com`.
 */
function normalizeServerUrl(input) {
  let value = String(input || '').trim();
  if (!value) throw new FreeFrameError('Enter the address of your FreeFrame server', { code: 'network' });
  if (!/^https?:\/\//i.test(value)) value = `https://${value}`;
  let url;
  try {
    url = new URL(value);
  } catch (err) {
    throw new FreeFrameError(`Not a valid address: ${input}`, { code: 'network' });
  }
  const path = url.pathname.replace(/\/+$/, '').replace(/\/api$/i, '');
  return `${url.protocol}//${url.host}${path}`;
}

async function isFreeFrameHealth(url) {
  try {
    const res = await httpRequest('GET', url, { timeoutMs: 8000 });
    return res.status === 200 && res.body !== null && res.body.status === 'ok';
  } catch (err) {
    return false;
  }
}

/**
 * Find where the API answers for a server address. A production install serves
 * it under `/api` (the proxy strips the prefix); a dev API answers at the root.
 * Returns the API base URL, or throws `not_freeframe`.
 */
async function discoverApiBase(serverUrl) {
  const base = normalizeServerUrl(serverUrl);
  for (const candidate of [`${base}/api`, base]) {
    if (await isFreeFrameHealth(`${candidate}/health`)) return candidate;
  }
  throw new FreeFrameError(`No FreeFrame server answered at ${base}`, { code: 'not_freeframe' });
}

function errorDetail(body, fallback) {
  if (body && typeof body.detail === 'string') return body.detail;
  if (body && Array.isArray(body.detail) && body.detail[0] && body.detail[0].msg) return body.detail[0].msg;
  return fallback;
}

class FreeFrameClient {
  /**
   * @param {object} opts
   * @param {string} opts.apiBase from `discoverApiBase`
   * @param {string} [opts.refreshToken] a stored session to resume
   * @param {(refreshToken: string|null) => void} [opts.onRefreshToken] called
   *   whenever the refresh token changes (every refresh issues a new one) or
   *   the session ends (null), so the caller can persist it.
   */
  constructor({ apiBase, refreshToken = null, onRefreshToken = () => {} }) {
    this.apiBase = apiBase.replace(/\/+$/, '');
    this.accessToken = null;
    this.refreshToken = refreshToken;
    this.onRefreshToken = onRefreshToken;
    this._refreshing = null;
  }

  get signedIn() {
    return Boolean(this.refreshToken);
  }

  _takeTokens(body) {
    if (!body || !body.access_token) {
      throw new FreeFrameError('The server answered without a session', { code: 'http' });
    }
    this.accessToken = body.access_token;
    // The body carries the refresh token only for clients that do not ask for
    // the browser cookie, which this one never does (no X-FF-Client header).
    if (body.refresh_token) {
      this.refreshToken = body.refresh_token;
      this.onRefreshToken(this.refreshToken);
    }
  }

  async _post(path, body) {
    const res = await httpRequest('POST', `${this.apiBase}${path}`, { body });
    if (res.status === 429) {
      throw new FreeFrameError('Too many attempts. Wait a few minutes and try again.', { status: 429 });
    }
    if (res.status < 200 || res.status >= 300) {
      throw new FreeFrameError(errorDetail(res.body, `The server answered ${res.status}`), { status: res.status });
    }
    return res.body;
  }

  async login(email, password) {
    this._takeTokens(await this._post('/auth/login', { email, password }));
  }

  /** Ask for a sign-in code by email, for accounts that have no password. */
  async sendMagicCode(email) {
    await this._post('/auth/send-magic-code', { email });
  }

  async verifyMagicCode(email, code) {
    this._takeTokens(await this._post('/auth/verify-magic-code', { email, code }));
  }

  /** Forget the session. The server keeps no session to end for this client. */
  logout() {
    this.accessToken = null;
    this.refreshToken = null;
    this.onRefreshToken(null);
  }

  /** One refresh at a time: a second caller waits for the first one's result. */
  _refresh() {
    if (!this._refreshing) {
      this._refreshing = this._doRefresh().finally(() => {
        this._refreshing = null;
      });
    }
    return this._refreshing;
  }

  async _doRefresh() {
    if (!this.refreshToken) throw new FreeFrameError('Sign in to FreeFrame', { code: 'session_expired', status: 401 });
    const res = await httpRequest('POST', `${this.apiBase}/auth/refresh`, {
      body: { refresh_token: this.refreshToken },
    });
    if (res.status === 401) {
      this.logout();
      throw new FreeFrameError('Your session has expired. Sign in again.', { code: 'session_expired', status: 401 });
    }
    if (res.status !== 200) {
      // Not a verdict on the session (rate limit, server down): keep the token.
      throw new FreeFrameError(errorDetail(res.body, `The server answered ${res.status}`), { status: res.status });
    }
    this._takeTokens(res.body);
  }

  /** An authenticated call. Refreshes the access token once on a 401. */
  async request(method, path, body) {
    if (!this.accessToken) await this._refresh();
    const send = () =>
      httpRequest(method, `${this.apiBase}${path}`, {
        body,
        headers: { Authorization: `Bearer ${this.accessToken}` },
      });
    let res = await send();
    if (res.status === 401) {
      await this._refresh();
      res = await send();
    }
    if (res.status < 200 || res.status >= 300) {
      throw new FreeFrameError(errorDetail(res.body, `The server answered ${res.status}`), { status: res.status });
    }
    return res.body;
  }

  me() {
    return this.request('GET', '/auth/me');
  }

  /** The projects the user can open, each with their `role` in it. */
  listProjects() {
    return this.request('GET', '/projects');
  }

  /** Every asset of a project, whatever folder it is in. */
  listAssets(projectId) {
    return this.request('GET', `/projects/${projectId}/assets?folder_id=root&include_subfolders=true`);
  }

  /** An asset's versions, newest first, each with its files and `is_current`. */
  listVersions(assetId) {
    return this.request('GET', `/assets/${assetId}/versions`);
  }

  /**
   * The timecode a version's uploaded file starts at ("01:02:30:00"), or null
   * when the file has none, or the server is too old to say.
   */
  async sourceTimecode(assetId, versionId) {
    try {
      const body = await this.request('GET', `/assets/${assetId}/versions/${versionId}/source-timecode`);
      return (body && body.start_timecode) || null;
    } catch (err) {
      if (err.status === 404 || err.status === 405) return null;
      throw err;
    }
  }

  /** A version's top-level comments, oldest first, replies nested. */
  listComments(assetId, versionId) {
    return this.request('GET', `/assets/${assetId}/comments?version_id=${versionId}`);
  }

  /** A new comment; `seconds` (into the cut) is left out for a general one. */
  createComment(assetId, versionId, body, seconds = null) {
    return this.request('POST', `/assets/${assetId}/comments`, {
      version_id: versionId,
      body,
      ...(seconds === null ? {} : { timecode_start: seconds }),
    });
  }

  replyToComment(assetId, versionId, commentId, body) {
    return this.request('POST', `/assets/${assetId}/comments/${commentId}/replies`, {
      version_id: versionId,
      body,
    });
  }

  /**
   * Mark a comment resolved or open. The server only has a toggle, so this
   * reads the comment's state first and toggles only when it differs: a
   * repeated call, or one made after someone else resolved it, changes nothing.
   */
  async setResolved(assetId, versionId, commentId, resolved) {
    const comments = await this.listComments(assetId, versionId);
    const comment = comments.find((c) => c.id === commentId);
    if (!comment) throw new FreeFrameError('That comment is no longer there', { status: 404 });
    if (comment.resolved === resolved) return comment;
    return this.request('POST', `/comments/${commentId}/resolve`);
  }
}

module.exports = { FreeFrameClient, FreeFrameError, discoverApiBase, normalizeServerUrl };
