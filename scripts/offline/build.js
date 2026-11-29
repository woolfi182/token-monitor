'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { build, Platform } = require('electron-builder');
const packageJson = require('../../package.json');

async function main() {
  if (process.platform !== 'darwin') throw new Error('The offline launcher requires macOS.');
  const root = path.resolve(__dirname, '../..');
  const quotaOnly = process.argv.includes('--quota-only');
  const output = path.join(root, 'build/offline');
  fs.mkdirSync(output, { recursive: true });
  for (const name of ['network-check']) {
    execFileSync('/usr/bin/clang', ['-Wall', '-Wextra', '-Werror', '-O2',
      path.join(root, `native/offline/${name}.c`), '-o', path.join(output, name)], { stdio: 'inherit' });
  }
  await build({
    targets: Platform.MAC.createTarget('mas-dev'),
    config: {
      ...packageJson.build,
      appId: quotaOnly ? 'com.woolfi.tokenmonitor.private' : 'com.woolfi.tokenmonitor.offline',
      productName: quotaOnly ? 'Token Monitor Private' : 'Token Monitor Offline',
      forceCodeSigning: false,
      publish: null,
      extraMetadata: { main: quotaOnly ? 'src/electron/quotaLaunch.js' : 'src/electron/offlineLaunch.js' },
      directories: { output: quotaOnly ? 'dist/private' : 'dist/offline' },
      extraResources: [{ from: 'build/offline/network-check', to: 'offline-network-check' }],
      mac: { ...packageJson.build.mac, identity: null, forceCodeSigning: false, target: 'dir',
        extendInfo: { LSUIElement: true, ElectronTeamID: 'group' } },
      mas: { identity: '-', forceCodeSigning: false,
        entitlements: quotaOnly ? 'native/offline/mas-quota.entitlements' : 'native/offline/mas.entitlements',
        entitlementsInherit: 'native/offline/mas-inherit.entitlements',
        preAutoEntitlements: false, hardenedRuntime: false,
        binaries: ['Contents/Resources/offline-network-check'] },
      masDev: { identity: '-', forceCodeSigning: false }
    }
  });
}

main().catch(error => { console.error(error); process.exitCode = 1; });
