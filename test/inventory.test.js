import assert from 'node:assert/strict';
import { test } from 'node:test';
import { generateSku, harmonise, normalizeTyre, parseSize, toPublic } from '../server/inventory.js';

const base = { brand: 'Michelin', model: 'Primacy 4', width: 205, aspect: 55, rim: 16, price: 7200 };
const fields = (r) => r.errors.map((e) => e.field);

test('minimal record gets defaults and a generated SKU', () => {
  const { record: tyre, errors } = normalizeTyre(base);
  assert.deepEqual(errors, []);
  assert.equal(tyre.sku, 'MICHELIN-PRIMACY4-20555R16');
  assert.equal(tyre.mrp, 7200);
  assert.equal(tyre.stock, 0);
  assert.equal(tyre.active, true);
  assert.equal(tyre.runFlat, false);
});

test('spreadsheet-style values are coerced', () => {
  const { record: tyre, errors } = normalizeTyre({ sku: ' ab-1 ', brand: ' Michelin ', model: 'Pilot  Sport 4', size: '245/40 ZR18 97Y', price: '₹ 14,500.00', mrp: 'Rs. 16,000', stock: '4', runFlat: 'Yes', active: 'inactive' });
  assert.deepEqual(errors, []);
  assert.deepEqual(
    { sku: tyre.sku, model: tyre.model, width: tyre.width, aspect: tyre.aspect, rim: tyre.rim, loadIndex: tyre.loadIndex, speedRating: tyre.speedRating, price: tyre.price, mrp: tyre.mrp, stock: tyre.stock, runFlat: tyre.runFlat, active: tyre.active },
    { sku: 'AB-1', model: 'Pilot Sport 4', width: 245, aspect: 40, rim: 18, loadIndex: '97', speedRating: 'Y', price: 14500, mrp: 16000, stock: 4, runFlat: true, active: false },
  );
});

test('sizes', () => {
  assert.deepEqual(parseSize('205/55 R16 91V'), { width: 205, aspect: 55, rim: 16, loadIndex: '91', speedRating: 'V' });
  assert.deepEqual(parseSize('195 R15C 106/104R'), { width: 195, aspect: null, rim: 15, loadIndex: '106/104', speedRating: 'R' });
  assert.deepEqual(parseSize('205/55R16'), { width: 205, aspect: 55, rim: 16, loadIndex: null, speedRating: null });
  assert.equal(parseSize('big'), null);
  assert.deepEqual(fields(normalizeTyre({ brand: 'X', model: 'Y', size: 'big', price: 1 })).slice(0, 1), ['size']);
});

test('validation names each offending field', () => {
  assert.deepEqual(fields(normalizeTyre({})), ['brand', 'model', 'width', 'rim', 'price']);
  assert.deepEqual(fields(normalizeTyre({ ...base, mrp: 5000, price: 5500 })), ['mrp']);
  assert.deepEqual(fields(normalizeTyre({ ...base, width: 2055 })), ['width']);
  assert.deepEqual(fields(normalizeTyre({ ...base, price: 0 })), ['price']);
  assert.deepEqual(fields(normalizeTyre({ ...base, price: 'abc' })), ['price']);
  assert.deepEqual(fields(normalizeTyre({ ...base, rim: 40, stock: -1, aspect: 5, speedRating: '12', runFlat: 'maybe' })), ['aspect', 'rim', 'speedRating', 'runFlat', 'stock']);
});

test('generated SKUs are stable', () => {
  const a = normalizeTyre({ ...base, loadIndex: 91, speedRating: 'v' }).record;
  assert.equal(a.sku, 'MICHELIN-PRIMACY4-20555R16-91V');
  assert.equal(generateSku(a), a.sku);
});

test('public view withholds stock quantity, notes and audit fields', () => {
  const t = { ...normalizeTyre({ ...base, stock: 7, notes: 'supplier X' }).record, updatedBy: 'admin', updatedAt: 'now' };
  const pub = toPublic(t);
  assert.equal(pub.inStock, true);
  for (const hidden of ['stock', 'notes', 'updatedBy', 'updatedAt', 'active']) assert.ok(!(hidden in pub), hidden);
});

test('harmonise aligns case with existing values', () => {
  const [t] = harmonise([{ brand: 'MICHELIN', type: 'touring', vehicleType: null }], [{ brand: 'Michelin', type: 'Touring', vehicleType: 'SUV' }]);
  assert.deepEqual([t.brand, t.type], ['Michelin', 'Touring']);
});
