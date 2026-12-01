// Catalogue search engine shared by the browser and the server.
// Dependency-free ES module: the browser loads it as-is, the server imports the same file.
// Three catalogues are searchable, each described by a schema: tyres, alloy wheels and services.

const collator = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });

function words(text) {
  return String(text ?? '')
    .toLowerCase()
    .split(/[^a-z0-9.]+/)
    .filter(Boolean);
}

// ---- Formatting helpers ------------------------------------------------------

export function formatSize(item) {
  return item.aspect ? `${item.width}/${item.aspect} R${item.rim}` : `${item.width} R${item.rim}`;
}

export function formatService(item) {
  return `${item.loadIndex ?? ''}${item.speedRating ?? ''}`;
}

/** "17 x 7.5J" for an alloy wheel, or just the diameter when the width is unknown. */
export function formatWheelSize(item) {
  return item.width ? `${item.diameter} x ${item.width}J` : `${item.diameter} inch`;
}

export function discountPercent(item) {
  if (!item.mrp || item.mrp <= item.price) return 0;
  return Math.round(((item.mrp - item.price) / item.mrp) * 100);
}

function isInStock(item) {
  return item.inStock ?? (item.stock ?? 0) > 0;
}

// ---- Tyres --------------------------------------------------------------------

function tyreSizeWords(width, aspect, rim) {
  const a = aspect ?? '';
  return [`${width}`, `${a}`, `${rim}`, `r${rim}`, `${width}${a}${rim}`, `${width}${a}r${rim}`, `${a}r${rim}`].filter(Boolean);
}

/**
 * Pulls a tyre size out of free text so that "205/55 R16", "205 55 16" and "2055516"
 * match that size exactly instead of by loose word prefix.
 */
export function extractSize(text) {
  let rest = String(text ?? '');
  const size = {};
  const full = /(?<![\d.])(\d{3})\s*[/\s-]?\s*(\d{2})\s*[/\s-]?\s*(?:z?r)?\s*(\d{2})(?![\d.])/i;
  const widthAspect = /(?<![\d.])(\d{3})\s*\/\s*(\d{2})(?![\d.])/;
  const rimOnly = /(?<![a-z0-9])z?r\s?(\d{2})(?![\d.])/i;
  let m;
  if ((m = full.exec(rest))) {
    Object.assign(size, { width: +m[1], aspect: +m[2], rim: +m[3] });
    rest = rest.replace(m[0], ' ');
  } else {
    if ((m = widthAspect.exec(rest))) {
      Object.assign(size, { width: +m[1], aspect: +m[2] });
      rest = rest.replace(m[0], ' ');
    }
    if ((m = rimOnly.exec(rest))) {
      size.rim = +m[1];
      rest = rest.replace(m[0], ' ');
    }
  }
  return { size, rest };
}

function compareTyres(a, b) {
  return (
    collator.compare(a.brand, b.brand) ||
    collator.compare(a.model, b.model) ||
    a.width - b.width ||
    (a.aspect ?? 0) - (b.aspect ?? 0) ||
    a.rim - b.rim
  );
}

const PRICE_SORTS = { 'price-asc': 'Price: low to high', 'price-desc': 'Price: high to low' };
const priceComparators = (tieBreak) => ({
  'price-asc': (a, b) => a.price - b.price || tieBreak(a, b),
  'price-desc': (a, b) => b.price - a.price || tieBreak(a, b),
});

const brandModelSuggestion = {
  kind: 'model',
  label: 'Model',
  limit: 4,
  unless: 'model',
  // A model only matched through its brand name is noise next to the brand suggestion.
  mustMatch: (item) => words(item.model),
  make: (item) => ({
    id: `${item.brand}|${item.model}`.toLowerCase(),
    value: item.model,
    label: `${item.brand} ${item.model}`,
    words: [...words(item.brand), ...words(item.model)],
    filters: { brand: [item.brand], model: [item.model] },
  }),
};

const TYRE = {
  facets: [
    { key: 'brand', label: 'Brand' },
    { key: 'width', label: 'Width', numeric: true },
    { key: 'aspect', label: 'Profile', numeric: true },
    { key: 'rim', label: 'Rim size', numeric: true },
    { key: 'type', label: 'Tyre type' },
    { key: 'vehicleType', label: 'Vehicle' },
    { key: 'speedRating', label: 'Speed rating' },
    // Not shown as a facet panel; set by choosing a model suggestion.
    { key: 'model', label: 'Model', hidden: true },
  ],
  sorts: { ...PRICE_SORTS, brand: 'Brand A to Z' },
  defaultSort: 'price-asc',
  comparators: { ...priceComparators(compareTyres), brand: compareTyres },
  words: (item) => [
    ...words(item.brand), ...words(item.model), ...words(item.type), ...words(item.vehicleType), ...words(item.sku),
    ...words(item.speedRating), ...words(formatService(item)), ...tyreSizeWords(item.width, item.aspect, item.rim),
  ],
  extract(text) {
    const { size, rest } = extractSize(text);
    const test = (item) =>
      (size.width == null || item.width === size.width) &&
      (size.aspect == null || item.aspect === size.aspect) &&
      (size.rim == null || item.rim === size.rim);
    return { test, rest: rest.replace(/zr(?=\s?\d)/gi, 'r') };
  },
  suggestions: [
    { kind: 'brand', label: 'Brand', limit: 4, facet: 'brand' },
    {
      kind: 'size',
      label: 'Size',
      limit: 5,
      make: (item) => ({
        id: formatSize(item),
        value: formatSize(item),
        label: formatSize(item),
        words: tyreSizeWords(item.width, item.aspect, item.rim),
        filters: { width: [item.width], aspect: item.aspect ? [item.aspect] : [], rim: [item.rim] },
      }),
    },
    brandModelSuggestion,
    { kind: 'type', label: 'Tyre type', limit: 3, facet: 'type' },
    { kind: 'vehicleType', label: 'Vehicle', limit: 3, facet: 'vehicleType' },
  ],
};

// ---- Alloy wheels ---------------------------------------------------------------

function compareAlloys(a, b) {
  return collator.compare(a.brand, b.brand) || collator.compare(a.model, b.model) || a.diameter - b.diameter || (a.width ?? 0) - (b.width ?? 0);
}

const ALLOY = {
  facets: [
    { key: 'diameter', label: 'Wheel size', numeric: true, format: (v) => `${v}"` },
    { key: 'pcd', label: 'Bolt pattern (PCD)' },
    { key: 'brand', label: 'Brand' },
    { key: 'finish', label: 'Finish' },
    { key: 'width', label: 'Wheel width', numeric: true, format: (v) => `${v}J` },
    { key: 'model', label: 'Design', hidden: true },
  ],
  sorts: { ...PRICE_SORTS, brand: 'Brand A to Z' },
  defaultSort: 'price-asc',
  comparators: { ...priceComparators(compareAlloys), brand: compareAlloys },
  words: (item) => [
    ...words(item.brand), ...words(item.model), ...words(item.finish), ...words(item.sku), ...words(item.pcd),
    `${item.diameter}`, `r${item.diameter}`, `${item.diameter}inch`,
    ...(item.width ? [`${item.width}`, `${item.width}j`, `${item.diameter}x${item.width}`] : []),
  ],
  suggestions: [
    { kind: 'brand', label: 'Brand', limit: 4, facet: 'brand' },
    { ...brandModelSuggestion, label: 'Design' },
    { kind: 'diameter', label: 'Wheel size', limit: 4, facet: 'diameter', suffix: ' inch', extraWords: (v) => [`r${v}`, `${v}inch`] },
    { kind: 'pcd', label: 'Bolt pattern', limit: 3, facet: 'pcd' },
    { kind: 'finish', label: 'Finish', limit: 3, facet: 'finish' },
  ],
};

// ---- Services ---------------------------------------------------------------------

const compareServices = (a, b) => collator.compare(a.category, b.category) || a.price - b.price || collator.compare(a.name, b.name);

const SERVICE = {
  facets: [{ key: 'category', label: 'Service type' }],
  sorts: { category: 'By service type', ...PRICE_SORTS },
  defaultSort: 'category',
  comparators: { category: compareServices, ...priceComparators(compareServices) },
  words: (item) => [...words(item.name), ...words(item.category), ...words(item.description), ...words(item.sku)],
  suggestions: [{ kind: 'category', label: 'Service type', limit: 5, facet: 'category' }],
};

export const SCHEMAS = { tyre: TYRE, alloy: ALLOY, service: SERVICE };

// Tyre defaults, kept as named exports for callers that only deal with tyres.
export const FACETS = TYRE.facets;
export const SORTS = TYRE.sorts;
export const DEFAULT_SORT = TYRE.defaultSort;

// ---- Queries --------------------------------------------------------------------

export function emptyQuery(kind = 'tyre') {
  return { q: '', filters: {}, priceMin: null, priceMax: null, inStock: false, runFlat: false, sort: SCHEMAS[kind].defaultSort };
}

export function isEmptyQuery(query) {
  return (
    !query.q?.trim() &&
    !Object.values(query.filters ?? {}).some((v) => v?.length) &&
    query.priceMin == null &&
    query.priceMax == null &&
    !query.inStock &&
    !query.runFlat
  );
}

const prepared = new WeakMap();

function prepare(items, schema) {
  let entries = prepared.get(items);
  if (entries) return entries;
  entries = items.map((item) => {
    const fv = {};
    for (const { key } of schema.facets) {
      const v = item[key];
      fv[key] = v == null || v === '' ? null : String(v).toLowerCase();
    }
    return { item, fv, inStock: isInStock(item), words: schema.words(item) };
  });
  prepared.set(items, entries);
  return entries;
}

function matchesTokens(tokens, wordList) {
  return tokens.every((t) => wordList.some((w) => w.startsWith(t)));
}

function compile(query, schema) {
  const extracted = schema.extract?.(query.q) ?? { test: () => true, rest: query.q };
  const tokens = words(extracted.rest);
  const filters = {};
  for (const { key } of schema.facets) {
    const values = query.filters?.[key];
    if (values?.length) filters[key] = new Set(values.map((v) => String(v).toLowerCase()));
  }
  const priceMin = query.priceMin ?? null;
  const priceMax = query.priceMax ?? null;

  const base = (e) => extracted.test(e.item) && matchesTokens(tokens, e.words);

  // Returns the ids of the constraints this entry fails, stopping at two:
  // an entry failing two or more contributes to no count.
  const failing = (e) => {
    const failed = [];
    for (const key in filters) {
      if (!filters[key].has(e.fv[key])) {
        failed.push(key);
        if (failed.length > 1) return failed;
      }
    }
    if ((priceMin != null && e.item.price < priceMin) || (priceMax != null && e.item.price > priceMax)) failed.push('price');
    if (failed.length > 1) return failed;
    if (query.inStock && !e.inStock) failed.push('inStock');
    if (failed.length > 1) return failed;
    if (query.runFlat && !e.item.runFlat) failed.push('runFlat');
    return failed;
  };

  return { base, failing, filters };
}

/**
 * Runs a query. Values within a facet are OR-ed, facets are AND-ed, and each facet's
 * counts are computed with every other constraint applied.
 */
export function search(items, query = emptyQuery(), kind = 'tyre') {
  const schema = SCHEMAS[kind];
  const entries = prepare(items, schema);
  const { base, failing, filters } = compile(query, schema);

  const counts = Object.fromEntries(schema.facets.map((f) => [f.key, new Map()]));
  const matched = [];
  let inStockCount = 0;
  let runFlatCount = 0;
  let priceLow = Infinity;
  let priceHigh = -Infinity;

  const bump = (key, e) => {
    if (e.fv[key] == null) return;
    const slot = counts[key].get(e.fv[key]);
    if (slot) slot.count++;
    else counts[key].set(e.fv[key], { value: e.item[key], count: 1 });
  };

  for (const e of entries) {
    if (!base(e)) continue;
    const failed = failing(e);
    if (failed.length > 1) continue;
    const only = failed[0];
    if (only === undefined) {
      matched.push(e.item);
      for (const { key } of schema.facets) bump(key, e);
    } else if (only in counts) {
      bump(only, e);
    }
    if (only === undefined || only === 'inStock') inStockCount += e.inStock ? 1 : 0;
    if (only === undefined || only === 'runFlat') runFlatCount += e.item.runFlat ? 1 : 0;
    if (only === undefined || only === 'price') {
      priceLow = Math.min(priceLow, e.item.price);
      priceHigh = Math.max(priceHigh, e.item.price);
    }
  }

  const facets = {};
  for (const facet of schema.facets) {
    const selected = filters[facet.key] ?? new Set();
    const values = [...counts[facet.key].entries()].map(([id, { value, count }]) => ({
      value,
      count,
      selected: selected.has(id),
    }));
    // Keep selected values visible even when the other filters leave them with no results.
    for (const id of selected) {
      if (!counts[facet.key].has(id)) {
        const original = query.filters[facet.key].find((v) => String(v).toLowerCase() === id);
        values.push({ value: facet.numeric ? Number(original) : original, count: 0, selected: true });
      }
    }
    values.sort((a, b) => (facet.numeric ? a.value - b.value : collator.compare(String(a.value), String(b.value))));
    facets[facet.key] = values;
  }

  matched.sort(schema.comparators[query.sort] ?? schema.comparators[schema.defaultSort]);

  return {
    total: matched.length,
    items: matched,
    facets,
    inStockCount,
    runFlatCount,
    priceRange: priceLow === Infinity ? null : { min: priceLow, max: priceHigh },
  };
}

/**
 * Autocomplete suggestions for a text fragment, counted under the query's active filters.
 * Each suggestion carries the `filters` to merge into the query when it is chosen.
 */
export function suggest(items, text, query = emptyQuery(), limit = 10, kind = 'tyre') {
  const schema = SCHEMAS[kind];
  const tokens = words(String(text ?? '').replace(/zr(?=\s?\d)/gi, 'r'));
  if (!tokens.length) return [];
  const entries = prepare(items, schema);
  const { failing, filters } = compile({ ...query, q: '' }, schema);

  const buckets = schema.suggestions.map(() => new Map());
  const add = (bucket, id, make) => {
    const slot = bucket.get(id);
    if (slot) slot.count++;
    else bucket.set(id, { ...make(), count: 1 });
  };

  for (const e of entries) {
    const failed = failing(e);
    if (failed.length > 1) continue;
    const only = failed[0];
    const { item, fv } = e;
    schema.suggestions.forEach((def, i) => {
      if (def.facet) {
        // A facet's own values are suggested as additions to that facet (OR), so the entry may fail it.
        const key = def.facet;
        if (fv[key] == null || (only !== undefined && only !== key) || filters[key]?.has(fv[key])) return;
        add(buckets[i], fv[key], () => ({
          value: item[key],
          label: `${item[key]}${def.suffix ?? ''}`,
          words: [...words(item[key]), ...(def.extraWords?.(item[key]) ?? [])],
          filters: { [key]: [...(query.filters?.[key] ?? []), item[key]] },
        }));
      } else if (only === undefined && !(def.unless && filters[def.unless])) {
        const made = def.make(item);
        add(buckets[i], made.id, () => ({ ...made, mustMatch: def.mustMatch?.(item) }));
      }
    });
  }

  const out = [];
  schema.suggestions.forEach((def, i) => {
    const hits = [...buckets[i].values()]
      .filter((c) => matchesTokens(tokens, c.words))
      .filter((c) => !c.mustMatch || tokens.some((t) => c.mustMatch.some((w) => w.startsWith(t))))
      .sort((a, b) => b.count - a.count || collator.compare(a.label, b.label))
      .slice(0, def.limit);
    for (const { words: _w, mustMatch: _m, id: _id, ...hit } of hits) out.push({ kind: def.kind, kindLabel: def.label, ...hit });
  });
  return out.slice(0, limit);
}
