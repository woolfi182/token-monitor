'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const { EventEmitter } = require('node:events');
const { createHash } = require('node:crypto');
const { fetchClaudeAccountsLimits, fetchClaudeLimits } = require('../../src/shared/providers/claude/limits');
const { buildEdgeDockCells } = require('../../src/electron/renderer/edgeDock/presentation');
const { providerPhysicalBoundMs } = require('../../src/shared/limits/collector');

function fixture({ failSecond = false, sameAccount = false, missingSecond = false } = {}) {
  const root = '/profiles/claude-work2';
  const service = `Claude Code-credentials-${createHash('sha256').update(root).digest('hex').slice(0, 8)}`;
  const services = [];
  const deps = {
    providerRuntimeState: new Map(), env: {}, platform: 'darwin', claudeAdditionalConfigDirs: [root],
    stat: async () => { throw Object.assign(new Error('missing'), { code: 'ENOENT' }); },
    spawn: (_cmd, args) => {
      const child = new EventEmitter();
      child.stdout = new EventEmitter(); child.stderr = new EventEmitter(); child.kill = () => {};
      services.push(args[2]);
      process.nextTick(() => {
        if (missingSecond && args[2] === service) { child.emit('close', 44); return; }
        child.stdout.emit('data', JSON.stringify({ claudeAiOauth: { accessToken: args[2] === service ? 'second' : 'first' } }));
        child.emit('close', 0);
      });
      return child;
    },
    fetch: async (url, init) => {
      const second = init.headers.authorization === 'Bearer second';
      if (second && failSecond) return { ok: false, status: 503 };
      return { ok: true, json: async () => url.includes('/profile')
        ? { account: { uuid: second && !sameAccount ? 'two' : 'one' }, organization: { uuid: 'org' } }
        : { seven_day: { utilization: second ? 30 : 80 } } };
    }
  };
  return { deps, services, service, root };
}
const options = { claudeCliFallbackEnabled: false };

test('custom Claude roots use independent Keychain credentials and independent quota rings', async () => {
  const f = fixture();
  const rows = await fetchClaudeAccountsLimits(options, f.deps);
  assert.deepEqual(f.services, ['Claude Code-credentials', f.service]);
  assert.equal(rows.length, 2);
  assert.notEqual(rows[0].accountKey, rows[1].accountKey);
  const stats = { limits: { providers: rows } };
  const cells = buildEdgeDockCells(stats, { items: [{ type: 'limit', provider: 'claude' }], separateClaudeAccounts: true });
  assert.equal(cells.length, 2);
  assert.deepEqual(cells.map(cell => cell.remainingPercent).sort(), [20, 70]);
  assert.notEqual(cells[0].id, cells[1].id);
  const single = buildEdgeDockCells({ limits: { providers: [rows[0]] } }, { items: [{ type: 'limit', provider: 'claude' }], separateClaudeAccounts: true });
  assert.equal(single[0].id, cells[0].id);
  assert.ok(cells.every(cell => cell.accounts.length === 1 && cell.usage === null && !cell.sessions.length));
  assert.equal(buildEdgeDockCells(stats, { items: [{ type: 'limit', provider: 'claude' }] }).length, 1);
  assert.equal(buildEdgeDockCells(stats, { items: [{ type: 'limit', provider: 'claude', hiddenAccounts: [rows[0].accountKey] }], separateClaudeAccounts: true }).length, 1);
});

test('outer provider deadline budgets every distinct valid additional local root', () => {
  assert.equal(providerPhysicalBoundMs('claude', {}, { env: {}, providerPhysicalBounds: { claude: 100 },
    claudeAdditionalConfigDirs: ['/profiles/work', '/profiles/work', 'relative', null] }), 200);
});

test('an unavailable second profile does not retire its previous quota or suppress the first', async () => {
  const previous = await fetchClaudeAccountsLimits(options, fixture().deps);
  const rows = await fetchClaudeAccountsLimits({ ...options, previousLimits: { providers: previous } }, fixture({ failSecond: true }).deps);
  assert.ok(rows.some(row => row.status === 'ok'));
  assert.ok(rows.every(row => !row.removed));
});

test('two roots for the same subscription deduplicate and account refresh returns only its identity', async () => {
  assert.equal((await fetchClaudeAccountsLimits(options, fixture({ sameAccount: true }).deps)).length, 1);
  const previous = await fetchClaudeAccountsLimits(options, fixture().deps);
  const key = previous[1].accountKey;
  const rows = await fetchClaudeAccountsLimits({ ...options, limitRefreshScope: { accountKey: key } }, fixture().deps);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].accountKey, key);
});

test('a missing explicit custom Keychain login never reads the default login', async () => {
  const f = fixture({ missingSecond: true });
  await assert.rejects(fetchClaudeLimits(options, { ...f.deps, env: { CLAUDE_CONFIG_DIR: f.root } }), { status: 'notConfigured' });
  assert.deepEqual(f.services, [f.service]);
});
