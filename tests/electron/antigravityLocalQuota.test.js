'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { once } = require('node:events');
const { createLocalAntigravityProbe } = require('../../scripts/antigravity-local-probe');
const { quotaRequestAllowed } = require('../../src/electron/quotaNetwork');
const { connectionFromEnvironment } = require('../../scripts/connect-antigravity-local');
const probe = require('../../src/shared/providers/antigravity/probe');

test('interactive CLI discovery is explicit and executable anchored', () => {
  assert.equal(probe._parseProcessLine('123 agy'), null);
  assert.equal(probe._parseProcessLine('123 agy', undefined, true).kind, 'cli');
  assert.equal(probe._parseProcessLine('123 /opt/homebrew/bin/agy', undefined, true).kind, 'cli');
  assert.equal(probe._parseProcessLine('123 other --name agy', undefined, true), null);
});

test('connection helper accepts only explicit loopback RPC environment', () => {
  const env = { ANTIGRAVITY_LS_ADDRESS: 'https://localhost:12345', ANTIGRAVITY_CSRF_TOKEN: 'test-secret' };
  assert.deepEqual(connectionFromEnvironment(env), { scheme: 'https', port: 12345, csrfToken: 'test-secret' });
  for (const address of ['https://example.com:12345', 'http://127.0.0.1:12345/path', 'https://user:pw@localhost:12345', 'https://localhost:12345/?x=1']) {
    assert.throws(() => connectionFromEnvironment({ ...env, ANTIGRAVITY_LS_ADDRESS: address }));
  }
  assert.throws(() => connectionFromEnvironment({}));
  assert.equal(quotaRequestAllowed('http://127.0.0.1:12345/exa.language_server_pb.LanguageServerService/GetUserStatus', 'POST'), false);
  assert.equal(quotaRequestAllowed('https://oauth2.googleapis.com/token', 'POST'), false);
});

async function fixture(t, rejectOwner = false) {
  const seen = [];
  const server = http.createServer((req, res) => {
    seen.push(req.url);
    assert.equal(req.headers['x-codeium-csrf-token'], 'test-secret');
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify(req.url.endsWith('RetrieveUserQuotaSummary')
      ? { groups: [{ displayName: 'Gemini Models', buckets: [{ window: 'weekly', remainingFraction: 0.6 }] }] }
      : req.url.endsWith('GetUserStatus') ? { userStatus: { email: 'fixture@example.com', userTier: { name: 'Pro' } } } : {}));
  });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  t.after(() => { server.closeAllConnections(); server.close(); });
  const port = server.address().port;
  const run = createLocalAntigravityProbe({ http: http.request, https: () => assert.fail('Local helper must not use TLS or disable certificate checks') }, {
    detectProcessInfos: async () => [{ kind: 'cli', pid: 123, csrfToken: '' }],
    listeningPorts: async () => [port],
    readConnection: async () => ({ port, scheme: 'http', csrfToken: 'test-secret' }),
    connectVerifiedSocket: async () => {
      if (rejectOwner) throw new Error('Wrong owner');
      const socket = require('node:net').connect({ host: '127.0.0.1', port });
      await once(socket, 'connect'); return socket;
    }
  });
  return { run, seen };
}

test('verified local helper reads quota through only three read RPCs', async t => {
  const { run, seen } = await fixture(t);
  assert.equal((await run({ probeTimeoutMs: 2000 })).windows[0].remainingFraction, 0.6);
  assert.ok(seen.every(url => /\/(GetUnleashData|RetrieveUserQuotaSummary|GetUserStatus)$/.test(url)));
});

test('a changed process owner receives no HTTP headers or credential', async t => {
  const { run, seen } = await fixture(t, true);
  await assert.rejects(run({ probeTimeoutMs: 1000 })); assert.equal(seen.length, 0);
});

test('sandbox reader accepts only fresh private quota snapshots and projects away credentials', { skip: process.platform === 'win32' }, async t => {
  const fs = require('node:fs');
  const path = require('node:path');
  const homeDir = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'tm-quota-'));
  t.after(() => fs.rmSync(homeDir, { recursive: true }));
  const directory = path.join(homeDir, '.gemini/antigravity-cli'); fs.mkdirSync(directory, { recursive: true });
  const file = path.join(directory, 'token-monitor-quota.json');
  const value = { status: 'ok', updatedAt: 1000, accountPlan: 'Pro', csrfToken: 'must-not-cross',
    windows: [{ kind: 'weekly', name: 'Gemini weekly', remainingFraction: 0.6, resetTime: null, secret: 'discard' }] };
  fs.writeFileSync(file, JSON.stringify(value), { mode: 0o600 });
  const read = require('../../src/electron/antigravityLocalQuota').readLocalAntigravityQuota;
  const result = await read({ homeDir, now: () => 1001 });
  assert.equal(result.windows[0].remainingFraction, 0.6);
  assert.equal(result.csrfToken, undefined); assert.equal(result.windows[0].secret, undefined);
  await assert.rejects(read({ homeDir, now: () => 121001 }));
  await assert.rejects(read({ homeDir, now: () => 999 }));
  fs.chmodSync(file, 0o644); await assert.rejects(read({ homeDir, now: () => 1001 }));
  fs.chmodSync(file, 0o600);
  fs.renameSync(file, file + '.real'); fs.symlinkSync(file + '.real', file);
  await assert.rejects(read({ homeDir, now: () => 1001 }));
});

test('discovery skips an exited process and preserves cancellation', async () => {
  const reason = new Error('cancelled');
  const controller = new AbortController();
  const visited = [];
  const run = createLocalAntigravityProbe({ http: http.request, https: () => assert.fail('Local helper must not use TLS or disable certificate checks') }, {
    detectProcessInfos: async () => [{ pid: 1 }, { pid: 2 }],
    readConnection: async () => null,
    listeningPorts: async pid => { visited.push(pid); if (pid === 2) controller.abort(reason); throw reason; }
  });
  await assert.rejects(run({ signal: controller.signal }), reason);
  assert.deepEqual(visited, [1, 2]);
});
