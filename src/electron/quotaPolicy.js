// @ts-check
'use strict';

const { OFFLINE_SETTINGS } = require('./offlinePolicy');
const QUOTA_PROVIDERS = ['codex', 'claude', 'cursor', 'antigravity'];

/** @param {Record<string, any>} settings */
function enforceQuotaSettings(settings) {
  const enabled = settings.limitsEnabled !== false;
  const antigravityLocalEnabled = settings.antigravityLocalLimitsEnabled !== false;
  const selected = String(settings.limitProviders || '').split(',').filter(id => QUOTA_PROVIDERS.includes(id));
  Object.assign(settings, OFFLINE_SETTINGS, { offlineMode: false, quotaOnlyMode: true,
    limitsEnabled: enabled, limitProviders: selected.join(','), claudeCliFallbackEnabled: false,
    antigravityLocalLimitsEnabled: antigravityLocalEnabled });
  settings.hiddenViews = String(settings.hiddenViews || '').split(',').filter(id => id && id !== 'limits' && id !== 'status').concat('status').join(',');
  settings.hiddenHomeModules = String(settings.hiddenHomeModules || '').split(',').filter(id => id && id !== 'limits').join(',');
  if (settings.edgeDockItems === null) {
    settings.edgeDockEnabled = true;
    settings.edgeDockMode = 'always';
    settings.edgeDockItems = [{ type: 'stat', metric: 'today' },
      ...QUOTA_PROVIDERS.map(provider => ({ type: 'limit', provider })),
      { type: 'stat', metric: 'sessions' }];
  }
  return settings;
}

/** Only quota reads and credential forms; no CLI logins or account switching.
 * @param {string} channel */
function quotaIpcBlocked(channel) {
  if (/^(plugins|syncContent|workbuddy|mimo|opencode|minimax|thirdparty|copilot):/.test(channel)) return true;
  if (['serviceStatus:get', 'app:openExternal', 'appUpdate:checkNow', 'appUpdate:download', 'appUpdate:install', 'hub:regenerateSecret'].includes(channel)) return true;
  return /^(codex|claude|cursor|antigravity):/.test(channel) && ![
    'codex:accounts', 'codex:setAccountEnabled', 'codex:removeAccount', 'codex:refreshAccountLimits',
    'claude:accounts', 'claude:saveWebAccount', 'claude:removeWebAccount', 'claude:setAccountEnabled',
    'cursor:status', 'cursor:loginManual', 'cursor:setAccountEnabled',
    'antigravity:accounts', 'antigravity:setAccountEnabled', 'antigravity:removeAccount'
  ].includes(channel);
}

module.exports = { QUOTA_PROVIDERS, enforceQuotaSettings, quotaIpcBlocked };
