'use strict';

const path = require('node:path');
const fs = require('node:fs');
const { execFileSync } = require('node:child_process');
const { app, dialog, ipcMain } = require('electron');
const { offlineIpcBlocked } = require('./offlinePolicy');
const quotaOnly = process.env.TOKEN_MONITOR_QUOTA_ONLY === '1';
const productName = quotaOnly ? 'Token Monitor Private' : 'Token Monitor Offline';

// Verify inherited App Sandbox network restrictions before application startup.
try {
  if (process.mas !== true) throw new Error('The App Sandbox Electron build is required.');
  if (!quotaOnly) execFileSync(path.join(process.resourcesPath, 'offline-network-check'), [], { timeout: 5000 });
} catch (_) {
  dialog.showErrorBox('Token Monitor Offline', 'Network protection is unavailable. Rebuild or reinstall the signed offline app. The app will not start without its macOS network restriction.');
  app.exit(1);
  return;
}

app.setName(productName);
process.env.HOME = require('node:os').userInfo().homedir;
const root = path.join(app.getPath('appData'), productName);
fs.mkdirSync(root, { recursive: true, mode: 0o700 });
app.setPath('userData', root);
// POSIX advisory locks work inside App Sandbox, unlike Chromium's Unix-socket
// singleton. The kernel releases this lock on exit, including crashes.
const lockFd = fs.openSync(path.join(root, 'instance.lock'), 'a', 0o600);
const flock = require('koffi').load('/usr/lib/libSystem.B.dylib').func('int flock(int fd, int operation)');
if (flock(lockFd, 2 | 4) !== 0) {
  fs.closeSync(lockFd);
  app.exit(0);
  return;
}
process.env.TOKEN_MONITOR_SHARED_DIR = root;
process.env.TOKSCALE_CONFIG_DIR = path.join(root, 'tokscale');
process.env.TOKEN_MONITOR_OFFLINE = '1';
require('./offlineFolders').restoreOfflineFolders();
const register = ipcMain.handle.bind(ipcMain);
const blocked = quotaOnly ? require('./quotaPolicy').quotaIpcBlocked : offlineIpcBlocked;
ipcMain.handle = (channel, handler) => register(channel, (event, ...args) => {
  const supportedProvider = !quotaOnly || !channel.startsWith('limits:') || typeof args[0] !== 'string'
    || require('./quotaPolicy').QUOTA_PROVIDERS.includes(args[0]);
  if (blocked(channel) || !supportedProvider) throw new Error(`Unavailable in ${productName}`);
  return handler(event, ...args);
});
if (quotaOnly) require('./quotaNetwork').installQuotaNetwork(require('electron'));
require('./launch');
if (process.argv.includes('--offline-diagnostics')) require('./offlineDiagnostics').runOfflineDiagnostics();
