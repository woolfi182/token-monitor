// @ts-check
'use strict';

// Run inside an Antigravity terminal tool. Never print the session credential.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

function connectionFromEnvironment(env) {
  const address = env.ANTIGRAVITY_LS_ADDRESS || '';
  const token = env.ANTIGRAVITY_CSRF_TOKEN || env.ANTIGRAVITY_SERVER_CSRF_TOKEN || '';
  if (!address || !token) throw new Error('Run this command through a terminal tool inside your running Antigravity session. Its local RPC environment is required.');
  const url = new URL(address.includes('://') ? address : `https://${address}`);
  if (!['http:', 'https:'].includes(url.protocol) || !['localhost', '127.0.0.1'].includes(url.hostname)
      || !url.port || url.username || url.password || url.search || url.hash || url.pathname !== '/') {
    throw new Error('Antigravity did not supply a loopback RPC address.');
  }
  if (typeof token !== 'string' || token.length > 4096 || /[\r\n]/.test(token)) throw new Error('Invalid local RPC token.');
  return { scheme: url.protocol.slice(0, -1), port: Number(url.port), csrfToken: token };
}

async function main() {
  const stopFile = path.join(os.homedir(), '.gemini/antigravity-cli/token-monitor-stop');
  if (process.argv.includes('--stop')) {
    fs.writeFileSync(stopFile, '', { mode: 0o600 });
    console.log('Local quota reader will stop after the current probe and polling wait finish.');
    return;
  }
  const descriptor = process.argv.includes('--upgrade-existing')
    ? await require('./antigravity-local-probe').readConnection(os.homedir()) : connectionFromEnvironment(process.env);
  if (!descriptor) throw new Error('No private connection descriptor is available.');
  fs.rmSync(stopFile, { force: true });
  const directory = path.join(os.homedir(), '.gemini', 'antigravity-cli');
  fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
  const destination = path.join(directory, 'token-monitor-rpc.json');
  const temporary = path.join(directory, `.token-monitor-rpc-${randomUUID()}.tmp`);
  fs.writeFileSync(temporary, JSON.stringify(descriptor), { mode: 0o600, flag: 'wx' });
  fs.renameSync(temporary, destination);
  const child = require('node:child_process').spawn(process.execPath, [path.join(__dirname, 'poll-antigravity-local.js')], { detached: true, stdio: 'ignore' });
  child.unref();
  console.log('Saved the local Antigravity connection for Token Monitor. Started the local quota reader. Credentials stay in the helper and are sent only to the verified local service. Re-run after starting a new Antigravity session.');
}
if (require.main === module) {
  main().catch(error => { console.error(error.message); process.exitCode = 1; });
}
module.exports = { connectionFromEnvironment };
