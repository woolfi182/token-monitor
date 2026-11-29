'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { enforceOfflineSettings, offlineIpcBlocked } = require('../../src/electron/offlinePolicy');
const { usageConfigFromSettings } = require('../../src/electron/runtimeConfig');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { buildEdgeDockCells } = require('../../src/electron/renderer/edgeDock/presentation');

test('offline automatic dock shows local statistics and preserves custom layouts', () => {
  const stats = { periods: { today: { tokens: 4200 }, month: { tokens: 8400 } } };
  const settings = enforceOfflineSettings({ edgeDockItems: null });
  const cells = buildEdgeDockCells(stats, { items: settings.edgeDockItems, limitsEnabled: settings.limitsEnabled });
  assert.deepEqual(cells.map(cell => cell.id), ['stat:today', 'stat:month', 'stat:sessions']);
  for (const items of [[], [{ type: 'stat', metric: 'liveRate' }]]) {
    assert.equal(enforceOfflineSettings({ edgeDockItems: items }).edgeDockItems, items);
  }
  assert.equal(Object.hasOwn(enforceOfflineSettings({ glassOpacity: 70 }), 'edgeDockItems'), false,
    'unrelated settings patches must not reset the dock layout');
});

test('offline settings reject enabling online services while retaining appearance', () => {
  const settings = enforceOfflineSettings({
    hubMode: 'host', hubUrl: 'https://example.test', limitsEnabled: true,
    pluginsEnabled: true, automaticAppUpdates: true, discordRpcEnabled: true,
    codexDotsEnabled: true, theme: 'dark', glassOpacity: 68, hiddenViews: 'project', hiddenHomeModules: 'tool,device'
  });
  assert.equal(settings.hubMode, 'local');
  assert.equal(settings.hubUrl, '');
  for (const key of ['limitsEnabled', 'pluginsEnabled', 'automaticAppUpdates', 'discordRpcEnabled', 'codexDotsEnabled']) {
    assert.equal(settings[key], false, key);
  }
  assert.equal(settings.hiddenViews, 'project,limits,status');
  assert.equal(settings.hiddenHomeModules, 'tool,device,limits');
  enforceOfflineSettings(settings);
  assert.equal(settings.hiddenViews, 'project,limits,status');
  assert.equal(settings.theme, 'dark');
  assert.equal(settings.glassOpacity, 68);
  assert.equal(usageConfigFromSettings(settings, { offlineOnly: true }).offlineOnly, true);
  const attemptedOverride = enforceOfflineSettings({ ...settings, offlineMode: false, limitsEnabled: true, hubMode: 'host' });
  assert.equal(attemptedOverride.offlineMode, true);
  assert.equal(attemptedOverride.limitsEnabled, false);
  assert.equal(attemptedOverride.hubMode, 'local');
});

test('offline IPC rejects account, sync, updater and external browser operations', () => {
  for (const channel of ['limits:accountSlots', 'codex:login', 'mimo:openConsole',
    'syncContent:configure', 'app:openExternal', 'appUpdate:install', 'serviceStatus:get']) {
    assert.equal(offlineIpcBlocked(channel), true, channel);
  }
  for (const channel of ['settings:get', 'settings:update', 'stats:get', 'appearance:getNativeMaterial', 'usage:rescanClient']) {
    assert.equal(offlineIpcBlocked(channel), false, channel);
  }
});

test('the actual settings patch boundary never accepts a renderer-supplied runtime identity', () => {
  const main = fs.readFileSync(path.join(__dirname, '../../src/electron/main.js'), 'utf8');
  const start = main.indexOf('    const normalizedPatch = { ...patch, currency: normalizedCurrency };');
  const end = main.indexOf('    // Only Cursor', start);
  assert.ok(start >= 0 && end > start);
  for (const offlineMode of [true, false]) {
    const normalized = vm.runInNewContext(`${main.slice(start, end)}\nnormalizedPatch`, {
      patch: { offlineMode, glassOpacity: 73 }, normalizedCurrency: 'USD'
    });
    assert.equal(Object.hasOwn(normalized, 'offlineMode'), false);
    assert.equal(normalized.glassOpacity, 73);
    assert.equal({ offlineMode: true, ...normalized }.offlineMode, true);
  }
});
