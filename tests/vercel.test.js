'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const Module = require('module');
const path = require('path');
const { once: onceEv } = require('events');

const netPath = path.join(__dirname, '..', 'dist', 'server', 'http', 'net.js');
const cronPath = path.join(__dirname, '..', 'dist', 'server', 'core', 'cron.js');
const apiPath = path.join(__dirname, '..', 'dist', 'server', 'http', 'api.js');

const serve = async (listener) => {
  const s = http.createServer(listener);
  s.listen(0, '127.0.0.1');
  await onceEv(s, 'listening');
  const close = s.close.bind(s);
  s.close = () => { s.closeAllConnections(); return close(); };
  return { s, port: s.address().port };
};

const call = (port, { method = 'GET', url = '/', headers = {} } = {}) => new Promise((resolve, reject) => {
  const r = http.request({ host: '127.0.0.1', port, method, path: url, headers: { connection: 'close', ...headers } }, (res) => {
    const c = [];
    res.on('data', (d) => c.push(d));
    res.on('end', () => {
      const text = Buffer.concat(c).toString();
      let json = null;
      try { json = JSON.parse(text); } catch { /* ignore */ }
      resolve({ status: res.statusCode, headers: res.headers, text, json });
    });
  });
  r.on('error', reject);
  r.end();
});

test('vercel: trustedHop mempercayai proxy edge Vercel saat isVercel aktif', () => {
  const orig = Module._load;
  Module._load = function (req, parent, ...rest) {
    if (req === '../core/config') {
      return {
        config: {
          isVercel: true,
          behindCloudflare: false,
          trustProxy: 1,
          trustedProxies: [],
          adminIps: [],
          allowedHosts: ['nivo-shop.vercel.app'],
        },
      };
    }
    return orig.call(this, req, parent, ...rest);
  };
  delete require.cache[netPath];
  try {
    const n = require(netPath);
    const req = {
      socket: { remoteAddress: '10.42.0.10' },
      headers: {
        'x-forwarded-for': '203.0.113.55',
        'x-forwarded-proto': 'https',
        'x-forwarded-host': 'preview-123.vercel.app',
      },
    };
    assert.equal(n.trustedHop('10.42.0.10'), true);
    assert.equal(n.clientIp(req), '203.0.113.55');
    assert.equal(n.isSecure(req), true);
    assert.equal(n.hostAllowed('preview-123.vercel.app', req), true);
    assert.equal(n.hostAllowed('evil.test', req), false);
  } finally {
    Module._load = orig;
    delete require.cache[netPath];
  }
});

test('cron sweep: tolak tanpa CRON_SECRET atau token salah, jalankan runOnce dengan Bearer token sah', async () => {
  const orig = Module._load;
  let fakeSecret = '';
  let ranCount = 0;

  Module._load = function (req, parent, ...rest) {
    if (req === './config' || req === '../core/config') {
      return {
        config: {
          get cronSecret() { return fakeSecret; },
          isProd: true,
          isVercel: true,
          db: { uri: '', name: 'nivo_premium', configured: false },
          sessionSecret: 's'.repeat(40),
          dataKey: 'ab'.repeat(32),
          adminIps: [],
          allowedHosts: [],
          behindCloudflare: false,
          trustProxy: 1,
          trustedProxies: [],
          admin: { require2fa: false },
          log: { statics: false, json: false, color: false },
        },
      };
    }
    if (req === './worker') {
      return {
        runOnce: async () => {
          ranCount += 1;
          return { skipped: false };
        },
      };
    }
    if (req === './logger') {
      return { info: () => {}, warn: () => {}, error: () => {} };
    }
    return orig.call(this, req, parent, ...rest);
  };

  delete require.cache[cronPath];
  try {
    const { route } = require(apiPath);
    const { sweepHandler } = require(cronPath);
    const handler = route({ method: ['GET', 'POST'], session: false, body: 'none' }, sweepHandler);
    const { s, port } = await serve(handler);
    try {
      let r = await call(port, { url: '/api/cron/sweep' });
      assert.equal(r.status, 503);
      assert.equal(r.json.error.code, 'cron_unconfigured');

      fakeSecret = 'super-secret-cron-token-12345';
      r = await call(port, { url: '/api/cron/sweep' });
      assert.equal(r.status, 401);

      r = await call(port, { url: '/api/cron/sweep', headers: { authorization: 'Bearer wrong-token' } });
      assert.equal(r.status, 401);

      r = await call(port, { url: '/api/cron/sweep', headers: { authorization: `Bearer ${fakeSecret}` } });
      assert.equal(r.status, 200);
      assert.equal(r.json.ok, true);
      assert.equal(r.json.data.swept, true);
      assert.equal(r.json.data.skipped, false);
      assert.equal(ranCount, 1);

      r = await call(port, { method: 'DELETE', url: '/api/cron/sweep', headers: { authorization: `Bearer ${fakeSecret}` } });
      assert.equal(r.status, 405);
    } finally {
      s.close();
    }
  } finally {
    Module._load = orig;
    delete require.cache[cronPath];
  }
});
