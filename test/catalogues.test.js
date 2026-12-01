// Alloy wheels and services: validation, import, search and the HTTP API.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { createApp } from '../server/app.js';
import { hashPassword } from '../server/auth.js';
import { loadConfig } from '../server/config.js';
import { mapRows, planImport, readRows, templateCsv, toCsv } from '../server/import.js';
import { normalizeAlloy, normalizeService, parsePcd, parseWheelSize, toPublicAlloy, toPublicService } from '../server/inventory.js';
import { KINDS } from '../server/kinds.js';
import { Repository } from '../server/repository.js';
import { MemoryStore } from '../server/store.js';
import { emptyQuery, search, suggest } from '../web/shared/search.js';

const fields = (r) => r.errors.map((e) => e.field);
const plan = async (kind, current, csv, opts = {}) => planImport(current, mapRows(await readRows(Buffer.from(csv)), kind), { kind, ...opts });

// ---- Alloy wheels ---------------------------------------------------------------

test('alloy: sizes and bolt patterns are parsed however they are written', () => {
  assert.deepEqual(parseWheelSize('17x7.5'), { diameter: 17, width: 7.5 });
  assert.deepEqual(parseWheelSize('7.5J x 17'), { diameter: 17, width: 7.5 });
  assert.equal(parseWheelSize('large'), null);
  for (const written of ['5x114.3', '5X114.3', '5 x 114.3', '5-114.3', '5*114.3']) assert.equal(parsePcd(written), '5x114.3', written);
  assert.equal(parsePcd('4x100/108'), '4x100/108');
  assert.equal(parsePcd('five'), null);
});

test('alloy: normalisation, defaults and generated SKU', () => {
  const { record, errors } = normalizeAlloy({ brand: 'Neo Wheels', model: 'Storm', size: '17 x 7.5J', pcd: '5X114.3', offset: 'ET40', finish: 'Gloss Black', price: '₹11,500' });
  assert.deepEqual(errors, []);
  assert.deepEqual(record, {
    sku: 'NEOWHEELS-STORM-17X75-5X1143-GLOSSBLACK', brand: 'Neo Wheels', model: 'Storm', diameter: 17, width: 7.5, pcd: '5x114.3',
    offset: 40, centreBore: null, finish: 'Gloss Black', price: 11500, mrp: 11500, stock: 0, active: true, notes: null,
  });
  assert.deepEqual(normalizeAlloy({ brand: 'A', model: 'B', diameter: '16"', price: 1 }).errors, [], 'width and bolt pattern are optional');
});

test('alloy: validation names each offending field', () => {
  assert.deepEqual(fields(normalizeAlloy({})), ['brand', 'model', 'diameter', 'price']);
  assert.deepEqual(fields(normalizeAlloy({ brand: 'A', model: 'B', size: 'huge', price: 1 })), ['size']);
  assert.deepEqual(fields(normalizeAlloy({ brand: 'A', model: 'B', diameter: 40, width: 30, pcd: 'x', offset: 500, centreBore: 5, mrp: 1, price: 2 })), ['diameter', 'width', 'pcd', 'offset', 'centreBore', 'mrp']);
});

test('alloy: public view withholds stock quantity and notes', () => {
  const pub = toPublicAlloy({ ...normalizeAlloy({ brand: 'A', model: 'B', diameter: 17, price: 5, stock: 8, notes: 'cost 3' }).record, updatedBy: 'x' });
  assert.equal(pub.inStock, true);
  for (const hidden of ['stock', 'notes', 'updatedBy', 'active']) assert.ok(!(hidden in pub), hidden);
});

test('alloy: import with a size column, merge keeps untouched columns, export round-trips', async () => {
  const first = await plan(KINDS.alloy, [], 'Brand,Design,Size,Bolt Pattern,ET,Colour,MRP,Price,Qty\nNeo Wheels,Storm,17x7.5,5x114.3,40,Gloss Black,12500,11500,8\nPlati,Aero,15x6.5,4x100,38,Silver,5000,4500,4\n');
  assert.deepEqual(first.errors, []);
  assert.deepEqual([first.items[0].diameter, first.items[0].width, first.items[0].pcd, first.items[0].finish, first.items[0].stock], [17, 7.5, '5x114.3', 'Gloss Black', 8]);

  const priceOnly = await plan(KINDS.alloy, first.items, 'sku,brand,design,diameter,price\nNEOWHEELS-STORM-17X75-5X1143-GLOSSBLACK,neo wheels,Storm,17,11000\n');
  const storm = priceOnly.items.find((a) => a.model === 'Storm');
  assert.deepEqual([storm.price, storm.width, storm.pcd, storm.stock, storm.brand], [11000, 7.5, '5x114.3', 8, 'Neo Wheels']);
  assert.equal(priceOnly.items.length, 2);

  const again = await plan(KINDS.alloy, first.items, toCsv(first.items, KINDS.alloy), { mode: 'replace' });
  assert.deepEqual([again.errors.length, again.summary.unchanged], [0, 2]);
  assert.throws(() => mapRows([['Brand', 'Price']], KINDS.alloy), /model \(or design\), size \(or diameter\)/);
  assert.equal((await plan(KINDS.alloy, [], templateCsv(KINDS.alloy))).summary.added, 1);
});

const ALLOYS = [
  { sku: 'A', brand: 'Neo Wheels', model: 'Storm', diameter: 17, width: 7.5, pcd: '5x114.3', finish: 'Gloss Black', mrp: 12000, price: 11000, inStock: true },
  { sku: 'B', brand: 'Neo Wheels', model: 'Storm', diameter: 15, width: 6.5, pcd: '4x100', finish: 'Silver', mrp: 5000, price: 5000, inStock: false },
  { sku: 'C', brand: 'BBS', model: 'Classic Mesh', diameter: 17, width: 7.5, pcd: '5x112', finish: 'Silver', mrp: 30000, price: 28000, inStock: true },
];

test('alloy: faceted search and suggestions', () => {
  const q = (over) => ({ ...emptyQuery('alloy'), ...over });
  const r = search(ALLOYS, q({ filters: { diameter: [17] } }), 'alloy');
  assert.deepEqual(r.items.map((a) => a.sku), ['A', 'C']);
  assert.deepEqual(r.facets.pcd.map((v) => [v.value, v.count]), [['5x112', 1], ['5x114.3', 1]]);
  assert.deepEqual(r.facets.diameter.map((v) => [v.value, v.count, v.selected]), [[15, 1, false], [17, 2, true]]);
  assert.deepEqual(search(ALLOYS, q({ q: '5x114.3' }), 'alloy').items.map((a) => a.sku), ['A']);
  assert.deepEqual(search(ALLOYS, q({ q: 'silver 17' }), 'alloy').items.map((a) => a.sku), ['C']);
  assert.deepEqual(search(ALLOYS, q({ inStock: true, sort: 'price-desc' }), 'alloy').items.map((a) => a.sku), ['C', 'A']);

  const kinds = (text) => suggest(ALLOYS, text, q(), 10, 'alloy').map((s) => [s.kind, s.label, s.count]);
  assert.deepEqual(kinds('neo'), [['brand', 'Neo Wheels', 2]]);
  assert.deepEqual(kinds('sto'), [['model', 'Neo Wheels Storm', 2]]);
  assert.deepEqual(kinds('17'), [['diameter', '17 inch', 2]]);
  assert.deepEqual(kinds('5x1'), [['pcd', '5x112', 1], ['pcd', '5x114.3', 1]]);
  assert.deepEqual(suggest(ALLOYS, '17', q(), 10, 'alloy')[0].filters, { diameter: [17] });
});

// ---- Services ---------------------------------------------------------------------

test('service: normalisation, free services and "from" prices', () => {
  const { record, errors } = normalizeService({ category: 'Wheel alignment', name: '3D wheel alignment', description: 'With printout', price: '800', priceFrom: 'yes', unit: 'per vehicle', duration: '30 mins' });
  assert.deepEqual(errors, []);
  assert.deepEqual(record, {
    sku: 'WHEELALIGNMENT-3DWHEELALIGNMENT', category: 'Wheel alignment', name: '3D wheel alignment', description: 'With printout',
    price: 800, priceFrom: true, unit: 'per vehicle', duration: 30, active: true, notes: null,
  });
  assert.deepEqual(normalizeService({ category: 'Checks', name: 'Tyre health check', price: 0 }).errors, [], 'a free service is valid');
  assert.deepEqual(fields(normalizeService({})), ['category', 'name', 'price']);
  assert.deepEqual(fields(normalizeService({ category: 'C', name: 'N', price: -5, duration: 'long' })), ['price', 'duration']);
  assert.ok(!('notes' in toPublicService({ ...record, notes: 'internal' })));
});

test('service: import with everyday headings and search by type', async () => {
  const { errors, items } = await plan(KINDS.service, [], 'Service Type,Service,Details,Charges,Per,Minutes\nPuncture repair,Tubeless puncture repair,Plug repair,150,per puncture,15\nwheel balancing,Wheel balancing,,100,per wheel,10\nWheel balancing,Alloy wheel balancing,,150,per wheel,12\n');
  assert.deepEqual(errors, []);
  assert.deepEqual(items.map((s) => s.category), ['Puncture repair', 'wheel balancing', 'wheel balancing'], 'letter case follows the first spelling');
  const r = search(items, { ...emptyQuery('service'), filters: { category: ['Wheel balancing'] } }, 'service');
  assert.deepEqual(r.items.map((s) => s.name), ['Wheel balancing', 'Alloy wheel balancing']);
  assert.deepEqual(search(items, { ...emptyQuery('service'), q: 'punct' }, 'service').items.map((s) => s.price), [150]);
  assert.throws(() => mapRows([['Name', 'Price']], KINDS.service), /Missing required column\(s\): category/);
});

test('a sheet uploaded to the wrong catalogue changes nothing', async () => {
  const tyres = 'sku,brand,model,width,aspect,rim,price\nT1,Michelin,Primacy 4,205,55,16,9000\n';
  const asAlloys = await plan(KINDS.alloy, [], tyres);
  assert.deepEqual(asAlloys.errors.map((e) => e.field), ['width'], 'a tyre width is not a wheel width');
  assert.throws(() => mapRows([['sku', 'brand', 'model', 'width', 'aspect', 'rim', 'price'], ['T1', 'Michelin', 'Primacy 4', 205, 55, 16, 9000]], KINDS.service), /Missing required column/);
  const services = 'category,name,price\nNitrogen,Nitrogen fill,30\n';
  assert.throws(() => mapRows([['category', 'name', 'price'], ['Nitrogen', 'Nitrogen fill', 30]], KINDS.alloy), /Missing required column/);
  await assert.rejects(plan(KINDS.tyre, [], services), /Missing required column/);
});

// ---- HTTP API ---------------------------------------------------------------------

let server;
let base;
let cookie;
const call = async (path, { method = 'GET', body, type } = {}) => {
  const headers = { 'x-tyreguru-admin': '1' };
  if (cookie) headers.cookie = cookie;
  if (body !== undefined) headers['content-type'] = type ?? 'application/json';
  const res = await fetch(base + path, { method, headers, body: body === undefined || type ? body : JSON.stringify(body) });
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
  const login = await call('/api/admin/login', { method: 'POST', body: { username: 'asha', password: 'a-strong-password' } });
  cookie = login.headers.get('set-cookie').split(';')[0];
});
after(() => server.close());

test('api: each catalogue is managed separately and all appear in the public catalogue', async () => {
  const tyre = await call('/api/admin/tyres', { method: 'POST', body: { brand: 'Michelin', model: 'Primacy 4', size: '205/55 R16 91V', price: 9000, stock: 2 } });
  const alloy = await call('/api/admin/alloys', { method: 'POST', body: { brand: 'Neo Wheels', model: 'Storm', size: '17x7.5', pcd: '5x114.3', price: 11000, stock: 4, notes: 'cost 8000' } });
  const hidden = await call('/api/admin/alloys', { method: 'POST', body: { brand: 'BBS', model: 'Sprint', diameter: 18, price: 30000, active: false } });
  const service = await call('/api/admin/services', { method: 'POST', body: { category: 'Nitrogen', name: 'Nitrogen top-up', price: 0, unit: 'per vehicle', notes: 'loss leader' } });
  assert.deepEqual([tyre.status, alloy.status, hidden.status, service.status], [201, 201, 201, 201]);
  assert.equal(alloy.json.updatedBy, 'asha');

  assert.equal((await call('/api/admin/alloys')).json.items.length, 2);
  assert.equal((await call('/api/admin/services')).json.items.length, 1);
  assert.equal((await call('/api/admin/tyres')).json.items.length, 1, 'adding alloys and services leaves tyres alone');

  const catalogue = await call('/api/catalogue');
  assert.deepEqual([catalogue.json.items.length, catalogue.json.alloys.length, catalogue.json.services.length], [1, 1, 1]);
  assert.equal(catalogue.json.alloys[0].inStock, true);
  assert.ok(!/cost 8000|loss leader|"stock"|Sprint/.test(catalogue.text), 'no notes, quantities or hidden records');
  assert.deepEqual((await call('/api/health')).json, { status: 'ok', tyres: 1, alloys: 2, services: 1, version: catalogue.json.version });
});

test('api: public search and suggestions per catalogue', async () => {
  const alloys = await call('/api/alloys?diameter=17&pcd=5x114.3');
  assert.deepEqual([alloys.json.total, alloys.json.items[0].model], [1, 'Storm']);
  assert.deepEqual(Object.keys(alloys.json.facets), ['diameter', 'pcd', 'brand', 'finish', 'width']);
  assert.ok(!('runFlatCount' in alloys.json));
  const services = await call('/api/services?category=nitrogen');
  assert.deepEqual([services.json.total, services.json.items[0].price], [1, 0]);
  assert.equal((await call('/api/suggest?kind=alloy&q=neo')).json.suggestions[0].label, 'Neo Wheels');
  assert.equal((await call('/api/suggest?kind=wheels&q=neo')).status, 400);
  assert.equal((await call('/api/alloys?sort=category')).status, 400, 'sort orders are checked per catalogue');
});

test('api: validation, edit, import, export and delete for alloys and services', async () => {
  const bad = await call('/api/admin/alloys', { method: 'POST', body: { brand: 'X', model: 'Y', diameter: 99, price: 5 } });
  assert.deepEqual([bad.status, bad.json.error.details[0].field], [422, 'diameter']);
  assert.equal((await call('/api/admin/services', { method: 'POST', body: { category: 'nitrogen', name: 'Nitrogen top-up', price: 10 } })).status, 409, 'same generated SKU');

  const sku = 'NITROGEN-NITROGENTOPUP';
  const edited = await call(`/api/admin/services/${sku}`, { method: 'PUT', body: { category: 'Nitrogen', name: 'Nitrogen top-up', price: 20, unit: 'per tyre' } });
  assert.deepEqual([edited.status, edited.json.price, edited.json.sku], [200, 20, sku]);

  const csv = 'category,name,price,per\nNitrogen,Nitrogen fill,30,per tyre\nAlignment,3D wheel alignment,600,per vehicle\n';
  const preview = await call('/api/admin/services/import?mode=replace&dryRun=true', { method: 'POST', body: csv, type: 'text/csv' });
  assert.deepEqual([preview.json.summary.added, preview.json.summary.removed], [2, 1]);
  assert.equal((await call('/api/admin/services/import?mode=replace', { method: 'POST', body: csv, type: 'text/csv' })).status, 409, 'replace needs confirmation');
  const applied = await call('/api/admin/services/import?mode=replace&confirmRemove=1', { method: 'POST', body: csv, type: 'text/csv' });
  assert.equal(applied.json.applied, true);
  assert.equal((await call('/api/admin/alloys')).json.items.length, 2, 'replacing services leaves alloys alone');

  const exported = await call('/api/admin/alloys/export.csv');
  assert.match(exported.headers.get('content-disposition'), /alloys-/);
  assert.match(exported.text, /^sku,brand,model,diameter,width,pcd,offset,centre_bore,finish,mrp,price,stock,active,notes\r\n/);
  assert.equal((await call('/api/admin/services/template.csv')).status, 200);

  assert.equal((await call('/api/admin/alloys/BBS-SPRINT-18X', { method: 'DELETE' })).status, 204);
  assert.equal((await call('/api/admin/alloys')).json.items.length, 1);
  assert.equal((await call('/api/admin/wheels')).status, 404);
});
