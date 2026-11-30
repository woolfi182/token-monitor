// @ts-check
'use strict';
const fs = require('node:fs/promises');
const { constants } = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const tls = require('node:tls');
const probe = require('../src/shared/providers/antigravity/probe');

const METHODS = new Set(['GetUnleashData', 'RetrieveUserQuotaSummary', 'GetUserStatus']);

/** @param {string} homeDir */
async function readConnection(homeDir) {
  const file = path.join(homeDir, '.gemini/antigravity-cli/token-monitor-rpc.json');
  let handle;
  try {
    handle = await fs.open(file, constants.O_RDONLY | constants.O_NOFOLLOW);
    const stat = await handle.stat();
    if (!stat.isFile() || stat.size > 8192 || (stat.mode & 0o077) !== 0 || stat.uid !== process.getuid?.()) return null;
    const value = JSON.parse(await handle.readFile('utf8'));
    if (!['http', 'https'].includes(value.scheme) || !Number.isInteger(value.port) || value.port < 1 || value.port > 65535
        || typeof value.csrfToken !== 'string' || !value.csrfToken || value.csrfToken.length > 4096 || /[\r\n]/.test(value.csrfToken)) return null;
    return value;
  } catch { return null; }
  finally { await handle?.close(); }
}

// Captured native transports are a main-only capability. General HTTP, fetch,
// Chromium, and renderer requests retain the provider endpoint deny policy.
/** @param {{http: typeof import('node:http').request, https: typeof import('node:https').request}} transports
 * @param {Record<string, any>} deps */
function createLocalAntigravityProbe(transports, deps = {}) {
  return async (/** @type {Record<string, any>} */ runtime = {}) => {
    /** @type {Record<string, any>} */
    const io = { ...runtime, ...deps, includeInteractiveCli: true };
    const infos = await (deps.detectProcessInfos || probe.detectProcessInfos)(io);
    const descriptor = await (deps.readConnection || readConnection)(io.homeDir || os.homedir());
    const owners = new Map();
    const candidates = [];
    for (const info of infos) {
      let ports;
      try { ports = await (deps.listeningPorts || probe.listeningPorts)(info.pid, { ...io, ipv4LoopbackOnly: true }); }
      catch (error) { if (io.signal?.aborted) throw error; continue; }
      const connection = info.kind === 'cli' && descriptor && ports.includes(descriptor.port) ? descriptor : null;
      const token = info.csrfToken || connection?.csrfToken;
      if (!token) continue;
      const permitted = connection && !info.csrfToken ? [connection.port] : ports;
      for (const port of permitted) owners.set(port, { pid: info.pid, token });
      candidates.push({ ...info, csrfToken: token, hubPort: connection?.port || info.hubPort, extensionPort: null, extensionCsrfToken: null });
    }
    if (!candidates.length) throw Object.assign(new Error('No authenticated local Antigravity service. Run the connection helper inside Antigravity.'), { status: 'notConfigured' });
    return probe.probe({ ...io,
      detectProcessInfos: async () => candidates,
      listeningPorts: async (/** @type {number} */ pid) => [...owners].filter(([, owner]) => owner.pid === pid).map(([port]) => port),
      callLs: async (/** @type {any} */ args) => {
        const owner = owners.get(args.port);
        if (!owner || args.csrfToken !== owner.token || !METHODS.has(args.method)
            || !['http', 'https'].includes(args.scheme) || args.host && args.host !== '127.0.0.1') {
          throw Object.assign(new Error('Unapproved local Antigravity request'), { status: 'unavailable' });
        }
        return probe.callLs({ ...args, desktopPid: undefined, host: '127.0.0.1' }, {
          request: (/** @type {import('node:http').RequestOptions} */ options, /** @type {(response: import('node:http').IncomingMessage) => void} */ callback) => transports[/** @type {'http'|'https'} */ (args.scheme)]({ ...options,
            // The helper verifies the peer before transmitting any credentials.
            createConnection: (_options, done) => {
              void (deps.connectVerifiedSocket || probe.connectVerifiedDesktopSocket)(args.port, owner.pid, args.timeoutMs || 5000, args.signal, io)
                .then((/** @type {import('node:net').Socket} */ socket) => done(null, args.scheme === 'https'
                  ? tls.connect({ socket, rejectUnauthorized: false }) : socket), done);
            }
          }, callback)
        });
      }
    });
  };
}
module.exports = { createLocalAntigravityProbe, readConnection };
