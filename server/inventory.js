// Record normalisation and validation for tyres, alloy wheels and services. Pure functions, no I/O.

export const FIELDS = [
  'sku', 'brand', 'model', 'width', 'aspect', 'rim', 'loadIndex', 'speedRating',
  'type', 'vehicleType', 'runFlat', 'mrp', 'price', 'stock', 'active', 'notes',
];

export const ALLOY_FIELDS = [
  'sku', 'brand', 'model', 'diameter', 'width', 'pcd', 'offset', 'centreBore', 'finish',
  'mrp', 'price', 'stock', 'active', 'notes',
];

export const SERVICE_FIELDS = ['sku', 'category', 'name', 'description', 'price', 'priceFrom', 'unit', 'duration', 'active', 'notes'];

const TRUE = new Set(['true', 'yes', 'y', '1', 'active', 'rft', 'runflat', 'run flat', 'run-flat', 'from']);
const FALSE = new Set(['false', 'no', 'n', '0', 'inactive', '', '-']);

function text(value) {
  return value == null ? '' : String(value).replace(/\s+/g, ' ').trim();
}

const has = (value) => text(value) !== '';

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

const slug = (part) => text(part).toUpperCase().replace(/[^A-Z0-9]+/g, '');
const joinSku = (parts) => parts.map(slug).filter(Boolean).join('-');

/** Validators shared by every kind of record. Each writes to `t` and reports through `fail`. */
function common(raw, t, fail) {
  return {
    required(field, label, max) {
      t[field] = text(raw[field]);
      if (!t[field]) fail(field, `${label} is required`);
      else if (t[field].length > max) fail(field, `${label} must be ${max} characters or fewer`);
    },
    optional(field, max) {
      t[field] = text(raw[field]) || null;
      if (t[field] && t[field].length > max) fail(field, `Must be ${max} characters or fewer`);
    },
    price({ allowZero = false } = {}) {
      t.price = parseNumber(raw.price);
      if (!has(raw.price)) fail('price', 'Price is required');
      else if (!(allowZero ? t.price >= 0 : t.price > 0) || t.price > 10_000_000) {
        fail('price', allowZero ? 'Price must be a number, zero or more' : 'Price must be a number greater than zero');
      } else t.price = Math.round(t.price * 100) / 100;
    },
    mrp() {
      if (!has(raw.mrp)) return void (t.mrp = t.price);
      t.mrp = parseNumber(raw.mrp);
      if (!(t.mrp > 0) || t.mrp > 10_000_000) return fail('mrp', 'MRP must be a number greater than zero');
      t.mrp = Math.round(t.mrp * 100) / 100;
      if (t.price > 0 && t.mrp < t.price) fail('mrp', 'MRP cannot be lower than the selling price');
    },
    stock() {
      t.stock = has(raw.stock) ? parseNumber(raw.stock) : 0;
      if (!Number.isInteger(t.stock) || t.stock < 0 || t.stock > 1_000_000) fail('stock', 'Stock must be a whole number, zero or more');
    },
    flag(field, label, fallback) {
      t[field] = parseBool(raw[field], fallback);
      if (t[field] === null) fail(field, `${label} must be yes or no`);
    },
    sku(errors, generate) {
      let sku = text(raw.sku).toUpperCase();
      if (!sku && !errors.length) sku = generate(t);
      if (sku.length > 64) fail('sku', 'SKU must be 64 characters or fewer');
      else if (!sku && !errors.length) fail('sku', 'SKU is required');
      return sku;
    },
  };
}

// ---- Tyres ----------------------------------------------------------------------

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
  return joinSku([t.brand, t.model, `${t.width}${t.aspect ?? ''}R${t.rim}`, `${t.loadIndex ?? ''}${t.speedRating ?? ''}`]);
}

/**
 * Turns loosely typed input (form values or spreadsheet cells) into a tyre record.
 * Returns { tyre, errors } where errors is a list of { field, message }.
 */
export function normalizeTyre(raw) {
  const errors = [];
  const fail = (field, message) => errors.push({ field, message });
  const t = {};
  const check = common(raw, t, fail);

  const fromSize = has(raw.size) ? parseSize(raw.size) : null;
  // An unreadable size is one problem, not three: do not also report width and rim as missing.
  const badSize = has(raw.size) && !fromSize;
  if (badSize) fail('size', `Size "${text(raw.size)}" is not recognised (expected e.g. 205/55 R16 91V)`);
  const pick = (field) => (has(raw[field]) ? raw[field] : fromSize?.[field]);

  check.required('brand', 'Brand', 60);
  check.required('model', 'Model', 80);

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

  check.optional('type', 40);
  check.optional('vehicleType', 40);
  check.flag('runFlat', 'Run-flat', false);
  check.price();
  check.mrp();
  check.stock();
  check.flag('active', 'Active', true);
  check.optional('notes', 500);

  const sku = check.sku(errors, generateSku);
  return { record: { sku, ...t }, errors };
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

// ---- Alloy wheels -----------------------------------------------------------------

/** Parses a wheel size such as "17x7.5", "17 x 7.5J" or "7.5Jx17" into diameter and width. */
export function parseWheelSize(value) {
  const m = /^(\d{1,2}(?:\.\d)?)\s*j?\s*[x×*]\s*(\d{1,2}(?:\.\d)?)\s*j?$/i.exec(text(value));
  if (!m) return null;
  const [a, b] = [Number(m[1]), Number(m[2])];
  // Whichever way round it was written, the larger number is the diameter.
  return { diameter: Math.max(a, b), width: Math.min(a, b) };
}

/** Normalises a bolt pattern such as "5X114.3", "5 x 114.3" or "5-114.3" to "5x114.3". */
export function parsePcd(value) {
  const m = /^(\d{1,2})\s*[x×*-]\s*(\d{2,3}(?:\.\d{1,2})?(?:\s*\/\s*\d{2,3}(?:\.\d{1,2})?)?)$/i.exec(text(value));
  return m ? `${Number(m[1])}x${m[2].replace(/\s/g, '')}` : null;
}

export function generateAlloySku(t) {
  return joinSku([t.brand, t.model, `${t.diameter}X${t.width ?? ''}`, t.pcd, t.finish]);
}

export function normalizeAlloy(raw) {
  const errors = [];
  const fail = (field, message) => errors.push({ field, message });
  const t = {};
  const check = common(raw, t, fail);

  const fromSize = has(raw.size) ? parseWheelSize(raw.size) : null;
  const badSize = has(raw.size) && !fromSize;
  if (badSize) fail('size', `Size "${text(raw.size)}" is not recognised (expected e.g. 17x7.5)`);
  const pick = (field) => (has(raw[field]) ? raw[field] : fromSize?.[field]);

  check.required('brand', 'Brand', 60);
  check.required('model', 'Design', 80);

  const diameter = has(pick('diameter')) ? text(pick('diameter')).replace(/^r/i, '').replace(/("|inch|in)$/i, '') : '';
  t.diameter = parseNumber(diameter);
  if (!diameter) badSize || fail('diameter', 'Wheel size is required');
  else if (!(t.diameter >= 10 && t.diameter <= 26) || (t.diameter * 2) % 1 !== 0) fail('diameter', 'Wheel size must be between 10 and 26 inches');

  const width = has(pick('width')) ? text(pick('width')).replace(/j$/i, '') : '';
  t.width = width ? parseNumber(width) : null;
  if (width && (!(t.width >= 4 && t.width <= 13) || (t.width * 4) % 1 !== 0)) fail('width', 'Wheel width must be between 4 and 13 inches, e.g. 7.5');

  t.pcd = has(raw.pcd) ? parsePcd(raw.pcd) : null;
  if (has(raw.pcd) && !t.pcd) fail('pcd', 'Bolt pattern must look like 5x114.3');

  t.offset = has(raw.offset) ? parseNumber(text(raw.offset).replace(/^et\s*/i, '')) : null;
  if (t.offset != null && (!Number.isInteger(t.offset) || t.offset < -60 || t.offset > 80)) fail('offset', 'Offset must be a whole number of millimetres, e.g. 40');

  t.centreBore = has(raw.centreBore) ? parseNumber(raw.centreBore) : null;
  if (t.centreBore != null && !(t.centreBore >= 40 && t.centreBore <= 130)) fail('centreBore', 'Centre bore must be between 40 and 130 mm');

  check.optional('finish', 40);
  check.price();
  check.mrp();
  check.stock();
  check.flag('active', 'Active', true);
  check.optional('notes', 500);

  const sku = check.sku(errors, generateAlloySku);
  return { record: { sku, ...t }, errors };
}

export function toPublicAlloy(t) {
  const { stock, active: _active, notes: _notes, updatedAt: _at, updatedBy: _by, ...shown } = t;
  return { ...shown, inStock: stock > 0 };
}

// ---- Services ---------------------------------------------------------------------

export function generateServiceSku(t) {
  return joinSku([t.category, t.name]).slice(0, 64);
}

export function normalizeService(raw) {
  const errors = [];
  const fail = (field, message) => errors.push({ field, message });
  const t = {};
  const check = common(raw, t, fail);

  check.required('category', 'Service type', 40);
  check.required('name', 'Name', 80);
  check.optional('description', 300);
  check.price({ allowZero: true });
  check.flag('priceFrom', '"From" price', false);
  check.optional('unit', 30);

  t.duration = has(raw.duration) ? parseNumber(text(raw.duration).replace(/\s*(minutes?|mins?)$/i, '')) : null;
  if (t.duration != null && (!Number.isInteger(t.duration) || t.duration < 1 || t.duration > 1440)) fail('duration', 'Duration must be a whole number of minutes');

  check.flag('active', 'Active', true);
  check.optional('notes', 500);

  const sku = check.sku(errors, generateServiceSku);
  return { record: { sku, ...t }, errors };
}

export function toPublicService(t) {
  const { active: _active, notes: _notes, updatedAt: _at, updatedBy: _by, ...shown } = t;
  return shown;
}

// ---- Shared -----------------------------------------------------------------------

export function sameData(a, b, fields = FIELDS) {
  return fields.every((f) => (a[f] ?? null) === (b[f] ?? null));
}

/**
 * Aligns the letter case of free-text grouping fields with values already in the
 * inventory, so "michelin" and "Michelin" do not become two facet values.
 */
export function harmonise(records, existing, fields = ['brand', 'type', 'vehicleType']) {
  for (const field of fields) {
    const canonical = new Map();
    for (const t of existing) if (t[field]) canonical.set(t[field].toLowerCase(), t[field]);
    for (const t of records) {
      if (!t[field]) continue;
      const key = t[field].toLowerCase();
      if (canonical.has(key)) t[field] = canonical.get(key);
      else canonical.set(key, t[field]);
    }
  }
  return records;
}
