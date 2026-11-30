'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { quotaRequestAllowed, quotaFetch } = require('../../src/electron/quotaNetwork');
const { enforceQuotaSettings, quotaIpcBlocked } = require('../../src/electron/quotaPolicy');
const { buildEdgeDockCells } = require('../../src/electron/renderer/edgeDock/presentation');
const { createElectronLimitsFetch } = require('../../src/electron/limits/fetch');
const { spawnSync } = require('node:child_process');
const { accountStatusProjection, accountFieldProjection } = require('../../src/electron/limits/accountSettings');

test('Private account projection excludes unsupported credential discovery and fields', () => {
  const settings = { quotaOnlyMode: true, clineApiKey: 'private', opencodeProfiles: { default: { apiKey: 'private' } } };
  const fields = accountFieldProjection(settings, { CLINE_API_KEY: 'private' });
  const status = accountStatusProjection(settings, { CLINE_API_KEY: 'private' });
  assert.equal(fields.opencodeProfiles, undefined);
  assert.equal(status.clineCredentialConfigured, undefined);
  assert.equal(JSON.stringify({ fields, status }).includes('private'), false);
});

test('quota transport ignores inherited proxies and keeps endpoint enforcement', async () => {
  let calls = 0;
  const request = createElectronLimitsFetch({
    env: { TOKEN_MONITOR_QUOTA_ONLY: '1', HTTPS_PROXY: 'http://untrusted.invalid:8080' },
    net: { fetch: quotaFetch(async () => { calls++; return { status: 200 }; }) },
    getRoute: () => { throw new Error('Private mode must not select a proxy transport'); }
  });
  await assert.rejects(request('https://example.com'), { code: 'ERR_QUOTA_NETWORK_POLICY' });
  await request('https://chatgpt.com/backend-api/wham/usage');
  assert.equal(calls, 1);
});

test('installed Node and Chromium hooks reject unrelated requests and redirects', () => {
  const result = spawnSync(process.execPath, ['-e', `
    const assert = require('node:assert/strict');
    const { installQuotaNetwork } = require('./src/electron/quotaNetwork');
    let callback, requests = 0;
    const net = {
      fetch: async () => { requests++; return { status: 200 }; },
      request: options => { requests++; assert.equal(options.redirect, 'error'); assert.equal(options.useSessionCookies, false); return {}; }
    };
    const session = { defaultSession: { webRequest: { onBeforeRequest(_filter, handler) { callback = handler; } } } };
    globalThis.fetch = async () => { throw new Error('Disallowed request reached transport'); };
    installQuotaNetwork({ app: { whenReady: () => Promise.resolve() }, session, net });
    (async () => {
      await Promise.resolve();
      await assert.rejects(globalThis.fetch('https://example.com'), { code: 'ERR_QUOTA_NETWORK_POLICY' });
      await assert.rejects(net.fetch('https://example.com'), { code: 'ERR_QUOTA_NETWORK_POLICY' });
      assert.throws(() => net.request('https://example.com'), { code: 'ERR_QUOTA_NETWORK_POLICY' });
      for (const protocol of ['http', 'https']) {
        for (const method of ['request', 'get']) assert.throws(() => require('node:' + protocol)[method](protocol + '://example.com'), { code: 'ERR_QUOTA_NETWORK_POLICY' });
      }
      callback({ url: 'https://example.com', method: 'GET' }, value => assert.equal(value.cancel, true));
      callback({ url: 'https://chatgpt.com/backend-api/wham/usage', method: 'GET' }, value => assert.equal(value.cancel, false));
      await net.fetch('https://chatgpt.com/backend-api/wham/usage');
      net.request('https://claude.ai/api/organizations');
      assert.equal(requests, 2);
    })().catch(error => { console.error(error); process.exitCode = 1; });
  `], { cwd: require('node:path').resolve(__dirname, '../..'), encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
});

test('quota transport permits provider readings and refuses unrelated requests before transport', async () => {
  let calls = 0;
  const fetch = quotaFetch(async (_url, options) => {
    calls++;
    assert.equal(options.redirect, 'error');
    assert.equal(options.credentials, 'omit');
    return { status: 200 };
  });
  await fetch('https://chatgpt.com/backend-api/wham/usage');
  await fetch('https://api.anthropic.com/api/oauth/usage');
  for (const url of ['https://example.com', 'https://chatgpt.com/backend-api/conversation',
    'https://chatgpt.com.attacker.test/backend-api/wham/usage', 'https://user:secret@chatgpt.com/backend-api/wham/usage',
    'http://chatgpt.com/backend-api/wham/usage', 'https://chatgpt.com:8443/backend-api/wham/usage',
    'https://raw.githubusercontent.com/prices', 'http://127.0.0.1:17321/api/ingest']) {
    await assert.rejects(fetch(url), { code: 'ERR_QUOTA_NETWORK_POLICY' });
  }
  assert.equal(calls, 2);
  assert.equal(quotaRequestAllowed('https://api.anthropic.com/api/oauth/usage', 'POST'), false);
  await assert.rejects(quotaFetch(async () => ({ status: 302 }))('https://chatgpt.com/backend-api/wham/usage'),
    { code: 'ERR_QUOTA_NETWORK_POLICY' });
});

test('private settings restore quota rings while rejecting online services and CLI fallbacks', () => {
  const settings = enforceQuotaSettings({ edgeDockItems: null, hubMode: 'host', pluginsEnabled: true,
    claudeCliFallbackEnabled: true, hiddenViews: 'limits,status', hiddenHomeModules: 'limits' });
  assert.equal(settings.limitsEnabled, true);
  assert.equal(settings.hubMode, 'local');
  assert.equal(settings.pluginsEnabled, false);
  assert.equal(settings.automaticAppUpdates, false);
  assert.equal(settings.claudeCliFallbackEnabled, false);
  assert.equal(settings.hiddenViews, 'status');
  const cells = buildEdgeDockCells({}, { items: settings.edgeDockItems, limitsEnabled: true });
  assert.equal(cells.filter(cell => cell.kind !== 'stat').length, 4);
  assert.equal(settings.antigravityLocalLimitsEnabled, true);
  assert.equal(enforceQuotaSettings({ antigravityLocalLimitsEnabled: false }).antigravityLocalLimitsEnabled, false);
  const disabled = enforceQuotaSettings({ limitsEnabled: false, limitProviders: 'codex,mimo', edgeDockItems: null });
  assert.equal(disabled.limitsEnabled, false);
  assert.equal(disabled.limitProviders, 'codex');
  for (const channel of ['codex:addAccount', 'codex:switchSystemAccount', 'antigravity:addAccount',
    'app:openExternal', 'plugins:list', 'syncContent:configure', 'appUpdate:install']) assert.equal(quotaIpcBlocked(channel), true, channel);
  for (const channel of ['limits:refresh', 'limits:probes', 'codex:accounts', 'cursor:loginManual', 'claude:saveWebAccount']) {
    assert.equal(quotaIpcBlocked(channel), false, channel);
  }
});
