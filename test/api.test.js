import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { createApp } from '../server/app.js';
import { hashPassword } from '../server/auth.js';
import { ConfigError, loadConfig } from '../server/config.js';
import { Repository } from '../server/repository.js';
import { MemoryStore } from '../server/store.js';

const CSV = `sku,brand,model,size,mrp,price,stock,active,notes
M1,Michelin,Primacy 4,205/55 R16 91V,9800,8990,7,yes,supplier A
B1,Bridgestone,Turanza T005,205/55 R16 91V,9000,8000,0,yes,
P1,Pirelli,P Zero,245/40 R18 97Y,21000,19500,2,yes,
H1,Apollo,Hidden One,165/80 R14 85T,4000,3900,5,no,
`;

let server;
let base;
let cookie;

const call = async (path, { method = 'GET', body, headers = {}, auth = true, csrf = true } = {}) => {
  const h = { ...headers };
  if (auth && cookie) h.cookie = cookie;
  if (csrf && method !== 'GET') h['x-tyreguru-admin'] = '1';
  if (body !== undefined && typeof body !== 'string') {
    h['content-type'] = 'application/json';
    body = JSON.stringify(body);
  }
  const res = await fetch(base + path, { method, headers: h, body, redirect: 'manual' });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch {}
  return { status: res.status, headers: res.headers, json, text };
};

before(async () => {
  const config = loadConfig({ ADMIN_USERS: `asha:${await hashPassword('a-strong-password')}`, SESSION_SECRET: 'x'.repeat(40) });
  const app = createApp({ repository: new Repository(new MemoryStore()), config });
  await new Promise((resolve) => (server = app.listen(0, '127.0.0.1', resolve)));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());

test('production refuses to start without admin accounts or a session secret', () => {
  assert.throws(() => loadConfig({ NODE_ENV: 'production' }), (e) => e instanceof ConfigError && /ADMIN_USERS/.test(e.message));
  assert.throws(() => loadConfig({ NODE_ENV: 'production', ADMIN_USERS: 'a:scrypt$aa$bb' }), /SESSION_SECRET/);
  assert.throws(() => loadConfig({ SESSION_SECRET: 'short' }), /at least 32/);
  assert.throws(() => loadConfig({ STORAGE: 'gcs' }), /GCS_BUCKET/);
  assert.equal(loadConfig({}).usingDevCredentials, true);
});

test('admin operations require a session', async () => {
  for (const [method, path] of [['GET', '/api/admin/tyres'], ['GET', '/api/admin/tyres/export.csv'], ['GET', '/api/admin/session'], ['POST', '/api/admin/tyres'], ['POST', '/api/admin/tyres/import'], ['DELETE', '/api/admin/tyres/M1']]) {
    const res = await call(path, { method, body: method === 'POST' ? {} : undefined });
    assert.equal(res.status, 401, `${method} ${path}`);
    assert.equal(res.json.error.code, 'unauthenticated');
  }
});

test('sign-in: generic failure, then success sets a protected cookie', async () => {
  const wrongPassword = await call('/api/admin/login', { method: 'POST', body: { username: 'asha', password: 'nope' } });
  const wrongUser = await call('/api/admin/login', { method: 'POST', body: { username: 'ghost', password: 'nope' } });
  assert.equal(wrongPassword.status, 401);
  assert.deepEqual(wrongPassword.json, wrongUser.json);

  const ok = await call('/api/admin/login', { method: 'POST', body: { username: 'Asha', password: 'a-strong-password' } });
  assert.equal(ok.status, 200);
  const setCookie = ok.headers.get('set-cookie');
  assert.match(setCookie, /HttpOnly/);
  assert.match(setCookie, /SameSite=Strict/);
  assert.match(setCookie, /Path=\/api\/admin/);
  cookie = setCookie.split(';')[0];
  assert.equal((await call('/api/admin/session')).json.username, 'asha');
});

test('state-changing requests without the admin header are refused', async () => {
  const res = await call('/api/admin/tyres', { method: 'POST', body: { brand: 'X' }, csrf: false });
  assert.equal(res.status, 403);
  assert.equal((await call('/api/admin/login', { method: 'POST', body: {}, csrf: false })).status, 403);
});

test('a tampered session cookie is refused', async () => {
  const [payload, sig] = cookie.split('=')[1].split('.');
  const forged = Buffer.from(JSON.stringify({ u: 'asha', exp: Date.now() + 1e9 })).toString('base64url');
  const res = await call('/api/admin/tyres', { auth: false, headers: { cookie: `tg_admin=${forged}.${sig}` } });
  assert.equal(res.status, 401);
  assert.ok(payload);
});

test('import: preview changes nothing, apply is all-or-nothing', async () => {
  const preview = await call('/api/admin/tyres/import?mode=merge&dryRun=true', { method: 'POST', body: CSV, headers: { 'content-type': 'text/csv' } });
  assert.equal(preview.status, 200);
  assert.deepEqual(preview.json.summary, { total: 4, added: 4, updated: 0, unchanged: 0, removed: 0, resulting: 4 });
  assert.equal((await call('/api/admin/tyres')).json.items.length, 0);

  const bad = await call('/api/admin/tyres/import', { method: 'POST', body: CSV + 'X9,Nope,Bad,205/55 R16,100,,1,yes,\n', headers: { 'content-type': 'text/csv' } });
  assert.equal(bad.status, 422);
  assert.deepEqual(bad.json.error.details.errors.map((e) => [e.row, e.field]), [[6, 'price']]);
  assert.equal((await call('/api/admin/tyres')).json.items.length, 0);

  const applied = await call('/api/admin/tyres/import', { method: 'POST', body: CSV, headers: { 'content-type': 'text/csv' } });
  assert.equal(applied.status, 200);
  assert.equal(applied.json.applied, true);
  const { items } = (await call('/api/admin/tyres')).json;
  assert.equal(items.length, 4);
  assert.equal(items[0].updatedBy, 'asha');
  assert.equal(items[0].stock, 7);

  const notAFile = await call('/api/admin/tyres/import', { method: 'POST', body: 'hello\nworld\n', headers: { 'content-type': 'text/csv' } });
  assert.equal(notAFile.status, 400);
  assert.match(notAFile.json.error.message, /Missing required column/);
});

test('replace needs confirmation of the number removed', async () => {
  const one = 'sku,brand,model,size,price\nZ1,CEAT,Milaze X3,175/65 R14,3100\n';
  const unconfirmed = await call('/api/admin/tyres/import?mode=replace', { method: 'POST', body: one, headers: { 'content-type': 'text/csv' } });
  assert.equal(unconfirmed.status, 409);
  assert.equal(unconfirmed.json.error.details.summary.removed, 4);
  assert.equal((await call('/api/admin/tyres')).json.items.length, 4);
});

test('public catalogue hides inactive tyres, quantities and notes, and supports ETags', async () => {
  const res = await call('/api/catalogue', { auth: false });
  assert.equal(res.status, 200);
  assert.deepEqual(res.json.items.map((t) => t.sku).sort(), ['B1', 'M1', 'P1']);
  assert.equal(res.json.display.currency, 'INR');
  const m1 = res.json.items.find((t) => t.sku === 'M1');
  assert.equal(m1.inStock, true);
  assert.ok(!res.text.includes('supplier A') && !('stock' in m1) && !('updatedBy' in m1));

  const etag = res.headers.get('etag');
  assert.equal((await call('/api/catalogue', { auth: false, headers: { 'if-none-match': etag } })).status, 304);
});

test('public search and suggestions', async () => {
  const res = await call('/api/tyres?brand=michelin,bridgestone&rim=16&sort=price-desc', { auth: false });
  assert.deepEqual(res.json.items.map((t) => t.sku), ['M1', 'B1']);
  assert.equal(res.json.total, 2);
  assert.ok(res.json.facets.brand.some((v) => v.value === 'Michelin' && v.selected));
  assert.ok(!('model' in res.json.facets));
  assert.equal((await call('/api/tyres?q=hidden', { auth: false })).json.total, 0);
  assert.deepEqual((await call('/api/tyres?q=245/40 R18&inStock=true', { auth: false })).json.items.map((t) => t.sku), ['P1']);
  assert.equal((await call('/api/tyres?pageSize=1&page=2', { auth: false })).json.items.length, 1);

  const s = await call('/api/suggest?q=bri', { auth: false });
  assert.deepEqual(s.json.suggestions[0], { kind: 'brand', kindLabel: 'Brand', value: 'Bridgestone', label: 'Bridgestone', filters: { brand: ['Bridgestone'] }, count: 1 });

  for (const bad of ['priceMin=abc', 'sort=random', 'inStock=maybe']) {
    const r = await call(`/api/tyres?${bad}`, { auth: false });
    assert.equal(r.status, 400, bad);
    assert.match(r.json.error.message, new RegExp(bad.split('=')[0]));
  }
});

test('single-tyre create, edit and delete', async () => {
  const created = await call('/api/admin/tyres', { method: 'POST', body: { brand: 'michelin', model: 'Pilot Sport 5', size: '225/45 R17 94Y', price: 15000 } });
  assert.equal(created.status, 201);
  assert.equal(created.json.sku, 'MICHELIN-PILOTSPORT5-22545R17-94Y');
  assert.equal(created.json.brand, 'Michelin', 'brand case follows the existing inventory');

  const dup = await call('/api/admin/tyres', { method: 'POST', body: { sku: 'm1', brand: 'Michelin', model: 'X', width: 205, rim: 16, price: 1 } });
  assert.equal(dup.status, 409);

  const invalid = await call('/api/admin/tyres/M1', { method: 'PUT', body: { brand: 'Michelin', model: 'Primacy 4', width: 205, aspect: 55, rim: 16, mrp: 5000, price: 5500 } });
  assert.equal(invalid.status, 422);
  assert.equal(invalid.json.error.details[0].field, 'mrp');

  const edited = await call('/api/admin/tyres/M1', { method: 'PUT', body: { sku: 'IGNORED', brand: 'Michelin', model: 'Primacy 4', width: 205, aspect: 55, rim: 16, mrp: 9800, price: 8500, stock: 3 } });
  assert.equal(edited.status, 200);
  assert.equal(edited.json.sku, 'M1', 'the SKU cannot be changed');
  const catalogue = await call('/api/catalogue', { auth: false });
  assert.equal(catalogue.json.items.find((t) => t.sku === 'M1').price, 8500);

  assert.equal((await call('/api/admin/tyres/NOPE', { method: 'PUT', body: {} })).status, 404);
  assert.equal((await call('/api/admin/tyres/B1', { method: 'DELETE' })).status, 204);
  assert.equal((await call('/api/admin/tyres/B1', { method: 'DELETE' })).status, 404);
  assert.ok(!(await call('/api/catalogue', { auth: false })).json.items.some((t) => t.sku === 'B1'));
});

test('export downloads a CSV that re-imports unchanged', async () => {
  const csv = await call('/api/admin/tyres/export.csv');
  assert.match(csv.headers.get('content-disposition'), /attachment; filename="?tyres-/);
  const { json } = await call('/api/admin/tyres/import?mode=replace&dryRun=true', { method: 'POST', body: csv.text, headers: { 'content-type': 'text/csv' } });
  assert.deepEqual([json.summary.added, json.summary.updated, json.summary.removed, json.errors.length], [0, 0, 0, 0]);
  assert.equal((await call('/api/admin/tyres/template.csv')).status, 200);
});

test('security headers, static pages and health', async () => {
  const page = await call('/', { auth: false });
  assert.equal(page.status, 200);
  assert.match(page.headers.get('content-security-policy'), /default-src 'self'.*frame-ancestors 'none'/);
  assert.equal(page.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(page.headers.get('x-frame-options'), 'DENY');
  assert.equal((await call('/admin/', { auth: false })).status, 200);
  assert.equal((await call('/shared/search.js', { auth: false })).status, 200);
  assert.equal((await call('/api/health', { auth: false })).json.status, 'ok');
  assert.equal((await call('/api/nope', { auth: false })).status, 404);
  assert.equal((await call('/../server/config.js', { auth: false })).status, 404);
});

test('sign-in is throttled after five failures, and sign-out ends the session', async () => {
  for (let i = 0; i < 5; i++) await call('/api/admin/login', { method: 'POST', body: { username: 'asha', password: 'nope' } });
  const blocked = await call('/api/admin/login', { method: 'POST', body: { username: 'asha', password: 'a-strong-password' } });
  assert.equal(blocked.status, 429);
  assert.ok(Number(blocked.headers.get('retry-after')) > 0);

  const out = await call('/api/admin/logout', { method: 'POST' });
  assert.match(out.headers.get('set-cookie'), /tg_admin=;/);
});
