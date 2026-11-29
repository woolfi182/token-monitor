'use strict';

// Explicit local acceptance check. Reports and screenshots stay in the app's
// sandbox container; no session contents are included in the JSON report.
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { app, webContents, BrowserWindow } = require('electron');

function runOfflineDiagnostics() {
  app.whenReady().then(() => {
    setTimeout(async () => {
      const output = path.join(app.getPath('userData'), 'offline-diagnostics');
      fs.mkdirSync(output, { recursive: true, mode: 0o700 });
      const runId = process.argv.find(arg => arg.startsWith('--offline-check-id='))?.split('=')[1] || null;
      const report = { runId, mas: process.mas === true, networkDenied: false, views: [] };
      let succeeded = false;
      try {
        execFileSync(path.join(process.resourcesPath, 'offline-network-check'), [], { timeout: 5000 });
        report.networkDenied = true;
        for (const view of webContents.getAllWebContents()) {
          const url = view.getURL();
          if (!url.includes('/renderer/index.html') && !url.includes('/renderer/edgeDock/index.html')) continue;
          const screenshot = await view.capturePage();
          const file = `widget-${view.id}.png`;
          fs.writeFileSync(path.join(output, file), screenshot.toPNG(), { mode: 0o600 });
          const window = BrowserWindow.fromWebContents(view);
          report.views.push({ title: view.getTitle(), surface: new URL(url).searchParams.get('surface'),
            visible: window?.isVisible(), bounds: window?.getBounds(), screenshot: file, size: screenshot.getSize() });
        }
        fs.writeFileSync(path.join(output, 'report.json'), JSON.stringify(report, null, 2), { mode: 0o600 });
        console.log('[offline] Acceptance report:', output);
        succeeded = true;
      } catch (error) {
        console.error('[offline] Acceptance check failed:', error);
      } finally { if (succeeded) app.quit(); else app.exit(1); }
    }, 15000);
  });
}

module.exports = { runOfflineDiagnostics };
