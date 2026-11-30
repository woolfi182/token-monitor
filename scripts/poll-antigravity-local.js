// @ts-check
'use strict';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { createLocalAntigravityProbe } = require('./antigravity-local-probe');

async function main() {
  const directory = path.join(os.homedir(), '.gemini/antigravity-cli');
  const lock = fs.openSync(path.join(directory, 'token-monitor-quota.lock'), 'a', 0o600);
  const flock = require('koffi').load('/usr/lib/libSystem.B.dylib').func('int flock(int fd, int operation)');
  if (flock(lock, 2 | 4) !== 0) { fs.closeSync(lock); return; }
  const probe = createLocalAntigravityProbe({ http: require('node:http').request, https: require('node:https').request });
  let failures = 0;
  do {
    if (fs.existsSync(path.join(directory, 'token-monitor-stop'))) break;
    let reading;
    try {
      const result = await probe({});
      reading = { status: 'ok', updatedAt: Date.now(), accountPlan: result.accountPlan,
        accountEmail: result.accountEmail, windows: result.windows };
      failures = 0;
    } catch {
      reading = { status: 'unavailable', updatedAt: Date.now() };
      failures++;
    }
    const temporary = path.join(directory, `.quota-${randomUUID()}.tmp`);
    fs.writeFileSync(temporary, JSON.stringify(reading), { mode: 0o600, flag: 'wx' });
    fs.renameSync(temporary, path.join(directory, 'token-monitor-quota.json'));
    if (failures >= 3) break;
    await new Promise(resolve => setTimeout(resolve, 30000));
  } while (failures < 3);
  fs.closeSync(lock);
}
main().catch(() => { process.exitCode = 1; });
