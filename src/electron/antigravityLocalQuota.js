// @ts-check
'use strict';
const fs = require('node:fs/promises');
const { constants } = require('node:fs');
const path = require('node:path');
const os = require('node:os');

/** Read only fresh, credential-free quota data published by the local helper.
 * @param {Record<string, any>} deps */
async function readLocalAntigravityQuota(deps = {}) {
  let handle;
  try {
    handle = await fs.open(path.join(deps.homeDir || os.homedir(), '.gemini/antigravity-cli/token-monitor-quota.json'), constants.O_RDONLY | constants.O_NOFOLLOW);
    const stat = await handle.stat();
    if (!stat.isFile() || stat.size > 65536 || (stat.mode & 0o077) !== 0 || stat.uid !== process.getuid?.()) throw new Error('Invalid quota file');
    const value = JSON.parse(await handle.readFile('utf8'));
    const age = (deps.now || Date.now)() - value.updatedAt;
    if (!Number.isFinite(age) || age < 0 || age > 120000 || value.status !== 'ok') throw new Error('Local quota helper is not reporting fresh readings');
    if (!Array.isArray(value.windows) || value.windows.length > 32 || !value.windows.every((/** @type {any} */ w) =>
      ['session', 'weekly'].includes(w.kind) && typeof w.name === 'string' && w.name.length <= 128
      && Number.isFinite(w.remainingFraction) && w.remainingFraction >= 0 && w.remainingFraction <= 1
      && (w.resetTime === null || typeof w.resetTime === 'string' && Number.isFinite(Date.parse(w.resetTime))))) throw new Error('Invalid quota windows');
    return { accountPlan: typeof value.accountPlan === 'string' ? value.accountPlan.slice(0, 128) : '',
      accountEmail: typeof value.accountEmail === 'string' ? value.accountEmail.slice(0, 320) : '', sourceDetail: 'cli',
      windows: value.windows.map((/** @type {any} */ w) => ({ kind: w.kind, name: w.name, remainingFraction: w.remainingFraction,
        resetTime: w.resetTime, showMeter: true })) };
  } catch (error) {
    throw Object.assign(new Error('Local Antigravity quota unavailable. Run the connection helper inside Antigravity.'), { status: 'unavailable', cause: error });
  } finally { await handle?.close(); }
}
module.exports = { readLocalAntigravityQuota };
