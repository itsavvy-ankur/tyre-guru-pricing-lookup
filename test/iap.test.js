// Identity-Aware Proxy mode: assertion verification, and what each kind of visitor may do.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { after, before, test } from 'node:test';
import { createApp } from '../server/app.js';
import { ConfigError, loadConfig } from '../server/config.js';
import { createIapVerifier } from '../server/iap.js';
import { Repository } from '../server/repository.js';
import { MemoryStore } from '../server/store.js';

const AUDIENCE = '/projects/123456/locations/asia-south1/services/tyre-pricing-lookup';
const { publicKey, privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
const other = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
const jwks = { keys: [{ ...publicKey.export({ format: 'jwk' }), kid: 'key-1', alg: 'ES256' }] };
const b64 = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');

function assertion(claims = {}, { key = privateKey, kid = 'key-1', alg = 'ES256' } = {}) {
  const now = Math.floor(Date.now() / 1000);
  const body = `${b64({ alg, kid, typ: 'JWT' })}.${b64({ iss: 'https://cloud.google.com/iap', aud: AUDIENCE, iat: now - 5, exp: now + 600, email: 'Owner@Gmail.com', ...claims })}`;
  const signature = crypto.sign('sha256', Buffer.from(body), { key, dsaEncoding: 'ieee-p1363' }).toString('base64url');
  return `${body}.${signature}`;
}

const verifier = () => createIapVerifier({ audience: AUDIENCE, fetchKeys: async () => jwks });

test('a genuine assertion yields the visitor email', async () => {
  assert.deepEqual(await verifier()(assertion()), { email: 'owner@gmail.com' });
});

test('forged, misdirected and stale assertions are refused', async () => {
  const verify = verifier();
  const now = Math.floor(Date.now() / 1000);
  const [h, p, s] = assertion().split('.');
  const cases = {
    missing: undefined,
    garbage: 'not.a.jwt',
    'signed by another key': assertion({}, { key: other.privateKey }),
    'unknown key id': assertion({}, { kid: 'key-9' }),
    'payload swapped': `${h}.${b64({ iss: 'https://cloud.google.com/iap', aud: AUDIENCE, iat: now, exp: now + 600, email: 'attacker@gmail.com' })}.${s}`,
    'unsigned (alg none)': `${b64({ alg: 'none', kid: 'key-1' })}.${p}.`,
    'for another service': assertion({ aud: '/projects/123456/locations/asia-south1/services/other' }),
    'from another issuer': assertion({ iss: 'https://accounts.google.com' }),
    expired: assertion({ iat: now - 7200, exp: now - 3600 }),
    'issued in the future': assertion({ iat: now + 3600, exp: now + 7200 }),
    'no email': assertion({ email: undefined }),
  };
  for (const [name, token] of Object.entries(cases)) assert.equal(await verify(token), null, name);
});

test('keys are fetched once and reused', async () => {
  let fetches = 0;
  const verify = createIapVerifier({ audience: AUDIENCE, fetchKeys: async () => (fetches++, jwks) });
  await verify(assertion());
  await verify(assertion());
  await verify(assertion({}, { kid: 'key-9' }));
  assert.equal(fetches, 1, 'an unknown key id does not trigger a refetch within a minute');
});

test('IAP mode configuration', () => {
  const env = { NODE_ENV: 'production', AUTH_MODE: 'iap', IAP_AUDIENCE: AUDIENCE, ADMIN_EMAILS: 'Owner@gmail.com, asha@gmail.com' };
  const config = loadConfig(env);
  assert.equal(config.authMode, 'iap');
  assert.deepEqual([...config.adminEmails], ['owner@gmail.com', 'asha@gmail.com']);
  assert.ok(!('adminUsers' in config), 'no password accounts or session secret are needed');
  assert.throws(() => loadConfig({ ...env, IAP_AUDIENCE: 'my-service' }), (e) => e instanceof ConfigError && /IAP_AUDIENCE/.test(e.message));
  assert.throws(() => loadConfig({ ...env, ADMIN_EMAILS: '' }), /ADMIN_EMAILS is required/);
  assert.throws(() => loadConfig({ ...env, ADMIN_EMAILS: 'owner' }), /not an email address/);
  assert.throws(() => loadConfig({ AUTH_MODE: 'oauth' }), /AUTH_MODE/);
  assert.equal(loadConfig({}).authMode, 'password');
});

let server;
let base;
const call = async (path, { as, method = 'GET', body } = {}) => {
  const headers = { 'x-tyreguru-admin': '1' };
  if (as) headers['x-goog-iap-jwt-assertion'] = assertion({ email: as });
  if (body) headers['content-type'] = 'application/json';
  const res = await fetch(base + path, { method, headers, body: body && JSON.stringify(body) });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch {}
  return { status: res.status, json };
};

before(async () => {
  const config = loadConfig({ NODE_ENV: 'production', AUTH_MODE: 'iap', IAP_AUDIENCE: AUDIENCE, ADMIN_EMAILS: 'owner@gmail.com' });
  const app = createApp({ repository: new Repository(new MemoryStore()), config, verifyIap: verifier() });
  await new Promise((resolve) => (server = app.listen(0, '127.0.0.1', resolve)));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());

test('without a valid assertion nothing is served, not even the customer pages', async () => {
  for (const path of ['/', '/api/catalogue', '/api/health', '/api/tyres', '/admin/', '/api/admin/tyres', '/styles.css']) {
    assert.equal((await call(path)).status, 401, path);
  }
  // The plain identity header IAP also sets is not trusted: only the signed assertion counts.
  const spoofed = await fetch(`${base}/api/admin/tyres`, { headers: { 'x-goog-authenticated-user-email': 'accounts.google.com:owner@gmail.com' } });
  assert.equal(spoofed.status, 401);
});

test('a signed-in visitor can use the finder but not manage the inventory', async () => {
  assert.equal((await call('/', { as: 'kiosk@gmail.com' })).status, 200);
  assert.equal((await call('/api/catalogue', { as: 'kiosk@gmail.com' })).status, 200);
  const denied = await call('/api/admin/tyres', { as: 'kiosk@gmail.com' });
  assert.equal(denied.status, 403);
  assert.equal(denied.json.error.code, 'not_admin');
  assert.match(denied.json.error.message, /kiosk@gmail\.com is not an inventory admin/);
  assert.equal((await call('/api/admin/services', { as: 'kiosk@gmail.com', method: 'POST', body: { category: 'X', name: 'Y', price: 1 } })).status, 403);
});

test('a listed admin manages the inventory under their Google identity', async () => {
  const session = await call('/api/admin/session', { as: 'Owner@gmail.com' });
  assert.deepEqual([session.status, session.json.username, session.json.authMode], [200, 'owner@gmail.com', 'iap']);
  const created = await call('/api/admin/services', { as: 'owner@gmail.com', method: 'POST', body: { category: 'Nitrogen', name: 'Nitrogen fill', price: 30 } });
  assert.deepEqual([created.status, created.json.updatedBy], [201, 'owner@gmail.com']);
  assert.equal((await call('/api/catalogue', { as: 'kiosk@gmail.com' })).json.services.length, 1);
});

test('password sign-in does not exist in IAP mode', async () => {
  const res = await call('/api/admin/login', { as: 'owner@gmail.com', method: 'POST', body: { username: 'admin', password: 'tyrex-admin' } });
  assert.equal(res.status, 404);
});

test('signing keys can be fetched before the first visitor arrives', async () => {
  let fetches = 0;
  const verify = createIapVerifier({ audience: AUDIENCE, fetchKeys: async () => (fetches++, jwks) });
  await verify.prefetch();
  await verify.prefetch();
  assert.equal(fetches, 1, 'prefetch fetches once');
  assert.deepEqual(await verify(assertion()), { email: 'owner@gmail.com' });
  assert.equal(fetches, 1, 'the first visitor reuses the prefetched keys');
});
