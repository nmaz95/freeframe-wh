'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { FreeFrameClient, FreeFrameError, discoverApiBase, normalizeServerUrl } = require('../plugin/lib/api');
const { SettingsStore } = require('../plugin/lib/store');

/** A fake FreeFrame API. `routes` maps "METHOD /path" to (req, body) => [status, json]. */
async function fakeServer(routes) {
  const calls = [];
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : null;
      calls.push({ method: req.method, url: req.url, headers: req.headers, body });
      const handler = routes[`${req.method} ${req.url}`];
      const [status, json] = handler ? handler(req, body) : [404, { detail: 'Not Found' }];
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(json));
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${server.address().port}`;
  return { url, calls, close: () => new Promise((resolve) => server.close(resolve)) };
}

test('normalizeServerUrl accepts what a user types', () => {
  assert.equal(normalizeServerUrl('freeframe.example.com'), 'https://freeframe.example.com');
  assert.equal(normalizeServerUrl(' https://freeframe.example.com/ '), 'https://freeframe.example.com');
  assert.equal(normalizeServerUrl('https://freeframe.example.com/api/'), 'https://freeframe.example.com');
  assert.equal(normalizeServerUrl('http://localhost:8000'), 'http://localhost:8000');
  assert.throws(() => normalizeServerUrl('  '), FreeFrameError);
});

test('discoverApiBase prefers /api, as a production install serves it', async () => {
  const srv = await fakeServer({ 'GET /api/health': () => [200, { status: 'ok' }] });
  try {
    assert.equal(await discoverApiBase(srv.url), `${srv.url}/api`);
  } finally {
    await srv.close();
  }
});

test('discoverApiBase falls back to the root, as a dev API serves it', async () => {
  const srv = await fakeServer({ 'GET /health': () => [200, { status: 'ok' }] });
  try {
    assert.equal(await discoverApiBase(srv.url), srv.url);
  } finally {
    await srv.close();
  }
});

test('discoverApiBase refuses a server that is not FreeFrame', async () => {
  const srv = await fakeServer({ 'GET /health': () => [200, { hello: 'world' }] });
  try {
    await assert.rejects(discoverApiBase(srv.url), (err) => err.code === 'not_freeframe');
  } finally {
    await srv.close();
  }
});

test('login keeps both tokens, reports the refresh token, and never asks for cookies', async () => {
  const srv = await fakeServer({
    'POST /auth/login': () => [200, { access_token: 'a1', refresh_token: 'r1', token_type: 'bearer' }],
    'GET /projects': (req) =>
      req.headers.authorization === 'Bearer a1' ? [200, [{ id: 'p1', name: 'Spot', role: 'editor' }]] : [401, {}],
  });
  const saved = [];
  try {
    const client = new FreeFrameClient({ apiBase: srv.url, onRefreshToken: (t) => saved.push(t) });
    await client.login('ed@example.com', 'secret');
    assert.deepEqual(saved, ['r1']);
    assert.deepEqual(await client.listProjects(), [{ id: 'p1', name: 'Spot', role: 'editor' }]);
    assert.deepEqual(srv.calls[0].body, { email: 'ed@example.com', password: 'secret' });
    assert.equal(srv.calls[0].headers['x-ff-client'], undefined);
  } finally {
    await srv.close();
  }
});

test('a wrong password surfaces the server message', async () => {
  const srv = await fakeServer({ 'POST /auth/login': () => [401, { detail: 'Invalid credentials' }] });
  try {
    const client = new FreeFrameClient({ apiBase: srv.url });
    await assert.rejects(client.login('ed@example.com', 'nope'), (err) => {
      assert.equal(err.message, 'Invalid credentials');
      assert.equal(err.status, 401);
      return true;
    });
    assert.equal(client.signedIn, false);
  } finally {
    await srv.close();
  }
});

test('an expired access token is refreshed once and the call retried', async () => {
  let refreshes = 0;
  const srv = await fakeServer({
    'POST /auth/refresh': (req, body) => {
      refreshes += 1;
      return body.refresh_token === 'r1' ? [200, { access_token: 'a2', refresh_token: 'r2' }] : [401, {}];
    },
    'GET /projects': (req) => (req.headers.authorization === 'Bearer a2' ? [200, []] : [401, {}]),
    'GET /auth/me': (req) => (req.headers.authorization === 'Bearer a2' ? [200, { name: 'Ed' }] : [401, {}]),
  });
  const saved = [];
  try {
    // A resumed session: a stored refresh token and no access token yet.
    const client = new FreeFrameClient({ apiBase: srv.url, refreshToken: 'r1', onRefreshToken: (t) => saved.push(t) });
    const [projects, me] = await Promise.all([client.listProjects(), client.me()]);
    assert.deepEqual(projects, []);
    assert.deepEqual(me, { name: 'Ed' });
    assert.equal(refreshes, 1, 'two concurrent calls share one refresh');
    assert.deepEqual(saved, ['r2']);

    // The access token goes stale mid-session.
    client.accessToken = 'stale';
    client.refreshToken = 'r1';
    assert.deepEqual(await client.listProjects(), []);
    assert.equal(refreshes, 2);
  } finally {
    await srv.close();
  }
});

test('a refused refresh ends the session', async () => {
  const srv = await fakeServer({
    'POST /auth/refresh': () => [401, { detail: 'Session expired, please log in again' }],
  });
  const saved = [];
  try {
    const client = new FreeFrameClient({ apiBase: srv.url, refreshToken: 'old', onRefreshToken: (t) => saved.push(t) });
    await assert.rejects(client.listProjects(), (err) => err.code === 'session_expired');
    assert.equal(client.signedIn, false);
    assert.deepEqual(saved, [null]);
  } finally {
    await srv.close();
  }
});

test('a refresh that fails for another reason keeps the session', async () => {
  const srv = await fakeServer({ 'POST /auth/refresh': () => [429, { detail: 'Too many requests' }] });
  try {
    const client = new FreeFrameClient({ apiBase: srv.url, refreshToken: 'r1' });
    await assert.rejects(client.listProjects(), (err) => err.status === 429 && err.code !== 'session_expired');
    assert.equal(client.signedIn, true);
  } finally {
    await srv.close();
  }
});

test('sign-in with an emailed code', async () => {
  const srv = await fakeServer({
    'POST /auth/send-magic-code': () => [200, { message: 'sent', email: 'ed@example.com' }],
    'POST /auth/verify-magic-code': (req, body) =>
      body.code === '123456' ? [200, { access_token: 'a1', refresh_token: 'r1', needs_password: true }] : [401, {}],
  });
  try {
    const client = new FreeFrameClient({ apiBase: srv.url });
    await client.sendMagicCode('ed@example.com');
    await client.verifyMagicCode('ed@example.com', '123456');
    assert.equal(client.signedIn, true);
  } finally {
    await srv.close();
  }
});

test('an unreachable server is a network error, not a crash', async () => {
  const client = new FreeFrameClient({ apiBase: 'http://127.0.0.1:1' });
  await assert.rejects(client.login('ed@example.com', 'x'), (err) => err.code === 'network');
});

test('the store keeps the token encrypted when it has a cipher, and the file owner-only', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ff-resolve-'));
  try {
    const cipher = {
      encrypt: (s) => Buffer.from(s.split('').reverse().join('')),
      decrypt: (b) => b.toString().split('').reverse().join(''),
    };
    const store = new SettingsStore(dir, cipher);
    assert.equal(store.getRefreshToken(), null);
    store.setAccount({ serverUrl: 'https://ff.example.com', apiBase: 'https://ff.example.com/api', email: 'ed@example.com' });
    store.setRefreshToken('secret-token');

    const raw = fs.readFileSync(path.join(dir, 'settings.json'), 'utf8');
    assert.ok(!raw.includes('secret-token'));
    assert.equal(fs.statSync(path.join(dir, 'settings.json')).mode & 0o777, 0o600);
    assert.equal(store.getRefreshToken(), 'secret-token');
    assert.equal(store.getAccount().email, 'ed@example.com');

    // Without the keychain the encrypted token cannot be read: signed out.
    assert.equal(new SettingsStore(dir).getRefreshToken(), null);

    store.setRefreshToken(null);
    assert.equal(store.getRefreshToken(), null);
    assert.equal(store.getAccount().serverUrl, 'https://ff.example.com');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('setResolved toggles only when the server state differs', async () => {
  let resolved = false;
  let toggles = 0;
  const srv = await fakeServer({
    'POST /auth/login': () => [200, { access_token: 'a1', refresh_token: 'r1' }],
    'GET /assets/as1/comments?version_id=v1': () => [200, [{ id: 'c1', resolved }]],
    'POST /comments/c1/resolve': () => {
      toggles += 1;
      resolved = !resolved;
      return [200, { id: 'c1', resolved }];
    },
  });
  try {
    const client = new FreeFrameClient({ apiBase: srv.url });
    await client.login('ed@example.com', 'secret');
    assert.equal((await client.setResolved('as1', 'v1', 'c1', true)).resolved, true);
    // A retry, or a colleague who resolved it first: nothing is flipped back.
    assert.equal((await client.setResolved('as1', 'v1', 'c1', true)).resolved, true);
    assert.equal(toggles, 1);
    await assert.rejects(client.setResolved('as1', 'v1', 'missing', true), (err) => err.status === 404);
  } finally {
    await srv.close();
  }
});

test('a comment at the playhead carries its seconds, a general one does not', async () => {
  const srv = await fakeServer({
    'POST /auth/login': () => [200, { access_token: 'a1', refresh_token: 'r1' }],
    'POST /assets/as1/comments': (req, body) => [201, body],
    'POST /assets/as1/comments/c1/replies': (req, body) => [201, body],
  });
  try {
    const client = new FreeFrameClient({ apiBase: srv.url });
    await client.login('ed@example.com', 'secret');
    assert.deepEqual(await client.createComment('as1', 'v1', 'too dark', 2.48), {
      version_id: 'v1', body: 'too dark', timecode_start: 2.48,
    });
    assert.deepEqual(await client.createComment('as1', 'v1', 'nice'), { version_id: 'v1', body: 'nice' });
    assert.deepEqual(await client.replyToComment('as1', 'v1', 'c1', 'done'), { version_id: 'v1', body: 'done' });
  } finally {
    await srv.close();
  }
});

test('sourceTimecode reads the file\'s start, and a server without the route answers null', async () => {
  const srv = await fakeServer({
    'POST /auth/login': () => [200, { access_token: 'a1', refresh_token: 'r1' }],
    'GET /assets/as1/versions/v1/source-timecode': () => [200, { start_timecode: '01:02:30:00', fps: 25 }],
    'GET /assets/as1/versions/v2/source-timecode': () => [200, { start_timecode: null, fps: 25 }],
  });
  try {
    const client = new FreeFrameClient({ apiBase: srv.url });
    await client.login('ed@example.com', 'secret');
    assert.equal(await client.sourceTimecode('as1', 'v1'), '01:02:30:00');
    assert.equal(await client.sourceTimecode('as1', 'v2'), null);
    assert.equal(await client.sourceTimecode('as1', 'old-server'), null);
  } finally {
    await srv.close();
  }
});
