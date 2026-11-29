'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { app } = require('electron');
const { writePrivateJsonAtomic } = require('../shared/credentialStore');
let bookmarks = {};
const active = new Map();
const bookmarkFile = () => path.join(app.getPath('userData'), 'folder-bookmarks.json');

function start(folder, bookmark) {
  if (active.has(folder)) return;
  active.set(folder, app.startAccessingSecurityScopedResource(bookmark));
}

function restoreOfflineFolders() {
  try {
    const saved = JSON.parse(fs.readFileSync(bookmarkFile(), 'utf8'));
    if (!saved || typeof saved !== 'object' || Array.isArray(saved)) throw new Error('Invalid folder grant file');
    bookmarks = Object.fromEntries(Object.entries(saved).filter(([folder, bookmark]) => path.isAbsolute(folder) && typeof bookmark === 'string' && bookmark));
  }
  catch (error) { if (error.code !== 'ENOENT') console.warn('[offline] Could not restore folder grants:', error.message); }
  for (const [folder, bookmark] of Object.entries(bookmarks)) {
    try { start(folder, bookmark); }
    catch (_) { console.warn('[offline] Select the source folder again:', folder); }
  }
  app.on('will-quit', () => { for (const stop of active.values()) stop(); });
}

function rememberOfflineFolder(folder, bookmark) {
  if (!bookmark) throw new Error('macOS did not grant persistent access to this folder.');
  start(folder, bookmark);
  bookmarks[folder] = bookmark;
  writePrivateJsonAtomic(bookmarkFile(), bookmarks);
}

module.exports = { restoreOfflineFolders, rememberOfflineFolder };
