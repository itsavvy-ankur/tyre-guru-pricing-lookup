// The three catalogues the system manages. Everything that differs between tyres, alloy wheels
// and services (fields, validation, spreadsheet headings, public view) is described here, so the
// import pipeline, the API and storage treat them uniformly.

import {
  ALLOY_FIELDS, FIELDS, SERVICE_FIELDS, normalizeAlloy, normalizeService, normalizeTyre,
  toPublic, toPublicAlloy, toPublicService,
} from './inventory.js';

const COMMERCIAL_ALIASES = {
  sku: ['sku', 'code', 'itemcode', 'productcode', 'partno', 'partnumber'],
  mrp: ['mrp', 'listprice'],
  price: ['price', 'sellingprice', 'offerprice', 'ourprice', 'saleprice', 'rate', 'charge', 'charges'],
  stock: ['stock', 'qty', 'quantity', 'stockqty'],
  active: ['active', 'status', 'shown'],
  notes: ['notes', 'remarks', 'comment', 'comments'],
};

const snake = (field) => field.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);

function kind(def) {
  const aliases = { ...COMMERCIAL_ALIASES, ...def.aliases };
  const headerToField = new Map();
  for (const field of [...def.fields, ...Object.keys(def.composite ?? {})]) {
    for (const name of [field.toLowerCase(), snake(field).replace(/_/g, ''), ...(aliases[field] ?? [])]) headerToField.set(name, field);
  }
  return { ...def, headerToField, csvColumns: def.fields.map(snake) };
}

export const KINDS = {
  tyre: kind({
    id: 'tyre',
    path: 'tyres',
    collection: 'items', // historical name of the tyre list in the stored document
    noun: 'tyre',
    fields: FIELDS,
    normalize: normalizeTyre,
    toPublic,
    harmonise: ['brand', 'type', 'vehicleType'],
    // A "size" column stands in for these fields.
    composite: { size: ['width', 'aspect', 'rim', 'loadIndex', 'speedRating'] },
    aliases: {
      brand: ['make', 'manufacturer'],
      model: ['pattern', 'tread', 'product', 'name'],
      size: ['tyresize', 'tiresize'],
      width: ['sectionwidth'],
      aspect: ['aspectratio', 'profile', 'series'],
      rim: ['rimsize', 'rimdiameter', 'diameter', 'inch'],
      loadIndex: ['load', 'li'],
      speedRating: ['speed', 'speedindex', 'si'],
      type: ['tyretype', 'tiretype', 'category'],
      vehicleType: ['vehicle', 'segment'],
      runFlat: ['rft'],
    },
    missingColumns(present) {
      const missing = ['brand', 'model', 'price'].filter((f) => !present.has(f));
      if (!present.has('size') && !(present.has('width') && present.has('rim'))) missing.push('size (or width and rim)');
      return missing;
    },
    template: 'MIC-PRIMACY4-2055516-91V,Michelin,Primacy 4,205,55,16,91,V,Touring,Sedan,no,9800,8990,8,yes,',
  }),

  alloy: kind({
    id: 'alloy',
    path: 'alloys',
    collection: 'alloys',
    noun: 'alloy wheel',
    fields: ALLOY_FIELDS,
    normalize: normalizeAlloy,
    toPublic: toPublicAlloy,
    harmonise: ['brand', 'finish'],
    composite: { size: ['diameter', 'width'] },
    aliases: {
      brand: ['make', 'manufacturer'],
      model: ['design', 'style', 'name', 'product'],
      size: ['wheelsize', 'rimsize'],
      diameter: ['dia', 'inch', 'rim', 'rimdiameter', 'wheeldiameter'],
      width: ['wheelwidth', 'rimwidth', 'j'],
      pcd: ['boltpattern', 'bolt', 'pitchcirclediameter'],
      offset: ['et'],
      centreBore: ['centerbore', 'cb', 'hubbore', 'bore'],
      finish: ['colour', 'color'],
    },
    missingColumns(present) {
      const missing = ['brand', 'model', 'price'].filter((f) => !present.has(f)).map((f) => (f === 'model' ? 'model (or design)' : f));
      if (!present.has('size') && !present.has('diameter')) missing.push('size (or diameter)');
      return missing;
    },
    template: 'NEO-STORM-17X75-5X1143-GLOSSBLACK,Neo Wheels,Storm,17,7.5,5x114.3,40,73.1,Gloss Black,12500,11500,8,yes,',
  }),

  service: kind({
    id: 'service',
    path: 'services',
    collection: 'services',
    noun: 'service',
    fields: SERVICE_FIELDS,
    normalize: normalizeService,
    toPublic: toPublicService,
    harmonise: ['category', 'unit'],
    aliases: {
      category: ['servicetype', 'type', 'group'],
      name: ['service', 'servicename', 'title'],
      description: ['details', 'detail', 'desc'],
      priceFrom: ['from', 'startingfrom', 'startsfrom'],
      unit: ['per', 'priceunit', 'uom'],
      duration: ['minutes', 'mins', 'time', 'durationminutes'],
    },
    missingColumns: (present) => [['category', 'category'], ['name', 'name (or service)'], ['price', 'price']].filter(([f]) => !present.has(f)).map(([, label]) => label),
    template: 'ALIGNMENT-3DWHEELALIGNMENT,Alignment,3D wheel alignment,Computerised four-wheel alignment with printout,800,no,per vehicle,30,yes,',
  }),
};

export const KIND_BY_PATH = Object.fromEntries(Object.values(KINDS).map((k) => [k.path, k]));
