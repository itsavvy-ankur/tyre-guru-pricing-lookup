// Tyre search engine shared by the browser and the server.
// Dependency-free ES module: the browser loads it as-is, the server imports the same file.

export const FACETS = [
  { key: 'brand', label: 'Brand' },
  { key: 'width', label: 'Width', numeric: true },
  { key: 'aspect', label: 'Profile', numeric: true },
  { key: 'rim', label: 'Rim size', numeric: true },
  { key: 'type', label: 'Tyre type' },
  { key: 'vehicleType', label: 'Vehicle' },
  { key: 'speedRating', label: 'Speed rating' },
  // Not shown as a facet panel; set by choosing a model suggestion.
  { key: 'model', label: 'Model', hidden: true },
];

export const SORTS = {
  'price-asc': 'Price: low to high',
  'price-desc': 'Price: high to low',
  brand: 'Brand A to Z',
};

export const DEFAULT_SORT = 'price-asc';

const FACET_KEYS = FACETS.map((f) => f.key);

export function emptyQuery() {
  return { q: '', filters: {}, priceMin: null, priceMax: null, inStock: false, runFlat: false, sort: DEFAULT_SORT };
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

export function formatSize(item) {
  return item.aspect ? `${item.width}/${item.aspect} R${item.rim}` : `${item.width} R${item.rim}`;
}

export function formatService(item) {
  return `${item.loadIndex ?? ''}${item.speedRating ?? ''}`;
}

export function discountPercent(item) {
  if (!item.mrp || item.mrp <= item.price) return 0;
  return Math.round(((item.mrp - item.price) / item.mrp) * 100);
}

function isInStock(item) {
  return item.inStock ?? (item.stock ?? 0) > 0;
}

function words(text) {
  return String(text ?? '')
    .toLowerCase()
    .split(/[^a-z0-9.]+/)
    .filter(Boolean);
}

function sizeWords(width, aspect, rim) {
  const a = aspect ?? '';
  return [`${width}`, `${a}`, `${rim}`, `r${rim}`, `${width}${a}${rim}`, `${width}${a}r${rim}`, `${a}r${rim}`].filter(Boolean);
}

function tokenize(text) {
  return words(String(text ?? '').replace(/zr(?=\s?\d)/gi, 'r'));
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

const prepared = new WeakMap();

function prepare(items) {
  let entries = prepared.get(items);
  if (entries) return entries;
  entries = items.map((item) => {
    const fv = {};
    for (const key of FACET_KEYS) {
      const v = item[key];
      fv[key] = v == null || v === '' ? null : String(v).toLowerCase();
    }
    return {
      item,
      fv,
      inStock: isInStock(item),
      words: [
        ...words(item.brand),
        ...words(item.model),
        ...words(item.type),
        ...words(item.vehicleType),
        ...words(item.sku),
        ...words(item.speedRating),
        ...words(formatService(item)),
        ...sizeWords(item.width, item.aspect, item.rim),
      ],
    };
  });
  prepared.set(items, entries);
  return entries;
}

function matchesTokens(tokens, wordList) {
  return tokens.every((t) => wordList.some((w) => w.startsWith(t)));
}

function compile(query) {
  const { size, rest } = extractSize(query.q);
  const tokens = tokenize(rest);
  const filters = {};
  for (const key of FACET_KEYS) {
    const values = query.filters?.[key];
    if (values?.length) filters[key] = new Set(values.map((v) => String(v).toLowerCase()));
  }
  const priceMin = query.priceMin ?? null;
  const priceMax = query.priceMax ?? null;

  const base = (e) =>
    (size.width == null || e.item.width === size.width) &&
    (size.aspect == null || e.item.aspect === size.aspect) &&
    (size.rim == null || e.item.rim === size.rim) &&
    matchesTokens(tokens, e.words);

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

const collator = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });

function compareBrand(a, b) {
  return (
    collator.compare(a.brand, b.brand) ||
    collator.compare(a.model, b.model) ||
    a.width - b.width ||
    (a.aspect ?? 0) - (b.aspect ?? 0) ||
    a.rim - b.rim
  );
}

const COMPARATORS = {
  'price-asc': (a, b) => a.price - b.price || compareBrand(a, b),
  'price-desc': (a, b) => b.price - a.price || compareBrand(a, b),
  brand: compareBrand,
};

/**
 * Runs a query. Values within a facet are OR-ed, facets are AND-ed, and each facet's
 * counts are computed with every other constraint applied.
 */
export function search(items, query = emptyQuery()) {
  const entries = prepare(items);
  const { base, failing, filters } = compile(query);

  const counts = Object.fromEntries(FACET_KEYS.map((k) => [k, new Map()]));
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
      for (const key of FACET_KEYS) bump(key, e);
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
  for (const facet of FACETS) {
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

  matched.sort(COMPARATORS[query.sort] ?? COMPARATORS[DEFAULT_SORT]);

  return {
    total: matched.length,
    items: matched,
    facets,
    inStockCount,
    runFlatCount,
    priceRange: priceLow === Infinity ? null : { min: priceLow, max: priceHigh },
  };
}

const SUGGEST_KINDS = [
  { kind: 'brand', label: 'Brand', limit: 4 },
  { kind: 'size', label: 'Size', limit: 5 },
  { kind: 'model', label: 'Model', limit: 4 },
  { kind: 'type', label: 'Tyre type', limit: 3 },
  { kind: 'vehicleType', label: 'Vehicle', limit: 3 },
];

/**
 * Autocomplete suggestions for a text fragment, counted under the query's active filters.
 * Each suggestion carries the `filters` to merge into the query when it is chosen.
 */
export function suggest(items, text, query = emptyQuery(), limit = 10) {
  const tokens = tokenize(text);
  if (!tokens.length) return [];
  const entries = prepare(items);
  const { failing, filters } = compile({ ...query, q: '' });

  const buckets = Object.fromEntries(SUGGEST_KINDS.map((k) => [k.kind, new Map()]));
  const add = (kind, id, make) => {
    const slot = buckets[kind].get(id);
    if (slot) slot.count++;
    else buckets[kind].set(id, { ...make(), count: 1 });
  };

  for (const e of entries) {
    const failed = failing(e);
    if (failed.length > 1) continue;
    const only = failed[0];
    const { item, fv } = e;
    // A facet's own values are suggested as additions to that facet (OR), so the entry may fail it.
    for (const kind of ['brand', 'type', 'vehicleType']) {
      if (fv[kind] == null || (only !== undefined && only !== kind)) continue;
      if (filters[kind]?.has(fv[kind])) continue;
      add(kind, fv[kind], () => ({
        value: item[kind],
        label: String(item[kind]),
        words: words(item[kind]),
        filters: { [kind]: [...(query.filters?.[kind] ?? []), item[kind]] },
      }));
    }
    if (only !== undefined) continue;
    const size = formatSize(item);
    add('size', size, () => ({
      value: size,
      label: size,
      words: sizeWords(item.width, item.aspect, item.rim),
      filters: { width: [item.width], aspect: item.aspect ? [item.aspect] : [], rim: [item.rim] },
    }));
    if (!filters.model) {
      add('model', `${fv.brand}|${fv.model}`, () => ({
        value: item.model,
        label: `${item.brand} ${item.model}`,
        words: [...words(item.brand), ...words(item.model)],
        filters: { brand: [item.brand], model: [item.model] },
      }));
    }
  }

  const out = [];
  for (const { kind, label, limit: perKind } of SUGGEST_KINDS) {
    const hits = [...buckets[kind].values()]
      .filter((c) => matchesTokens(tokens, c.words))
      // A model only matched through its brand name is noise next to the brand suggestion.
      .filter((c) => kind !== 'model' || tokens.some((t) => words(c.value).some((w) => w.startsWith(t))))
      .sort((a, b) => b.count - a.count || collator.compare(a.label, b.label))
      .slice(0, perKind);
    for (const { words: _w, ...hit } of hits) out.push({ kind, kindLabel: label, ...hit });
  }
  return out.slice(0, limit);
}
