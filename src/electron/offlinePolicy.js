// @ts-check
'use strict';

// Applied both on load and before settings updates. Offline is a separate
// product entry point, never a preference that a renderer can turn off.
const OFFLINE_SETTINGS = Object.freeze({
  offlineMode: true,
  hubMode: 'local', hubUrl: '', secret: '', hubHostSecret: '', hubProfiles: [],
  limitsEnabled: false, limitProviders: '', pluginsEnabled: false,
  automaticAppUpdates: false, discordRpcEnabled: false,
  codexDotsEnabled: false, codexResetForecastEnabled: false,
  opencodeLocalLimitsEnabled: false, antigravityLocalLimitsEnabled: false,
  startAtLogin: false, proxyUrl: '', noProxy: '',
  pluginSkinRef: null
});

/** @param {Record<string, any>} settings */
function enforceOfflineSettings(settings) {
  Object.assign(settings, OFFLINE_SETTINGS);
  // The online automatic layout contains only quota meters. Offline builds
  // need local usage instead; keep explicit user layouts, including empty ones.
  if (settings.edgeDockItems === null) {
    settings.edgeDockItems = ['today', 'month', 'sessions'].map(metric => ({ type: 'stat', metric }));
  }
  settings.hiddenViews = [...new Set([...String(settings.hiddenViews || '').split(',').filter(Boolean), 'limits', 'status'])].join(',');
  settings.hiddenHomeModules = [...new Set([...String(settings.hiddenHomeModules || '').split(',').filter(Boolean), 'limits'])].join(',');
  return settings;
}

/** @param {string} channel */
function offlineIpcBlocked(channel) {
  return /^(limits|antigravity|workbuddy|mimo|cursor|claude|opencode|minimax|thirdparty|codex|copilot|plugins|syncContent):/.test(channel)
    || ['serviceStatus:get', 'app:openExternal', 'appUpdate:checkNow', 'appUpdate:download', 'appUpdate:install', 'hub:regenerateSecret'].includes(channel);
}

module.exports = { OFFLINE_SETTINGS, enforceOfflineSettings, offlineIpcBlocked };
