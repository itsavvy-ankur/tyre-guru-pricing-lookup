// Customer finder for tyres, alloy wheels and services. Downloads the public catalogue once and
// searches it locally, so every tap responds instantly and the kiosk keeps working through network drops.

import {
  SCHEMAS, discountPercent, emptyQuery, formatService, formatSize, formatWheelSize, isEmptyQuery, search, suggest,
} from './shared/search.js';

const params = new URLSearchParams(location.search);
const KIOSK = params.has('kiosk') && params.get('kiosk') !== '0';
const IDLE_MS = Math.min(Math.max(Number(params.get('idle')) || 90, 10), 3600) * 1000;
const REFRESH_MS = 2 * 60_000;
const PAGE_SIZE = 24;
const CACHE_KEY = 'tyreguru.catalogue.v2';

const $ = (id) => document.getElementById(id);
const el = {
  q: $('q'), qClear: $('q-clear'), suggestions: $('suggestions'), form: $('search-form'), home: $('home'), tabs: $('tabs'),
  filters: $('filters'), filtersOpen: $('filters-open'), filtersClose: $('filters-close'), filtersApply: $('filters-apply'),
  filtersBadge: $('filters-badge'), facets: $('facets'), count: $('count'), sort: $('sort'), chips: $('chips'),
  grid: $('grid'), modes: $('modes'), pricegrid: $('pricegrid'), pgRims: $('pg-rims'), pgTypes: $('pg-types'),
  pgSummary: $('pg-summary'), pgTable: $('pg-table'), empty: $('empty'), emptyTitle: $('empty-title'), emptyClear: $('empty-clear'), more: $('more'), notice: $('notice'),
  priceNote: $('price-note'), updated: $('updated'), detail: $('detail'), topbar: document.querySelector('.topbar'),
};

// ---- The three catalogues ----------------------------------------------------

const SIZE_HINT = ['Read it off your tyre sidewall: ', ['205'], ' / ', ['55'], ' R', ['16'], ' is width / profile / rim.'];
const PCD_HINT = ['Number of bolts x the circle they sit on, e.g. ', ['5x114.3'], '. Not sure? Our staff can check your car.'];

const VIEWS = {
  tyre: {
    label: 'Tyres',
    noun: 'tyre',
    source: 'items',
    placeholder: 'Search brand, model or size, e.g. 205/55 R16',
    priceBuckets: true,
    groups: [
      { id: 'size', title: 'Tyre size', open: true, facets: ['width', 'aspect', 'rim'], hint: SIZE_HINT, subLabels: { width: 'Width (mm)', aspect: 'Profile', rim: 'Rim (inches)' } },
      { id: 'brand', title: 'Brand', open: true, facets: ['brand'] },
      { id: 'type', title: 'Tyre type', open: true, facets: ['type'] },
      { id: 'vehicleType', title: 'Vehicle', open: true, facets: ['vehicleType'] },
      { id: 'price', title: 'Price per tyre', open: true },
      { id: 'more', title: 'More options', open: true },
      { id: 'speedRating', title: 'Speed rating', open: false, facets: ['speedRating'] },
    ],
    card: tyreCard,
    open: openTyre,
    // Tyres open as a price grid (sizes down the side, brands across the top); "List" shows cards.
    defaultMode: 'grid',
    priceGrid: {
      bars: [['rim', 'Rim size', 'All sizes', (v) => `${v}"`], ['type', 'Tyre type', 'All types', String]],
      group: (t) => t.rim,
      groupLabel: (rim) => `${rim}-inch`,
      rowKey: (t) => `${t.rim}|${t.width}|${t.aspect ?? ''}`,
      rowLabel: formatSize,
      rowOrder: (t) => [t.rim, t.width, t.aspect ?? 0],
      setOf: 4,
      describe: (t) => [tyreTags(t), h('div', { class: 'tags' }, h('span', { class: 'tag' }, formatService(t)), stockLabel(t))],
    },
  },
  alloy: {
    label: 'Alloy wheels',
    noun: 'alloy wheel',
    source: 'alloys',
    placeholder: 'Search brand, design or size, e.g. 17 inch 5x114.3',
    priceBuckets: true,
    groups: [
      { id: 'diameter', title: 'Wheel size', open: true, facets: ['diameter'] },
      { id: 'pcd', title: 'Bolt pattern (PCD)', open: true, facets: ['pcd'], hint: PCD_HINT },
      { id: 'brand', title: 'Brand', open: true, facets: ['brand'] },
      { id: 'finish', title: 'Finish', open: true, facets: ['finish'] },
      { id: 'price', title: 'Price per wheel', open: true },
      { id: 'more', title: 'More options', open: true },
      { id: 'width', title: 'Wheel width', open: false, facets: ['width'] },
    ],
    card: alloyCard,
    open: openAlloy,
    defaultMode: 'grid',
    priceGrid: {
      bars: [['diameter', 'Wheel size', 'All sizes', (v) => `${v}"`], ['pcd', 'Bolt pattern', 'All patterns', String]],
      group: (a) => a.diameter,
      groupLabel: (d) => `${d}-inch`,
      rowKey: (a) => `${a.diameter}|${a.width ?? ''}`,
      rowLabel: formatWheelSize,
      rowOrder: (a) => [a.diameter, a.width ?? 0],
      setOf: 4,
      unit: 'wheel',
      describe: (a) => [alloyTags(a), h('div', { class: 'tags' }, a.offset != null && h('span', { class: 'tag' }, `ET${a.offset}`), stockLabel(a))],
    },
  },
  service: {
    label: 'Services',
    noun: 'service',
    source: 'services',
    placeholder: 'Search services, e.g. alignment or puncture',
    priceBuckets: false,
    groups: [{ id: 'category', title: 'Service type', open: true, facets: ['category'] }],
    card: serviceCard,
  },
};

const freshTab = (kind) => ({ query: emptyQuery(kind), priceBucket: null, buckets: [], shown: PAGE_SIZE, mode: VIEWS[kind].defaultMode ?? 'list' });

const state = {
  catalogue: { items: [], alloys: [], services: [] },
  display: { currency: 'INR', locale: 'en-IN', priceNote: '', showroom: '' },
  updatedAt: null,
  app: null,
  etag: null,
  loaded: false,
  offline: false,
  reloadPending: false,
  signInNeeded: false,
  view: 'tyre',
  tabs: Object.fromEntries(Object.keys(VIEWS).map((kind) => [kind, freshTab(kind)])),
  suggestions: [],
  activeSuggestion: -1,
};

const view = () => VIEWS[state.view];
const tab = () => state.tabs[state.view];
const itemsOf = (kind) => state.catalogue[VIEWS[kind].source] ?? [];
const facetOf = (key) => SCHEMAS[state.view].facets.find((f) => f.key === key);
const showValue = (facet, value) => facet.format?.(value) ?? String(value);

// ---- Small DOM helpers (textContent only, never innerHTML with data) ------

function h(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value == null || value === false) continue;
    if (key === 'class') node.className = value;
    else if (key === 'onclick') node.addEventListener('click', value);
    else if (key in node && key !== 'list') node[key] = value;
    else node.setAttribute(key, value === true ? '' : value);
  }
  for (const child of children.flat()) {
    if (child == null || child === false) continue;
    node.append(child.nodeType ? child : document.createTextNode(String(child)));
  }
  return node;
}

function icon(path) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  p.setAttribute('d', path);
  p.setAttribute('stroke', 'currentColor');
  p.setAttribute('stroke-width', '2.2');
  p.setAttribute('stroke-linecap', 'round');
  p.setAttribute('fill', 'none');
  svg.append(p);
  return svg;
}
const CROSS = 'M6 6l12 12M18 6 6 18';

let moneyFormat;
function money(amount) {
  moneyFormat ??= new Intl.NumberFormat(state.display.locale, { style: 'currency', currency: state.display.currency, maximumFractionDigits: 0 });
  return moneyFormat.format(amount);
}
const number = (n) => n.toLocaleString(state.display.locale);
const plural = (n, word) => `${number(n)} ${word}${n === 1 ? '' : 's'}`;

// ---- Catalogue loading -----------------------------------------------------

function adoptCatalogue(data, etag) {
  const appChanged = state.app && data.app && data.app !== state.app;
  Object.assign(state, {
    catalogue: { items: data.items ?? [], alloys: data.alloys ?? [], services: data.services ?? [] },
    display: data.display, updatedAt: data.updatedAt, app: state.app ?? data.app, etag, loaded: true,
  });
  moneyFormat = null;
  for (const kind of Object.keys(VIEWS)) {
    const t = state.tabs[kind];
    t.buckets = VIEWS[kind].priceBuckets ? priceBuckets(itemsOf(kind)) : [];
    if (t.priceBucket != null && !t.buckets[t.priceBucket]) t.priceBucket = null;
  }
  // A catalogue that has been emptied (say, all alloys removed) loses its tab.
  if (state.view !== 'tyre' && !itemsOf(state.view).length) state.view = 'tyre';
  if (appChanged) state.reloadPending = true;
}

function loadCached() {
  try {
    const cached = JSON.parse(localStorage.getItem(CACHE_KEY));
    if (cached?.data?.items) adoptCatalogue(cached.data, cached.etag);
  } catch {
    // Unreadable cache: carry on and fetch.
  }
}

async function refreshCatalogue() {
  try {
    const res = await fetch('/api/catalogue', {
      // The marker header lets a sign-in proxy answer 401 rather than redirect; "manual" exposes a redirect if it does anyway.
      headers: { 'X-Requested-With': 'XMLHttpRequest', ...(state.etag ? { 'If-None-Match': state.etag } : {}) },
      cache: 'no-store',
      redirect: 'manual',
    });
    state.signInNeeded = res.status === 401 || res.type === 'opaqueredirect';
    // The service worker answers page loads from its cache. Drop that copy so the next load,
    // automatic or by hand, goes through Google sign-in and renews it.
    if (state.signInNeeded) clearShellCache();
    if (state.signInNeeded) {
      // Keep showing the prices we have; a reload sends the browser through Google sign-in again.
    } else if (res.status === 200) {
      const data = await res.json();
      const etag = res.headers.get('ETag');
      adoptCatalogue(data, etag);
      try {
        localStorage.setItem(CACHE_KEY, JSON.stringify({ etag, data }));
      } catch {
        // Storage full or unavailable: the app still works, it just cannot start offline.
      }
    } else if (res.status !== 304) {
      throw new Error(`Unexpected status ${res.status}`);
    }
    state.offline = false;
  } catch {
    state.offline = true;
  }
  render();
  maybeReload();
}

// ---- Price buckets ---------------------------------------------------------

function niceRound(value) {
  const step = 10 ** Math.floor(Math.log10(value)) / 2;
  return Math.round(value / step) * step;
}

/** Splits a catalogue's price spread into up to four touch-friendly ranges. */
function priceBuckets(items) {
  if (items.length < 8) return [];
  const prices = items.map((t) => t.price).sort((a, b) => a - b);
  const cuts = [...new Set([0.25, 0.5, 0.75].map((p) => niceRound(prices[Math.floor(p * prices.length)])))]
    .filter((c) => c > prices[0] && c <= prices.at(-1));
  if (!cuts.length) return [];
  const edges = [null, ...cuts, null];
  return edges.slice(0, -1).map((min, i) => {
    const max = edges[i + 1];
    const label = min == null ? `Under ${money(max)}` : max == null ? `${money(min)} and above` : `${money(min)} to ${money(max)}`;
    // Upper bounds are exclusive so a price on a boundary lands in exactly one range.
    return { min, max: max == null ? null : max - 0.01, label };
  });
}

function effectiveQuery() {
  const t = tab();
  const bucket = t.buckets[t.priceBucket];
  return { ...t.query, priceMin: bucket?.min ?? null, priceMax: bucket?.max ?? null };
}

// ---- State changes ---------------------------------------------------------

function update(change) {
  change?.();
  tab().shown = PAGE_SIZE;
  render();
}

function toggleFilter(key, value) {
  update(() => {
    const { query } = tab();
    const current = query.filters[key] ?? [];
    const exists = current.some((v) => String(v) === String(value));
    query.filters = { ...query.filters, [key]: exists ? current.filter((v) => String(v) !== String(value)) : [...current, value] };
  });
}

function closeOverlays() {
  closeSuggestions();
  if (el.detail.open) el.detail.close();
  setFiltersOpen(false);
}

/** Clears the current catalogue's search, or everything (and back to tyres) with all=true. */
function reset({ all = false } = {}) {
  for (const kind of all ? Object.keys(VIEWS) : [state.view]) {
    // Clearing filters keeps the chosen view; starting again (logo, kiosk idle) restores the default.
    const mode = all ? undefined : state.tabs[kind].mode;
    state.tabs[kind] = { ...freshTab(kind), buckets: state.tabs[kind].buckets, ...(mode && { mode }) };
  }
  if (all) state.view = 'tyre';
  el.q.value = '';
  closeOverlays();
  render();
  window.scrollTo({ top: 0 });
  el.facets.scrollTop = 0;
}

function switchView(kind) {
  if (kind === state.view) return;
  state.view = kind;
  el.q.value = tab().query.q;
  closeOverlays();
  render();
  window.scrollTo({ top: 0 });
  el.facets.scrollTop = 0;
}

const tabPristine = (kind) => {
  const t = state.tabs[kind];
  return isEmptyQuery(t.query) && t.priceBucket == null && t.query.sort === SCHEMAS[kind].defaultSort && t.mode === (VIEWS[kind].defaultMode ?? 'list');
};

function isPristine() {
  return state.view === 'tyre' && Object.keys(VIEWS).every(tabPristine) && !el.detail.open && window.scrollY < 40;
}

// ---- Rendering: tabs and filters -------------------------------------------

function renderTabs() {
  const kinds = Object.keys(VIEWS).filter((kind) => kind === 'tyre' || itemsOf(kind).length);
  // With only tyres on offer there is nothing to switch between.
  el.tabs.replaceChildren(...(kinds.length < 2 ? [] : kinds.map((kind) =>
    h('button', { type: 'button', class: 'tab', role: 'tab', 'aria-selected': String(kind === state.view), onclick: () => switchView(kind) },
      VIEWS[kind].label, h('small', {}, number(itemsOf(kind).length))))));
}

let groupNodes = new Map();
let groupsFor = null;

function option(label, count, pressed, onclick, { unavailable = false, name = label } = {}) {
  return h('button', {
    type: 'button', class: `option${unavailable ? ' unavailable' : ''}`, 'aria-pressed': String(pressed),
    'aria-label': `${name}, ${plural(count, view().noun)}`, onclick,
  }, label, h('small', {}, number(count)));
}

function renderFacets(result) {
  const t = tab();
  const items = itemsOf(state.view);
  if (groupsFor !== state.view) {
    // Each catalogue has its own filter groups; keep their open/closed state only within a catalogue.
    groupNodes = new Map();
    groupsFor = state.view;
    el.facets.replaceChildren();
  }
  // Bucket counts need the results as they would be without the price filter.
  const withoutPrice = t.buckets.length ? search(items, { ...t.query, priceMin: null, priceMax: null }, state.view).items : [];

  for (const group of view().groups) {
    let node = groupNodes.get(group.id);
    if (!node) {
      node = { details: h('details', { class: 'facet', open: group.open }, h('summary', {}, group.title)), body: h('div', {}) };
      node.details.append(node.body);
      groupNodes.set(group.id, node);
      el.facets.append(node.details);
    }
    const content = [];
    let hasOptions = false;

    if (group.facets) {
      if (group.hint) content.push(h('p', { class: 'facet-hint' }, group.hint.map((part) => (Array.isArray(part) ? h('b', {}, part[0]) : part))));
      for (const key of group.facets) {
        const values = result.facets[key];
        if (!values.length) continue;
        const facet = facetOf(key);
        hasOptions = true;
        if (group.subLabels) content.push(h('h3', { class: 'facet-sub' }, group.subLabels[key]));
        content.push(h('div', { class: 'options', role: 'group', 'aria-label': facet.label },
          values.map((v) => option(showValue(facet, v.value), v.count, v.selected, () => toggleFilter(key, v.value), {
            unavailable: v.count === 0, name: `${facet.label} ${v.value}`,
          }))));
      }
    } else if (group.id === 'price') {
      const options = t.buckets.map((bucket, i) => {
        const count = withoutPrice.filter((r) => (bucket.min == null || r.price >= bucket.min) && (bucket.max == null || r.price <= bucket.max)).length;
        const selected = t.priceBucket === i;
        if (!count && !selected) return null;
        return option(bucket.label, count, selected, () => update(() => (t.priceBucket = selected ? null : i)), { unavailable: !count });
      }).filter(Boolean);
      hasOptions = options.length > 0;
      if (hasOptions) content.push(h('div', { class: 'options', role: 'group', 'aria-label': group.title }, options));
    } else if (group.id === 'more') {
      const options = [];
      if (result.inStockCount || t.query.inStock) {
        options.push(option('In stock only', result.inStockCount, t.query.inStock, () => update(() => (t.query.inStock = !t.query.inStock))));
      }
      if (result.runFlatCount || t.query.runFlat) {
        options.push(option('Run-flat only', result.runFlatCount, t.query.runFlat, () => update(() => (t.query.runFlat = !t.query.runFlat))));
      }
      hasOptions = options.length > 0;
      if (hasOptions) content.push(h('div', { class: 'options' }, options));
    }

    node.details.hidden = !hasOptions;
    node.body.replaceChildren(...content);
  }
}

function activeFilterChips() {
  const t = tab();
  const chips = [];
  const { filters } = t.query;
  const chip = (label, kind, remove) =>
    h('button', { type: 'button', class: 'chip', 'aria-label': `Remove filter ${kind} ${label}`, onclick: () => update(remove) }, h('small', {}, kind), label, icon(CROSS));

  // A complete single tyre size reads better as one chip than as three.
  const single = (key) => (filters[key]?.length === 1 ? filters[key][0] : null);
  const [w, a, r] = [single('width'), single('aspect'), single('rim')];
  const combined = state.view === 'tyre' && w != null && a != null && r != null;
  if (combined && t.mode !== 'grid') chips.push(chip(`${w}/${a} R${r}`, 'Size', () => (t.query.filters = { ...filters, width: [], aspect: [], rim: [] })));

  // In the price grid the rim/type (or wheel size/bolt pattern) buttons already show those choices.
  const shownByGrid = t.mode === 'grid' && view().priceGrid ? view().priceGrid.bars.map(([key]) => key) : [];
  for (const facet of SCHEMAS[state.view].facets) {
    if (combined && ['width', 'aspect', 'rim'].includes(facet.key)) continue;
    if (shownByGrid.includes(facet.key)) continue;
    for (const value of filters[facet.key] ?? []) {
      chips.push(chip(showValue(facet, value), facet.label, () => (t.query.filters = { ...filters, [facet.key]: filters[facet.key].filter((v) => v !== value) })));
    }
  }
  if (t.priceBucket != null) chips.push(chip(t.buckets[t.priceBucket].label, 'Price', () => (t.priceBucket = null)));
  if (t.query.inStock) chips.push(chip('In stock', 'Only', () => (t.query.inStock = false)));
  if (t.query.runFlat) chips.push(chip('Run-flat', 'Only', () => (t.query.runFlat = false)));
  return chips;
}

// ---- Rendering: cards ------------------------------------------------------

function stockLabel(item) {
  return h('span', { class: `stock ${item.inStock ? 'in' : 'order'}` }, item.inStock ? 'In stock' : 'On order');
}

function priceRow(item, per) {
  const off = discountPercent(item);
  return h('div', { class: 'card-price' },
    h('span', { class: 'price' }, money(item.price)),
    off > 0 && h('span', { class: 'mrp' }, money(item.mrp)),
    off > 0 && h('span', { class: 'off' }, `${off}% off`),
    h('span', { class: 'per' }, per));
}

function tyreTags(tyre) {
  return h('div', { class: 'tags' },
    tyre.type && h('span', { class: 'tag' }, tyre.type),
    tyre.vehicleType && h('span', { class: 'tag' }, tyre.vehicleType),
    tyre.runFlat && h('span', { class: 'tag runflat' }, 'Run-flat'));
}

function tyreCard(tyre) {
  return h('button', { type: 'button', class: 'card', onclick: () => openTyre(tyre) },
    h('div', { class: 'card-top' }, h('span', { class: 'card-brand' }, tyre.brand), stockLabel(tyre)),
    h('span', { class: 'card-model' }, tyre.model),
    h('span', { class: 'card-size' }, formatSize(tyre), h('span', {}, formatService(tyre))),
    tyreTags(tyre),
    priceRow(tyre, 'per tyre'));
}

function alloyTags(alloy) {
  return h('div', { class: 'tags' },
    alloy.pcd && h('span', { class: 'tag' }, `PCD ${alloy.pcd}`),
    alloy.finish && h('span', { class: 'tag' }, alloy.finish));
}

function alloyCard(alloy) {
  return h('button', { type: 'button', class: 'card', onclick: () => openAlloy(alloy) },
    h('div', { class: 'card-top' }, h('span', { class: 'card-brand' }, alloy.brand), stockLabel(alloy)),
    h('span', { class: 'card-model' }, alloy.model),
    h('span', { class: 'card-size' }, formatWheelSize(alloy)),
    alloyTags(alloy),
    priceRow(alloy, 'per wheel'));
}

function serviceCard(service) {
  const free = service.price === 0;
  return h('article', { class: 'card static' },
    h('div', { class: 'card-top' },
      h('span', { class: 'card-brand' }, service.category),
      service.duration && h('span', { class: 'tag' }, `About ${service.duration} min`)),
    h('h2', { class: 'card-model' }, service.name),
    service.description && h('p', { class: 'card-text' }, service.description),
    h('div', { class: 'card-price' },
      service.priceFrom && !free && h('span', { class: 'price-from' }, 'From'),
      h('span', { class: `price${free ? ' free' : ''}` }, free ? 'Free' : money(service.price)),
      service.unit && h('span', { class: 'per' }, service.unit)));
}

// ---- Rendering: page -------------------------------------------------------

function render() {
  renderTabs();
  el.q.placeholder = view().placeholder;
  el.q.setAttribute('aria-label', `Search ${view().label.toLowerCase()}`);
  if (!state.loaded) {
    el.count.textContent = state.offline ? 'Prices are unavailable right now' : state.signInNeeded ? 'Please sign in again' : 'Loading…';
    showNotice(state.offline ? 'We could not reach the price list. Please ask our staff, or try again shortly.' : null);
    return;
  }
  const t = tab();
  const { noun } = view();
  const items = itemsOf(state.view);
  const result = search(items, effectiveQuery(), state.view);

  renderFacets(result);
  const sorts = SCHEMAS[state.view].sorts;
  el.sort.replaceChildren(...Object.entries(sorts).map(([value, label]) => h('option', { value, selected: value === t.query.sort }, label)));

  const chips = activeFilterChips();
  if (chips.length || t.query.q.trim()) chips.push(h('button', { type: 'button', class: 'chip clear', onclick: () => reset() }, 'Clear all'));
  el.chips.replaceChildren(...chips);
  const filterCount = chips.length ? chips.length - 1 : 0;
  el.filtersBadge.hidden = filterCount === 0;
  el.filtersBadge.textContent = filterCount;
  // A catalogue with nothing to filter by (few services, one category) needs no filter panel.
  const hasFilters = [...groupNodes.values()].some((node) => !node.details.hidden);
  document.body.classList.toggle('no-filters', !hasFilters);

  el.count.textContent = items.length === 0 ? `No ${noun}s listed yet` : `${plural(result.total, noun)}${isEmptyQuery(effectiveQuery()) ? '' : ' found'}`;
  el.filtersApply.textContent = `Show ${plural(result.total, noun)}`;

  const modes = view().priceGrid ? [['grid', 'Price grid'], ['list', 'List']] : [];
  el.modes.hidden = !modes.length;
  el.modes.replaceChildren(...modes.map(([mode, label]) =>
    h('button', { type: 'button', class: 'option', 'aria-pressed': String(t.mode === mode), onclick: () => update(() => (t.mode = mode)) }, label)));
  const gridMode = modes.length > 0 && t.mode === 'grid';
  document.body.classList.toggle('grid-mode', gridMode);
  el.pricegrid.hidden = !gridMode || result.total === 0;
  el.grid.hidden = gridMode;
  if (gridMode) renderPriceGrid(result);
  else el.grid.replaceChildren(...result.items.slice(0, t.shown).map(view().card));

  el.empty.hidden = result.total > 0 || items.length === 0;
  el.emptyTitle.textContent = `No ${noun}s match`;
  el.more.hidden = gridMode || result.total <= t.shown;
  if (!el.more.hidden) el.more.textContent = `Show more ${noun}s (${number(result.total - t.shown)} more)`;
  el.qClear.hidden = el.q.value === '';

  el.priceNote.textContent = state.display.priceNote;
  const when = state.updatedAt ? new Date(state.updatedAt).toLocaleString(state.display.locale, { dateStyle: 'medium', timeStyle: 'short' }) : null;
  el.updated.textContent = when ? `Prices updated ${when}` : '';
  const stale = `Showing the last prices we received${when ? ` (${when})` : ''}; they may be out of date.`;
  showNotice(state.offline ? `Offline. ${stale}` : state.signInNeeded ? `Your sign-in has expired. ${stale} Reload the page to sign in again.` : null);
  if (state.display.showroom) document.title = `${view().label} | ${state.display.showroom}`;
}

// ---- Rendering: tyre price grid --------------------------------------------

/** Sets a facet to exactly one value, or clears it (value null). Used by the grid's single-choice buttons. */
function chooseOnly(key, value) {
  update(() => {
    const { query } = tab();
    query.filters = { ...query.filters, [key]: value == null ? [] : [value] };
  });
}

function pgBar(node, label, allLabel, key, values, format) {
  const chosen = tab().query.filters[key] ?? [];
  const facet = facetOf(key);
  node.replaceChildren(
    h('span', { class: 'pg-bar-label' }, label),
    h('button', { type: 'button', class: 'option', 'aria-pressed': String(chosen.length === 0), onclick: () => chooseOnly(key, null) }, allLabel),
    ...values.map((v) => h('button', {
      type: 'button', class: 'option', 'aria-pressed': String(chosen.length === 1 && v.selected),
      'aria-label': `${facet.label} ${v.value}, ${plural(v.count, 'tyre')}`, onclick: () => chooseOnly(key, v.value),
    }, format(v.value))));
}

/**
 * Rows are sizes, columns are brands, and each cell shows the cheapest matching item.
 * Works for any catalogue that defines `priceGrid` (tyres and alloy wheels).
 */
function renderPriceGrid(result) {
  const grid = view().priceGrid;
  const { noun } = view();
  const [first, second] = grid.bars;
  pgBar(el.pgRims, first[1], first[2], first[0], result.facets[first[0]], first[3]);
  pgBar(el.pgTypes, second[1], second[2], second[0], result.facets[second[0]], second[3]);

  const sizes = new Map();
  const brands = new Map();
  for (const item of result.items) {
    const key = grid.rowKey(item);
    if (!sizes.has(key)) sizes.set(key, { key, group: grid.group(item), order: grid.rowOrder(item), label: grid.rowLabel(item), cells: new Map(), count: 0 });
    const size = sizes.get(key);
    size.count++;
    if (!size.cells.has(item.brand)) size.cells.set(item.brand, []);
    size.cells.get(item.brand).push(item);
    brands.set(item.brand, (brands.get(item.brand) ?? 0) + 1);
  }
  const byOrder = (a, b) => a.order.reduce((d, v, i) => d || v - b.order[i], 0);
  const rows = [...sizes.values()].sort(byOrder);
  const columns = [...brands.keys()].sort((a, b) => a.localeCompare(b, 'en', { sensitivity: 'base' }));
  const grouped = new Set(rows.map((r) => r.group)).size > 1;

  el.pgSummary.textContent = `${plural(rows.length, 'size')} across ${plural(columns.length, 'brand')}. Prices are per ${noun}, for the cheapest model. Tap a price to see every model.`;
  el.pgSummary.hidden = false;

  const head = h('tr', {}, h('th', { class: 'pg-corner', scope: 'col' }, 'Size'),
    columns.map((brand) => h('th', { scope: 'col' }, h('span', { class: 'pg-brand' }, brand), h('span', { class: 'pg-sub' }, plural(brands.get(brand), grid.unit ?? noun)))));

  const body = [];
  let lastGroup = null;
  for (const row of rows) {
    if (grouped && row.group !== lastGroup) {
      body.push(h('tr', { class: 'pg-rim' }, h('th', { colspan: columns.length + 1, scope: 'colgroup' }, grid.groupLabel(row.group))));
      lastGroup = row.group;
    }
    const cheapestInRow = Math.min(...[...row.cells.values()].flat().map((item) => item.price));
    body.push(h('tr', {},
      h('th', { scope: 'row' }, h('span', { class: 'pg-size' }, row.label), h('span', { class: 'pg-sub' }, plural(row.count, 'model'))),
      columns.map((brand) => {
        const list = row.cells.get(brand);
        if (!list) return h('td', {}, h('span', { class: 'pg-none', 'aria-label': `No ${brand} in ${row.label}` }, '–'));
        list.sort((a, b) => a.price - b.price);
        const cheapest = list[0];
        const stocked = list.some((item) => item.inStock);
        return h('td', {}, h('button', {
          type: 'button',
          class: `pg-cell${cheapest.price === cheapestInRow ? ' best' : ''}`,
          'aria-label': `${brand} ${row.label}: ${list.length > 1 ? 'from ' : ''}${money(cheapest.price)}, ${plural(list.length, 'model')}${stocked ? ', in stock' : ', on order'}`,
          onclick: () => (list.length === 1 ? view().open(cheapest) : openSizeBrand(brand, row.label, list)),
        },
          h('span', { class: 'pg-from' }, list.length > 1 ? 'from' : ''),
          h('span', { class: 'pg-price' }, money(cheapest.price)),
          h('span', { class: 'pg-models' }, h('span', { class: `pg-dot${stocked ? '' : ' order'}` }), plural(list.length, 'model'))));
      })));
  }
  el.pgTable.replaceChildren(h('thead', {}, head), h('tbody', {}, body));
}

/** Every model one brand makes in one size; choosing one opens its full detail. */
function openSizeBrand(brand, sizeLabel, list) {
  const { priceGrid: grid, open } = view();
  el.detail.replaceChildren(h('div', { class: 'detail-body' },
    h('div', { class: 'detail-head' },
      h('div', {},
        h('span', { class: 'card-brand' }, brand),
        h('h2', { class: 'detail-title', id: 'detail-title' }, sizeLabel),
        h('p', { class: 'detail-size' }, `${plural(list.length, 'model')} in this size`)),
      h('button', { type: 'button', class: 'icon-button', 'aria-label': 'Close', onclick: () => el.detail.close() }, icon(CROSS))),
    h('div', { class: 'pg-list' }, list.map((item) => {
      const off = discountPercent(item);
      return h('button', { type: 'button', class: 'pg-row', onclick: () => open(item) },
        h('div', {}, h('div', { class: 'card-model' }, item.model), grid.describe(item)),
        h('div', { class: 'pg-row-right' },
          h('div', { class: 'price' }, money(item.price)),
          off > 0 && h('div', {}, h('span', { class: 'mrp' }, money(item.mrp)), ' ', h('span', { class: 'off' }, `${off}% off`)),
          h('div', { class: 'per' }, `Set of ${grid.setOf}: ${money(item.price * grid.setOf)}`)));
    })),
    h('p', { class: 'detail-note' }, state.display.priceNote),
    h('div', { class: 'detail-actions' }, h('button', { type: 'button', class: 'button primary', onclick: () => el.detail.close() }, 'Back to price grid'))));
  if (!el.detail.open) el.detail.showModal();
  el.detail.scrollTop = 0;
}

function showNotice(text) {
  el.notice.hidden = !text;
  el.notice.textContent = text ?? '';
}

// ---- Detail dialog ---------------------------------------------------------

function openDetail(item, { title, subtitle, tags, quantities, specs, note }) {
  const off = discountPercent(item);
  const saving = (n) => (off > 0 ? h('small', {}, `Save ${money((item.mrp - item.price) * n)}`) : null);
  const spec = ([label, value]) => (value == null || value === '' ? null : h('div', {}, h('dt', {}, label), h('dd', {}, value)));

  el.detail.replaceChildren(h('div', { class: 'detail-body' },
    h('div', { class: 'detail-head' },
      h('div', {},
        h('span', { class: 'card-brand' }, item.brand),
        h('h2', { class: 'detail-title', id: 'detail-title' }, title),
        h('p', { class: 'detail-size' }, subtitle)),
      h('button', { type: 'button', class: 'icon-button', 'aria-label': 'Close', onclick: () => el.detail.close() }, icon(CROSS))),
    h('div', { class: 'detail-meta' }, stockLabel(item), tags,
      off > 0 && h('span', {}, h('span', { class: 'mrp' }, `MRP ${money(item.mrp)}`), ' ', h('span', { class: 'off' }, `${off}% off`))),
    h('dl', { class: 'pricing' }, quantities.map(([label, n, featured]) =>
      h('div', { class: featured ? 'featured' : '' }, h('dt', {}, label), h('dd', {}, money(item.price * n), saving(n))))),
    h('dl', { class: 'specs' }, [...specs, ['Availability', item.inStock ? 'In stock' : 'Available on order'], ['Product code', item.sku]].map(spec)),
    h('p', { class: 'detail-note' }, [note, state.display.priceNote].filter(Boolean).join(' ')),
    h('div', { class: 'detail-actions' }, h('button', { type: 'button', class: 'button primary', onclick: () => el.detail.close() }, 'Back to results'))));
  if (!el.detail.open) el.detail.showModal();
  el.detail.scrollTop = 0;
}

function openTyre(tyre) {
  openDetail(tyre, {
    title: tyre.model,
    subtitle: `${formatSize(tyre)} ${formatService(tyre)}`,
    tags: tyreTags(tyre),
    quantities: [['1 tyre', 1], ['2 tyres', 2], ['Set of 4', 4, true]],
    specs: [
      ['Width', `${tyre.width} mm`], ['Profile', tyre.aspect], ['Rim size', `${tyre.rim} inch`], ['Load index', tyre.loadIndex],
      ['Speed rating', tyre.speedRating], ['Tyre type', tyre.type], ['Vehicle', tyre.vehicleType], ['Run-flat', tyre.runFlat ? 'Yes' : 'No'],
    ],
  });
}

function openAlloy(alloy) {
  openDetail(alloy, {
    title: alloy.model,
    subtitle: formatWheelSize(alloy),
    tags: alloyTags(alloy),
    quantities: [['1 wheel', 1], ['Set of 4', 4, true], ['Set of 5, with spare', 5]],
    specs: [
      ['Wheel size', `${alloy.diameter} inch`], ['Wheel width', alloy.width && `${alloy.width}J`], ['Bolt pattern (PCD)', alloy.pcd],
      ['Offset', alloy.offset != null ? `ET${alloy.offset}` : null], ['Centre bore', alloy.centreBore && `${alloy.centreBore} mm`], ['Finish', alloy.finish],
    ],
    note: 'Please ask our staff to confirm this wheel fits your car before you choose.',
  });
}

// ---- Autocomplete ----------------------------------------------------------

function closeSuggestions() {
  state.suggestions = [];
  state.activeSuggestion = -1;
  el.suggestions.hidden = true;
  el.suggestions.replaceChildren();
  el.q.setAttribute('aria-expanded', 'false');
  el.q.removeAttribute('aria-activedescendant');
}

function renderSuggestions() {
  // Suggestions are counted under the other filters, with the typed text itself set aside.
  state.suggestions = state.loaded ? suggest(itemsOf(state.view), el.q.value, { ...effectiveQuery(), q: '' }, 10, state.view) : [];
  state.activeSuggestion = -1;
  if (!state.suggestions.length) return closeSuggestions();
  el.suggestions.replaceChildren(...state.suggestions.map((s, i) =>
    h('li', { class: 'suggestion', role: 'option', id: `suggestion-${i}`, 'aria-selected': 'false', onclick: () => applySuggestion(i) },
      h('span', { class: 'suggestion-kind' }, s.kindLabel),
      h('span', { class: 'suggestion-label' }, s.label),
      h('span', { class: 'suggestion-count' }, plural(s.count, view().noun)))));
  el.suggestions.hidden = false;
  el.q.setAttribute('aria-expanded', 'true');
}

function highlightSuggestion(index) {
  const n = state.suggestions.length;
  if (!n) return;
  state.activeSuggestion = (index + n) % n;
  [...el.suggestions.children].forEach((li, i) => li.setAttribute('aria-selected', String(i === state.activeSuggestion)));
  el.q.setAttribute('aria-activedescendant', `suggestion-${state.activeSuggestion}`);
  el.suggestions.children[state.activeSuggestion].scrollIntoView({ block: 'nearest' });
}

function applySuggestion(index) {
  const chosen = state.suggestions[index];
  if (!chosen) return;
  el.q.value = '';
  closeSuggestions();
  el.q.blur();
  update(() => {
    const { query } = tab();
    query.q = '';
    query.filters = { ...query.filters, ...chosen.filters };
  });
}

// ---- Filters panel (narrow screens) ---------------------------------------

function setFiltersOpen(open) {
  el.filters.classList.toggle('open', open);
  document.body.classList.toggle('filters-shown', open);
}

// ---- Kiosk mode ------------------------------------------------------------

let idleTimer;
function armIdleTimer() {
  clearTimeout(idleTimer);
  idleTimer = setTimeout(() => {
    if (!isPristine() || el.q.value) reset({ all: true });
    maybeReload();
    armIdleTimer();
  }, IDLE_MS);
}

const REAUTH_KEY = 'tyreguru.reauth';

/**
 * Reloads the page when nobody is in the middle of something and a reload would help:
 * a kiosk picks up a newly deployed version, and an expired Google sign-in is renewed
 * (at most once every five minutes, so a sign-in that cannot be renewed does not loop).
 */
function maybeReload() {
  if (!isPristine() || el.q.value || state.offline) return;
  if (state.signInNeeded) {
    const last = Number(sessionStorage.getItem(REAUTH_KEY)) || 0;
    if (Date.now() - last < 5 * 60_000) return;
    sessionStorage.setItem(REAUTH_KEY, String(Date.now()));
    reloadFromServer();
  } else if (KIOSK && state.reloadPending) {
    reloadFromServer();
  }
}

/** Removes the service worker's copy of the page, so the next load fetches it from the server. */
function clearShellCache() {
  if (!('caches' in window)) return Promise.resolve();
  return caches.keys()
    .then((keys) => Promise.all(keys.filter((key) => key.startsWith('tyreguru-shell')).map((key) => caches.delete(key))))
    .catch(() => {});
}

/** Reloads past the cached copy: to pick up a new version, or to pass through sign-in again. */
function reloadFromServer() {
  clearShellCache().then(() => location.reload());
}

// ---- Wiring ----------------------------------------------------------------

el.sort.addEventListener('change', () => update(() => (tab().query.sort = el.sort.value)));

el.q.addEventListener('input', () => {
  update(() => (tab().query.q = el.q.value));
  renderSuggestions();
});
el.q.addEventListener('focus', () => el.q.value && renderSuggestions());
el.q.addEventListener('keydown', (event) => {
  if (event.key === 'ArrowDown') {
    event.preventDefault();
    if (el.suggestions.hidden) renderSuggestions();
    else highlightSuggestion(state.activeSuggestion + 1);
  } else if (event.key === 'ArrowUp') {
    event.preventDefault();
    highlightSuggestion(state.activeSuggestion - 1);
  } else if (event.key === 'Escape') {
    closeSuggestions();
  }
});
el.form.addEventListener('submit', (event) => {
  event.preventDefault();
  if (state.activeSuggestion >= 0) return applySuggestion(state.activeSuggestion);
  closeSuggestions();
  el.q.blur(); // dismisses the on-screen keyboard so the results are visible
});
el.qClear.addEventListener('click', () => {
  el.q.value = '';
  closeSuggestions();
  update(() => (tab().query.q = ''));
  el.q.focus();
});
document.addEventListener('pointerdown', (event) => {
  if (!el.form.contains(event.target)) closeSuggestions();
});

el.home.addEventListener('click', (event) => {
  event.preventDefault();
  reset({ all: true });
});
el.emptyClear.addEventListener('click', () => reset());
el.more.addEventListener('click', () => {
  tab().shown += PAGE_SIZE;
  render();
});
el.filtersOpen.addEventListener('click', () => setFiltersOpen(true));
el.filtersClose.addEventListener('click', () => setFiltersOpen(false));
el.filtersApply.addEventListener('click', () => {
  setFiltersOpen(false);
  window.scrollTo({ top: 0 });
});
el.detail.addEventListener('click', (event) => {
  if (event.target === el.detail) el.detail.close(); // tap on the backdrop
});

// The tab bar and the filter panel stick below the top bar, whose height varies with screen width.
new ResizeObserver(() => {
  const topbar = el.topbar.offsetHeight;
  document.documentElement.style.setProperty('--topbar-h', `${topbar}px`);
  document.documentElement.style.setProperty('--header-h', `${topbar + el.tabs.offsetHeight}px`);
}).observe(document.body);

if (KIOSK) {
  document.documentElement.classList.add('kiosk-root');
  document.body.classList.add('kiosk');
  document.addEventListener('contextmenu', (event) => event.preventDefault());
  for (const type of ['pointerdown', 'keydown', 'input', 'wheel', 'touchmove']) {
    document.addEventListener(type, armIdleTimer, { passive: true, capture: true });
  }
  armIdleTimer();
}

window.addEventListener('online', refreshCatalogue);
window.addEventListener('offline', () => {
  state.offline = true;
  render();
});
document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && refreshCatalogue());
setInterval(refreshCatalogue, REFRESH_MS);

if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});

loadCached();
render();
refreshCatalogue();
