// Batch import: file bytes -> rows -> validated tyres -> diff against the current inventory.

import { parse as parseCsv } from 'csv-parse/sync';
import { readSheet } from 'read-excel-file/node';
import { FIELDS, harmonise, normalizeTyre, sameData } from './inventory.js';

export const MAX_ROWS = 20_000;
const SIZE_FIELDS = new Set(['width', 'aspect', 'rim', 'loadIndex', 'speedRating']);

export class ImportError extends Error {}

const ALIASES = {
  sku: ['sku', 'code', 'itemcode', 'productcode', 'partno', 'partnumber'],
  brand: ['brand', 'make', 'manufacturer'],
  model: ['model', 'pattern', 'tread', 'product', 'name'],
  size: ['size', 'tyresize', 'tiresize'],
  width: ['width', 'sectionwidth'],
  aspect: ['aspect', 'aspectratio', 'profile', 'series'],
  rim: ['rim', 'rimsize', 'rimdiameter', 'diameter', 'inch'],
  loadIndex: ['loadindex', 'load', 'li'],
  speedRating: ['speedrating', 'speed', 'speedindex', 'si'],
  type: ['type', 'tyretype', 'tiretype', 'category'],
  vehicleType: ['vehicletype', 'vehicle', 'segment'],
  runFlat: ['runflat', 'rft'],
  mrp: ['mrp', 'listprice'],
  price: ['price', 'sellingprice', 'offerprice', 'ourprice', 'saleprice'],
  stock: ['stock', 'qty', 'quantity', 'stockqty'],
  active: ['active', 'status'],
  notes: ['notes', 'remarks', 'comment', 'comments'],
};

const HEADER_TO_FIELD = new Map(Object.entries(ALIASES).flatMap(([field, names]) => names.map((n) => [n, field])));

export const CSV_COLUMNS = [
  'sku', 'brand', 'model', 'width', 'aspect', 'rim', 'load_index', 'speed_rating',
  'type', 'vehicle_type', 'run_flat', 'mrp', 'price', 'stock', 'active', 'notes',
];

function headerKey(cell) {
  return String(cell ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
}

/** Reads a CSV or .xlsx buffer into an array of rows (arrays of cell values). */
export async function readRows(buffer) {
  if (!buffer?.length) throw new ImportError('The file is empty');
  if (buffer.subarray(0, 4).equals(Buffer.from([0x50, 0x4b, 0x03, 0x04]))) {
    try {
      return await readSheet(buffer);
    } catch {
      throw new ImportError('The file could not be read as an Excel (.xlsx) workbook');
    }
  }
  if (buffer.subarray(0, 4).equals(Buffer.from([0xd0, 0xcf, 0x11, 0xe0]))) {
    throw new ImportError('Old-style .xls files are not supported. Save the sheet as .xlsx or CSV and upload again');
  }
  if (buffer.includes(0)) throw new ImportError('The file is not a CSV or Excel (.xlsx) file');
  try {
    return parseCsv(buffer.toString('utf8'), { bom: true, relax_column_count: true, trim: true });
  } catch (err) {
    throw new ImportError(`The CSV file could not be read: ${err.message}`);
  }
}

/** Maps a sheet's rows to raw tyre objects keyed by field name, with their spreadsheet row numbers. */
export function mapRows(rows) {
  const headerIndex = rows.findIndex((r) => r?.some((c) => String(c ?? '').trim() !== ''));
  if (headerIndex < 0) throw new ImportError('The file has no rows');
  const columns = rows[headerIndex].map((cell) => HEADER_TO_FIELD.get(headerKey(cell)) ?? null);

  const present = new Set(columns.filter(Boolean));
  const missing = [];
  for (const f of ['brand', 'model', 'price']) if (!present.has(f)) missing.push(f);
  if (!present.has('size') && !(present.has('width') && present.has('rim'))) missing.push('size (or width and rim)');
  if (missing.length) throw new ImportError(`Missing required column(s): ${missing.join(', ')}`);

  const out = [];
  for (let i = headerIndex + 1; i < rows.length; i++) {
    const row = rows[i] ?? [];
    if (!row.some((c) => String(c ?? '').trim() !== '')) continue;
    const raw = {};
    columns.forEach((field, c) => {
      if (field && raw[field] === undefined) raw[field] = row[c];
    });
    out.push({ row: i + 1, raw });
  }
  if (!out.length) throw new ImportError('The file has a header row but no tyres');
  if (out.length > MAX_ROWS) throw new ImportError(`The file has more than ${MAX_ROWS} rows`);
  return out;
}

/**
 * Works out what applying the mapped rows would do. Never mutates `current`.
 * Returns { summary, errors, items } where items is the resulting inventory
 * (only meaningful when errors is empty).
 */
export function planImport(current, mapped, { mode = 'merge', user = null, now = new Date().toISOString() } = {}) {
  if (mode !== 'merge' && mode !== 'replace') throw new ImportError('Mode must be "merge" or "replace"');
  const errors = [];
  const incoming = [];
  const firstRowBySku = new Map();
  const bySku = new Map(current.map((t) => [t.sku, t]));

  for (const { row, raw } of mapped) {
    const { tyre, errors: rowErrors } = normalizeTyre(raw);
    for (const e of rowErrors) errors.push({ row, sku: tyre.sku || null, ...e });
    if (rowErrors.length) continue;
    if (firstRowBySku.has(tyre.sku)) {
      errors.push({ row, sku: tyre.sku, field: 'sku', message: `Duplicate SKU, also on row ${firstRowBySku.get(tyre.sku)}` });
      continue;
    }
    firstRowBySku.set(tyre.sku, row);
    // A merge only touches the columns the file has: a price-only sheet must not blank
    // the tyre type or notes of tyres that are already in the inventory.
    const before = mode === 'merge' ? bySku.get(tyre.sku) : null;
    if (before) {
      for (const field of FIELDS) {
        const supplied = field in raw || ('size' in raw && SIZE_FIELDS.has(field));
        if (!supplied) tyre[field] = before[field];
      }
      if (!('mrp' in raw)) tyre.mrp = Math.max(before.mrp, tyre.price);
    }
    incoming.push(tyre);
  }

  harmonise(incoming, mode === 'merge' ? current : []);

  const summary = { total: mapped.length, added: 0, updated: 0, unchanged: 0, removed: 0 };
  const stamped = incoming.map((t) => {
    const before = bySku.get(t.sku);
    if (!before) summary.added++;
    else if (sameData(before, t)) {
      summary.unchanged++;
      return before;
    } else summary.updated++;
    return { ...t, updatedAt: now, updatedBy: user };
  });

  let items;
  if (mode === 'replace') {
    summary.removed = current.filter((t) => !firstRowBySku.has(t.sku)).length;
    items = stamped;
  } else {
    const next = new Map(bySku);
    for (const t of stamped) next.set(t.sku, t);
    items = [...next.values()];
  }
  summary.resulting = items.length;
  return { summary, errors, items };
}

function csvCell(value) {
  if (value == null) return '';
  const s = typeof value === 'boolean' ? (value ? 'yes' : 'no') : String(value);
  return /[",\r\n]/.test(s) || s !== s.trim() ? `"${s.replace(/"/g, '""')}"` : s;
}

const COLUMN_FIELDS = FIELDS; // same order as CSV_COLUMNS

export function toCsv(items) {
  const lines = [CSV_COLUMNS.join(',')];
  for (const t of items) lines.push(COLUMN_FIELDS.map((f) => csvCell(t[f])).join(','));
  return lines.join('\r\n') + '\r\n';
}

export function templateCsv() {
  return (
    CSV_COLUMNS.join(',') +
    '\r\n' +
    'MIC-PRIMACY4-2055516-91V,Michelin,Primacy 4,205,55,16,91,V,Touring,Sedan,no,9800,8990,8,yes,\r\n'
  );
}
