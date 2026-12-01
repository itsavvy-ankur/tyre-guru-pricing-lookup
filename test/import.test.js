import assert from 'node:assert/strict';
import { test } from 'node:test';
import writeXlsxFile from 'write-excel-file/node';
import { ImportError, mapRows, planImport, readRows, templateCsv, toCsv } from '../server/import.js';

const plan = async (current, csv, opts) => planImport(current, mapRows(await readRows(Buffer.from(csv))), opts);
const CSV = `Brand,Model,Size,MRP,Selling Price,Qty
Michelin,Primacy 4,205/55 R16 91V,"9,800",8990,4
Apollo,Alnac 4G,165/80 R14 85T,4200,3900,0
`;

test('CSV with flexible headings and a size column', async () => {
  const { summary, errors, items } = await plan([], '﻿' + CSV);
  assert.deepEqual(errors, []);
  assert.deepEqual(summary, { total: 2, added: 2, updated: 0, unchanged: 0, removed: 0, resulting: 2 });
  assert.deepEqual(
    [items[0].sku, items[0].width, items[0].loadIndex, items[0].speedRating, items[0].mrp, items[0].price, items[0].stock],
    ['MICHELIN-PRIMACY4-20555R16-91V', 205, '91', 'V', 9800, 8990, 4],
  );
});

test('XLSX file', async () => {
  const sheet = [
    ['Brand', 'Pattern', 'Tyre Size', 'MRP', 'Price'].map((value) => ({ value })),
    [{ value: 'Pirelli' }, { value: 'P Zero' }, { value: '245/40 R18 97Y' }, { value: 21000, type: Number }, { value: 19500, type: Number }],
  ];
  const buffer = await (await writeXlsxFile(sheet)).toBuffer();
  const { errors, items } = planImport([], mapRows(await readRows(buffer)));
  assert.deepEqual(errors, []);
  assert.deepEqual([items[0].brand, items[0].model, items[0].rim, items[0].price], ['Pirelli', 'P Zero', 18, 19500]);
});

test('unreadable files and missing columns are refused', async () => {
  await assert.rejects(readRows(Buffer.alloc(0)), ImportError);
  await assert.rejects(readRows(Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0, 0])), /\.xls files are not supported/);
  await assert.rejects(readRows(Buffer.from([1, 0, 2, 0])), /not a CSV or Excel/);
  assert.throws(() => mapRows([['Brand', 'Width'], ['Michelin', 205]]), /Missing required column\(s\): model, price, size \(or width and rim\)/);
  assert.throws(() => mapRows([['Brand', 'Model', 'Size', 'Price']]), /no tyres/);
});

test('re-uploading a sheet without SKUs changes nothing', async () => {
  const first = await plan([], CSV);
  const second = await plan(first.items, CSV);
  assert.deepEqual(second.summary, { total: 2, added: 0, updated: 0, unchanged: 2, removed: 0, resulting: 2 });
  assert.equal(second.items[0], first.items[0], 'unchanged tyres keep their audit fields');
});

test('merge adds and updates, leaving other tyres alone', async () => {
  const { items: current } = await plan([], CSV);
  const { summary, items } = await plan(current, `brand,model,size,price\nmichelin,Primacy 4,205/55 R16 91V,8500\nCEAT,Milaze X3,175/65 R14,3100\n`, { user: 'asha' });
  assert.deepEqual(summary, { total: 2, added: 1, updated: 1, unchanged: 0, removed: 0, resulting: 3 });
  const michelin = items.find((t) => t.sku.startsWith('MICHELIN'));
  assert.deepEqual([michelin.brand, michelin.price, michelin.updatedBy], ['Michelin', 8500, 'asha']);
  assert.ok(items.some((t) => t.brand === 'Apollo'));
});

test('merge leaves fields alone when the file has no column for them', async () => {
  const { items: current } = await plan([], 'sku,brand,model,size,mrp,price,stock,type,vehicle,notes\nS1,Michelin,Primacy 4,205/55 R16 91V,9800,8990,4,Touring,Sedan,shelf B\n');
  const priceOnly = await plan(current, 'sku,brand,model,size,price\nS1,Michelin,Primacy 4,205/55 R16 91V,8500\n');
  const [t] = priceOnly.items;
  assert.deepEqual([t.price, t.mrp, t.stock, t.type, t.vehicleType, t.notes], [8500, 9800, 4, 'Touring', 'Sedan', 'shelf B']);
  assert.equal(priceOnly.summary.updated, 1);
  // An empty cell in a column that is present does clear the value.
  const cleared = await plan(current, 'sku,brand,model,size,price,notes\nS1,Michelin,Primacy 4,205/55 R16 91V,8990,\n');
  assert.equal(cleared.items[0].notes, null);
  // A price raised above the old MRP lifts the MRP with it rather than failing.
  assert.equal((await plan(current, 'sku,brand,model,size,price\nS1,Michelin,Primacy 4,205/55 R16 91V,9900\n')).items[0].mrp, 9900);
  // Replace takes the file as the whole truth.
  assert.equal((await plan(current, 'sku,brand,model,size,price\nS1,Michelin,Primacy 4,205/55 R16 91V,8500\n', { mode: 'replace' })).items[0].type, null);
});

test('replace makes the inventory match the file', async () => {
  const { items: current } = await plan([], CSV);
  const { summary, items } = await plan(current, `brand,model,size,price\nCEAT,Milaze X3,175/65 R14,3100\n`, { mode: 'replace' });
  assert.deepEqual(summary, { total: 1, added: 1, updated: 0, unchanged: 0, removed: 2, resulting: 1 });
  assert.deepEqual(items.map((t) => t.brand), ['CEAT']);
});

test('row errors and duplicate SKUs are reported with row numbers', async () => {
  const { errors } = await plan([], `sku,brand,model,size,price\nA1,Michelin,X,205/55 R16,\nA2,Apollo,Y,165/80 R14,100\n\na2,Apollo,Z,165/80 R14,100\n`);
  assert.deepEqual(errors.map((e) => [e.row, e.field]), [[2, 'price'], [5, 'sku']]);
  assert.match(errors[1].message, /also on row 3/);
});

test('export round-trips through import unchanged', async () => {
  const { items } = await plan([], `sku,brand,model,size,price,notes,run flat,active\nQ-1,"Acme, Inc","The ""Best""",205/55 R16 91V,5000,"line1, with comma",yes,no\n`);
  const again = await plan(items, toCsv(items), { mode: 'replace' });
  assert.deepEqual(again.errors, []);
  assert.deepEqual(again.summary, { total: 1, added: 0, updated: 0, unchanged: 1, removed: 0, resulting: 1 });
});

test('the template is itself a valid import', async () => {
  const { errors, summary } = await plan([], templateCsv());
  assert.deepEqual(errors, []);
  assert.equal(summary.added, 1);
});
