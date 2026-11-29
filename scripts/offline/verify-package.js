'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const { randomUUID } = require('node:crypto');

async function main() {
  const quotaOnly = process.argv.includes('--quota-only');
  const name = quotaOnly ? 'Token Monitor Private' : 'Token Monitor Offline';
  const variant = quotaOnly ? 'private' : 'offline';
  const executable = path.resolve(__dirname, `../../dist/${variant}/mas-dev-${process.arch}/${name}.app/Contents/MacOS/${name}`);
  const log = fs.openSync(path.join(os.tmpdir(), 'token-monitor-offline-check.log'), 'w', 0o600);
  const runId = randomUUID();
  const first = spawn(executable, ['--offline-diagnostics', `--offline-check-id=${runId}`], { stdio: ['ignore', log, log] });
  const firstExit = once(first, 'exit');
  await new Promise(resolve => setTimeout(resolve, 3000));
  assert.equal(first.exitCode, null, 'first app remains running');
  const second = spawn(executable, [], { stdio: ['ignore', log, log] });
  const timer = setTimeout(() => second.kill('SIGTERM'), 5000);
  const [secondCode, secondSignal] = await once(second, 'exit');
  clearTimeout(timer);
  assert.equal(secondCode, 0, `second launch should exit immediately, signal=${secondSignal}`);
  assert.equal(first.exitCode, null, 'second launch did not stop the first collector');
  const [firstCode] = await firstExit;
  assert.equal(firstCode, 0);
  fs.closeSync(log);
  const folder = path.join(os.homedir(), `Library/Containers/com.woolfi.tokenmonitor.${variant}/Data/Library/Application Support/${name}/offline-diagnostics`);
  const report = JSON.parse(fs.readFileSync(path.join(folder, 'report.json'), 'utf8'));
  assert.equal(report.runId, runId, 'acceptance report belongs to this launch');
  assert.equal(report.mas, true);
  assert.equal(quotaOnly ? report.quotaPolicyVerified : report.networkDenied, true);
  assert.ok(report.views.some(view => view.size.width > 0 && view.size.height > 0));
  console.log(`PASS: ${quotaOnly ? 'Provider endpoint restrictions' : 'App Sandbox network denial'}, rendered widget, and simultaneous-launch lock.`);
}

main().catch(error => { console.error(error); process.exitCode = 1; });
