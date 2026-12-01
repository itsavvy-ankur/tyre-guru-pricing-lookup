import assert from 'node:assert/strict';
import { test } from 'node:test';
import { emptyQuery, extractSize, search, suggest, discountPercent } from '../web/shared/search.js';

const tyre = (sku, brand, model, width, aspect, rim, price, extra = {}) => ({
  sku, brand, model, width, aspect, rim, loadIndex: '91', speedRating: 'V', type: 'Touring', vehicleType: 'Sedan',
  runFlat: false, mrp: price, price, inStock: true, ...extra,
});

const ITEMS = [
  tyre('A', 'Michelin', 'Primacy 4', 205, 55, 16, 9000),
  tyre('B', 'Michelin', 'Pilot Sport 4', 225, 45, 17, 14000, { type: 'Performance', speedRating: 'Y' }),
  tyre('C', 'Bridgestone', 'Turanza T005', 205, 55, 16, 8000, { inStock: false }),
  tyre('D', 'Bridgestone', 'Dueler A/T', 265, 65, 17, 12000, { type: 'All-Terrain', vehicleType: 'SUV' }),
  tyre('E', 'Pirelli', 'P Zero Run Flat', 225, 45, 17, 20000, { type: 'Performance', runFlat: true, mrp: 25000 }),
  tyre('F', 'Apollo', 'Alnac 4G', 165, 80, 14, 4000),
];
const q = (over) => ({ ...emptyQuery(), ...over });
const skus = (r) => r.items.map((t) => t.sku);
const count = (r, facet, value) => r.facets[facet].find((v) => v.value === value)?.count;

test('values in one facet are OR-ed, facets are AND-ed', () => {
  const r = search(ITEMS, q({ filters: { brand: ['Michelin', 'Bridgestone'], rim: ['17'] } }));
  assert.deepEqual(skus(r).sort(), ['B', 'D']);
});

test('facet counts apply the other facets but not their own', () => {
  const r = search(ITEMS, q({ filters: { brand: ['Michelin'], rim: [17] } }));
  assert.equal(count(r, 'brand', 'Michelin'), 1);
  assert.equal(count(r, 'brand', 'Bridgestone'), 1, 'another brand stays selectable');
  assert.equal(count(r, 'brand', 'Apollo'), undefined, 'brands with no 17-inch tyre are not offered');
  assert.equal(count(r, 'rim', 16), 1, 'rim counts ignore the rim filter but respect brand');
  assert.ok(r.facets.brand.find((v) => v.value === 'Michelin').selected);
});

test('a selected value with no results is still listed', () => {
  const r = search(ITEMS, q({ filters: { brand: ['Apollo'], rim: [17] } }));
  assert.equal(r.total, 0);
  assert.deepEqual(r.facets.brand.find((v) => v.value === 'Apollo'), { value: 'Apollo', count: 0, selected: true });
});

test('filter values match regardless of letter case', () => {
  assert.equal(search(ITEMS, q({ filters: { brand: ['michelin'] } })).total, 2);
});

test('a typed sidewall size matches that size exactly', () => {
  for (const text of ['205/55 R16', '205 55 16', '2055516', '205/55ZR16', '205/55r16']) {
    assert.deepEqual(skus(search(ITEMS, q({ q: text }))).sort(), ['A', 'C'], text);
  }
  assert.deepEqual(extractSize('michelin 225/45 R17').size, { width: 225, aspect: 45, rim: 17 });
  assert.deepEqual(skus(search(ITEMS, q({ q: 'michelin 225/45 R17' }))), ['B']);
  assert.deepEqual(skus(search(ITEMS, q({ q: 'r17' }))).sort(), ['B', 'D', 'E']);
});

test('every typed word must prefix-match, ignoring case', () => {
  assert.deepEqual(skus(search(ITEMS, q({ q: 'MICH pil' }))), ['B']);
  assert.deepEqual(skus(search(ITEMS, q({ q: 'mich turanza' }))), []);
  assert.deepEqual(skus(search(ITEMS, q({ q: 'suv' }))), ['D']);
});

test('price range, in-stock and run-flat filters', () => {
  assert.deepEqual(skus(search(ITEMS, q({ priceMin: 8000, priceMax: 12000 }))), ['C', 'A', 'D']);
  const stocked = search(ITEMS, q({ q: '205/55 R16', inStock: true }));
  assert.deepEqual(skus(stocked), ['A']);
  const all = search(ITEMS, q());
  assert.equal(all.inStockCount, 5);
  assert.equal(all.runFlatCount, 1);
  assert.deepEqual(all.priceRange, { min: 4000, max: 20000 });
  assert.deepEqual(skus(search(ITEMS, q({ runFlat: true }))), ['E']);
});

test('sorting', () => {
  assert.equal(skus(search(ITEMS, q()))[0], 'F', 'defaults to cheapest first');
  assert.equal(skus(search(ITEMS, q({ sort: 'price-desc' })))[0], 'E');
  assert.deepEqual(skus(search(ITEMS, q({ sort: 'brand' }))), ['F', 'D', 'C', 'B', 'A', 'E']);
});

test('discount percentage', () => {
  assert.equal(discountPercent({ mrp: 8000, price: 7200 }), 10);
  assert.equal(discountPercent({ mrp: 8000, price: 8000 }), 0);
});

test('suggestions are labelled, counted and carry the filter to apply', () => {
  const [first] = suggest(ITEMS, 'bri');
  assert.deepEqual(first, { kind: 'brand', kindLabel: 'Brand', value: 'Bridgestone', label: 'Bridgestone', filters: { brand: ['Bridgestone'] }, count: 2 });
  const sizes = suggest(ITEMS, '205').filter((s) => s.kind === 'size');
  assert.deepEqual(sizes.map((s) => [s.label, s.count]), [['205/55 R16', 2]]);
  assert.deepEqual(sizes[0].filters, { width: [205], aspect: [55], rim: [16] });
  const model = suggest(ITEMS, 'pilot').find((s) => s.kind === 'model');
  assert.equal(model.label, 'Michelin Pilot Sport 4');
  assert.deepEqual(model.filters, { brand: ['Michelin'], model: ['Pilot Sport 4'] });
  assert.deepEqual(suggest(ITEMS, ''), []);
});

test('suggestions respect active filters', () => {
  const sizes = suggest(ITEMS, '2', q({ filters: { rim: [17] } })).filter((s) => s.kind === 'size');
  assert.deepEqual(sizes.map((s) => s.label).sort(), ['225/45 R17', '265/65 R17']);
  // An already selected brand is not suggested again; a second brand adds to the selection.
  const brands = suggest(ITEMS, 'b', q({ filters: { brand: ['Michelin'] } })).filter((s) => s.kind === 'brand');
  assert.deepEqual(brands.map((s) => s.filters.brand), [['Michelin', 'Bridgestone']]);
  assert.equal(suggest(ITEMS, 'mich', q({ filters: { brand: ['Michelin'] } })).some((s) => s.kind === 'brand'), false);
});
