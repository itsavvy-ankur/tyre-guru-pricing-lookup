// Tyre record normalisation and validation. Pure functions, no I/O.

export const FIELDS = [
  'sku', 'brand', 'model', 'width', 'aspect', 'rim', 'loadIndex', 'speedRating',
  'type', 'vehicleType', 'runFlat', 'mrp', 'price', 'stock', 'active', 'notes',
];

const TRUE = new Set(['true', 'yes', 'y', '1', 'active', 'rft', 'runflat', 'run flat', 'run-flat']);
const FALSE = new Set(['false', 'no', 'n', '0', 'inactive', '', '-']);

function text(value) {
  return value == null ? '' : String(value).replace(/\s+/g, ' ').trim();
}

function parseNumber(value) {
  if (typeof value === 'number') return value;
  const cleaned = text(value).replace(/(rs\.?|inr|₹|,|\s)/gi, '');
  if (cleaned === '' || !/^-?\d+(\.\d+)?$/.test(cleaned)) return NaN;
  return Number(cleaned);
}

function parseBool(value, fallback) {
  if (typeof value === 'boolean') return value;
  const t = text(value).toLowerCase();
  if (value == null || t === '') return fallback;
  if (TRUE.has(t)) return true;
  if (FALSE.has(t)) return false;
  return null;
}

const SIZE_PATTERN =
  /^(\d{3})\s*(?:\/\s*(\d{2}))?\s*(?:z?r|-|\s)\s*(\d{2}(?:\.5)?)\s*c?\s*(\d{2,3}(?:\/\d{2,3})?)?\s*(\(?[a-z]{1,2}\)?)?$/i;

/** Parses a sidewall size such as "205/55 R16 91V" or "195 R15C 106/104R". */
export function parseSize(value) {
  const m = SIZE_PATTERN.exec(text(value));
  if (!m) return null;
  return {
    width: Number(m[1]),
    aspect: m[2] ? Number(m[2]) : null,
    rim: Number(m[3]),
    loadIndex: m[4] ?? null,
    speedRating: m[5] ? m[5].toUpperCase() : null,
  };
}

/** Stable SKU for rows that arrive without one, so re-uploading a sheet updates the same tyres. */
export function generateSku(t) {
  const size = `${t.width}${t.aspect ?? ''}R${t.rim}`;
  return [t.brand, t.model, size, `${t.loadIndex ?? ''}${t.speedRating ?? ''}`]
    .map((part) => text(part).toUpperCase().replace(/[^A-Z0-9]+/g, ''))
    .filter(Boolean)
    .join('-');
}

/**
 * Turns loosely typed input (form values or spreadsheet cells) into a tyre record.
 * Returns { tyre, errors } where errors is a list of { field, message }.
 */
export function normalizeTyre(raw) {
  const errors = [];
  const fail = (field, message) => errors.push({ field, message });
  const has = (v) => text(v) !== '';

  const fromSize = has(raw.size) ? parseSize(raw.size) : null;
  // An unreadable size is one problem, not three: do not also report width and rim as missing.
  const badSize = has(raw.size) && !fromSize;
  if (badSize) fail('size', `Size "${text(raw.size)}" is not recognised (expected e.g. 205/55 R16 91V)`);
  const pick = (field) => (has(raw[field]) ? raw[field] : fromSize?.[field]);

  const t = {};

  t.brand = text(raw.brand);
  if (!t.brand) fail('brand', 'Brand is required');
  else if (t.brand.length > 60) fail('brand', 'Brand must be 60 characters or fewer');

  t.model = text(raw.model);
  if (!t.model) fail('model', 'Model is required');
  else if (t.model.length > 80) fail('model', 'Model must be 80 characters or fewer');

  t.width = parseNumber(pick('width'));
  if (!has(pick('width'))) badSize || fail('width', 'Width is required');
  else if (!Number.isInteger(t.width) || t.width < 100 || t.width > 455) fail('width', 'Width must be a whole number between 100 and 455 mm');

  const aspect = pick('aspect');
  t.aspect = has(aspect) ? parseNumber(aspect) : null;
  if (t.aspect != null && (!Number.isInteger(t.aspect) || t.aspect < 20 || t.aspect > 100)) fail('aspect', 'Profile must be a whole number between 20 and 100');

  const rim = has(pick('rim')) ? text(pick('rim')).replace(/^r/i, '').replace(/("|inch|in)$/i, '') : '';
  t.rim = parseNumber(rim);
  if (!rim) badSize || fail('rim', 'Rim size is required');
  else if (!(t.rim >= 10 && t.rim <= 26) || (t.rim * 2) % 1 !== 0) fail('rim', 'Rim size must be between 10 and 26 inches');

  t.loadIndex = has(pick('loadIndex')) ? text(pick('loadIndex')) : null;
  if (t.loadIndex && !/^\d{2,3}(\/\d{2,3})?$/.test(t.loadIndex)) fail('loadIndex', 'Load index must look like 91 or 106/104');

  t.speedRating = has(pick('speedRating')) ? text(pick('speedRating')).toUpperCase() : null;
  if (t.speedRating && !/^\(?[A-Z]{1,2}\)?$/.test(t.speedRating)) fail('speedRating', 'Speed rating must be one or two letters, e.g. V');

  for (const field of ['type', 'vehicleType']) {
    t[field] = text(raw[field]) || null;
    if (t[field] && t[field].length > 40) fail(field, 'Must be 40 characters or fewer');
  }

  t.runFlat = parseBool(raw.runFlat, false);
  if (t.runFlat === null) fail('runFlat', 'Run-flat must be yes or no');

  t.price = parseNumber(raw.price);
  if (!has(raw.price)) fail('price', 'Price is required');
  else if (!(t.price > 0) || t.price > 10_000_000) fail('price', 'Price must be a number greater than zero');
  else t.price = Math.round(t.price * 100) / 100;

  if (has(raw.mrp)) {
    t.mrp = parseNumber(raw.mrp);
    if (!(t.mrp > 0) || t.mrp > 10_000_000) fail('mrp', 'MRP must be a number greater than zero');
    else {
      t.mrp = Math.round(t.mrp * 100) / 100;
      if (t.price > 0 && t.mrp < t.price) fail('mrp', 'MRP cannot be lower than the selling price');
    }
  } else {
    t.mrp = t.price;
  }

  t.stock = has(raw.stock) ? parseNumber(raw.stock) : 0;
  if (!Number.isInteger(t.stock) || t.stock < 0 || t.stock > 1_000_000) fail('stock', 'Stock must be a whole number, zero or more');

  t.active = parseBool(raw.active, true);
  if (t.active === null) fail('active', 'Active must be yes or no');

  t.notes = text(raw.notes) || null;
  if (t.notes && t.notes.length > 500) fail('notes', 'Notes must be 500 characters or fewer');

  let sku = text(raw.sku).toUpperCase();
  if (!sku && !errors.length) sku = generateSku(t);
  if (sku.length > 64) fail('sku', 'SKU must be 64 characters or fewer');
  else if (!sku && !errors.length) fail('sku', 'SKU is required');

  return { tyre: { sku, ...t }, errors };
}

/** The fields a customer may see. Stock becomes a yes/no, notes and audit fields are dropped. */
export function toPublic(t) {
  return {
    sku: t.sku,
    brand: t.brand,
    model: t.model,
    width: t.width,
    aspect: t.aspect,
    rim: t.rim,
    loadIndex: t.loadIndex,
    speedRating: t.speedRating,
    type: t.type,
    vehicleType: t.vehicleType,
    runFlat: t.runFlat,
    mrp: t.mrp,
    price: t.price,
    inStock: t.stock > 0,
  };
}

export function sameData(a, b) {
  return FIELDS.every((f) => (a[f] ?? null) === (b[f] ?? null));
}

/**
 * Aligns the letter case of brand, type and vehicle type with values already in the
 * inventory, so "michelin" and "Michelin" do not become two facet values.
 */
export function harmonise(tyres, existing) {
  for (const field of ['brand', 'type', 'vehicleType']) {
    const canonical = new Map();
    for (const t of existing) if (t[field]) canonical.set(t[field].toLowerCase(), t[field]);
    for (const t of tyres) {
      if (!t[field]) continue;
      const key = t[field].toLowerCase();
      if (canonical.has(key)) t[field] = canonical.get(key);
      else canonical.set(key, t[field]);
    }
  }
  return tyres;
}
