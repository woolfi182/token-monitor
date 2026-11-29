'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { startCollector } = require('../../src/shared/collector');

test('offline collector keeps local usage across refresh without pricing or provider sync', { timeout: 10000 }, async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'tm-offline-'));
  const previous = process.env.TOKEN_MONITOR_SHARED_DIR;
  process.env.TOKEN_MONITOR_SHARED_DIR = root;
  t.after(() => {
    if (previous === undefined) delete process.env.TOKEN_MONITOR_SHARED_DIR;
    else process.env.TOKEN_MONITOR_SHARED_DIR = previous;
    fs.rmSync(root, { recursive: true, force: true });
  });
  let refreshes = 0;
  let syncs = 0;
  let scans = 0;
  const updates = [];
  const handle = startCollector({
    offlineOnly: true, clients: 'claude,antigravity', deviceId: 'offline-test',
    homeDir: root, historyEnabled: false, projectsEnabled: false,
    watchEnabled: false, wslScanEnabled: false, anchorPersistenceEnabled: false,
    dailyHistoryArchiveEnabled: false, intervalMs: 3600000,
    refreshPricingCatalog: async () => { refreshes++; },
    runAntigravitySync: async () => { syncs++; },
    runTokscale: async () => {
      scans++;
      return { entries: [{ client: 'claude', sessionId: 's', model: 'test', input: 100, output: 20 }] };
    },
    onUpdate: value => updates.push(value)
  });
  t.after(() => handle.stop());
  await handle.whenIdle();
  await handle.tick('manual', { forceSelfSync: ['antigravity'] });
  await handle.whenIdle();
  assert.ok(scans >= 3);
  assert.equal(updates.at(-1).today.totalTokens, 120);
  assert.equal(refreshes, 0);
  assert.equal(syncs, 0);
});
