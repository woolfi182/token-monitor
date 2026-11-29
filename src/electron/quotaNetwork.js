'use strict';

// Application-enforced endpoint policy. App Sandbox cannot restrict domains;
// this mode has outgoing networking, unlike the fully offline target.
function quotaRequestAllowed(input, method = 'GET') {
  let url;
  try { url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url); } catch (_) { return false; }
  if (url.protocol !== 'https:' || url.username || url.password || (url.port && url.port !== '443')) return false;
  method = method.toUpperCase();
  const p = url.pathname;
  if (url.hostname === 'chatgpt.com' && method === 'GET') return /^\/backend-api\/wham\/(usage|rate-limit-reset-credits)$/.test(p);
  if (url.hostname === 'api.anthropic.com' && method === 'GET') return /^\/api\/oauth\/(usage|profile)$/.test(p);
  if (url.hostname === 'claude.ai' && method === 'GET') return /^\/api\/(account|organizations(?:\/[a-zA-Z0-9-]+\/(usage|prepaid\/credits))?)$/.test(p);
  if (url.hostname === 'console.anthropic.com' && method === 'POST') return p === '/v1/oauth/token';
  if (url.hostname === 'cursor.com') return ['GET', 'POST'].includes(method) && [
    '/api/usage-summary', '/api/auth/me', '/api/usage', '/api/dashboard/get-sand-usage-status',
    '/api/dashboard/get-plan-info', '/api/dashboard/get-user-prepaid-billing'
  ].includes(p);
  if (url.hostname === 'api2.cursor.sh' && method === 'POST') return p === '/aiserver.v1.DashboardService/GetCurrentPeriodUsage';
  return false;
}

function deny() { throw Object.assign(new Error('Private mode permits provider quota endpoints only'), { code: 'ERR_QUOTA_NETWORK_POLICY' }); }

function quotaFetch(transport) {
  return async (input, init = {}) => {
    if (!quotaRequestAllowed(input, init.method || input?.method || 'GET')) deny();
    // No redirect is followed, so credentials cannot travel to another endpoint.
    const response = await transport(input, { ...init, redirect: 'error', credentials: 'omit', cache: 'no-store' });
    if (response.status >= 300 && response.status < 400) deny();
    return response;
  };
}

function installQuotaNetwork({ app, session, net }) {
  globalThis.fetch = quotaFetch(globalThis.fetch);
  net.fetch = quotaFetch(net.fetch.bind(net));
  const netRequest = net.request.bind(net);
  net.request = (input) => {
    const options = typeof input === 'string' ? { url: input } : input;
    if (!quotaRequestAllowed(options.url, options.method || 'GET')) deny();
    return netRequest({ ...options, redirect: 'error', useSessionCookies: false });
  };
  // Cursor's native HTTPS quota probe has no redirect support. Gate its actual
  // request options as well as Chromium traffic (including Claude Web).
  for (const protocol of ['http', 'https']) {
    const module = require(`node:${protocol}`);
    const request = module.request;
    module.request = function (input, options, callback) {
      const fromUrl = typeof input === 'string' || input instanceof URL;
      const opts = fromUrl ? { ...require('node:url').urlToHttpOptions(new URL(input)), ...(typeof options === 'object' ? options : {}) } : input;
      const hostname = opts.hostname || opts.host || 'localhost';
      const url = `${opts.protocol || `${protocol}:`}//${hostname}${opts.port ? `:${opts.port}` : ''}${opts.path || '/'}`;
      if (opts.socketPath || opts.createConnection || opts.auth || !quotaRequestAllowed(url, opts.method || 'GET')) deny();
      return request.call(this, input, options, callback);
    };
    module.get = function (...args) { const req = module.request(...args); req.end(); return req; };
  }
  app.whenReady().then(() => {
    session.defaultSession.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*', 'ws://*/*', 'wss://*/*'] },
      (details, callback) => callback({ cancel: !quotaRequestAllowed(details.url, details.method) }));
  });
}

module.exports = { quotaRequestAllowed, quotaFetch, installQuotaNetwork };
