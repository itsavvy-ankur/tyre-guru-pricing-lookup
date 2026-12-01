// Customer tyre finder. Downloads the public catalogue once and searches it locally,
// so every tap responds instantly and the kiosk keeps working through network drops.

import {
  DEFAULT_SORT, FACETS, SORTS, discountPercent, emptyQuery, formatService, formatSize, isEmptyQuery, search, suggest,
} from './shared/search.js';

const params = new URLSearchParams(location.search);
const KIOSK = params.has('kiosk') && params.get('kiosk') !== '0';
const IDLE_MS = Math.min(Math.max(Number(params.get('idle')) || 90, 10), 3600) * 1000;
const REFRESH_MS = 2 * 60_000;
const PAGE_SIZE = 24;
const CACHE_KEY = 'tyreguru.catalogue.v1';

const $ = (id) => document.getElementById(id);
const el = {
  q: $('q'), qClear: $('q-clear'), suggestions: $('suggestions'), form: $('search-form'), home: $('home'),
  filters: $('filters'), filtersOpen: $('filters-open'), filtersClose: $('filters-close'), filtersApply: $('filters-apply'),
  filtersBadge: $('filters-badge'), facets: $('facets'), count: $('count'), sort: $('sort'), chips: $('chips'),
  grid: $('grid'), empty: $('empty'), emptyClear: $('empty-clear'), more: $('more'), notice: $('notice'),
  priceNote: $('price-note'), updated: $('updated'), detail: $('detail'),
};

const state = {
  items: [],
  display: { currency: 'INR', locale: 'en-IN', priceNote: '', showroom: '' },
  version: null,
  updatedAt: null,
  app: null,
  etag: null,
  loaded: false,
  offline: false,
  reloadPending: false,
  query: emptyQuery(),
  priceBucket: null, // index into state.buckets
  buckets: [],
  shown: PAGE_SIZE,
  suggestions: [],
  activeSuggestion: -1,
};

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
const plural = (n, word) => `${n.toLocaleString(state.display.locale)} ${word}${n === 1 ? '' : 's'}`;

// ---- Catalogue loading -----------------------------------------------------

function adoptCatalogue(data, etag) {
  const appChanged = state.app && data.app && data.app !== state.app;
  Object.assign(state, {
    items: data.items, display: data.display, version: data.version, updatedAt: data.updatedAt, app: state.app ?? data.app, etag, loaded: true,
  });
  moneyFormat = null;
  state.buckets = priceBuckets(data.items);
  if (state.priceBucket != null && !state.buckets[state.priceBucket]) state.priceBucket = null;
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
    const res = await fetch('/api/catalogue', { headers: state.etag ? { 'If-None-Match': state.etag } : {}, cache: 'no-store' });
    if (res.status === 200) {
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

/** Splits the catalogue's price spread into up to four touch-friendly ranges. */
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
  const bucket = state.buckets[state.priceBucket];
  return { ...state.query, priceMin: bucket?.min ?? null, priceMax: bucket?.max ?? null };
}

// ---- State changes ---------------------------------------------------------

function update(change) {
  change?.();
  state.shown = PAGE_SIZE;
  render();
}

function toggleFilter(key, value) {
  update(() => {
    const current = state.query.filters[key] ?? [];
    const exists = current.some((v) => String(v) === String(value));
    state.query.filters = { ...state.query.filters, [key]: exists ? current.filter((v) => String(v) !== String(value)) : [...current, value] };
  });
}

function reset() {
  state.query = emptyQuery();
  state.priceBucket = null;
  el.q.value = '';
  closeSuggestions();
  if (el.detail.open) el.detail.close();
  setFiltersOpen(false);
  update();
  window.scrollTo({ top: 0 });
  el.facets.scrollTop = 0;
}

function isPristine() {
  return isEmptyQuery(state.query) && state.priceBucket == null && state.query.sort === DEFAULT_SORT && !el.detail.open && window.scrollY < 40;
}

// ---- Rendering -------------------------------------------------------------

const FACET_GROUPS = [
  { id: 'size', title: 'Tyre size', open: true, facets: ['width', 'aspect', 'rim'], hint: true },
  { id: 'brand', title: 'Brand', open: true, facets: ['brand'] },
  { id: 'type', title: 'Tyre type', open: true, facets: ['type'] },
  { id: 'vehicleType', title: 'Vehicle', open: true, facets: ['vehicleType'] },
  { id: 'price', title: 'Price per tyre', open: true },
  { id: 'more', title: 'More options', open: true },
  { id: 'speedRating', title: 'Speed rating', open: false, facets: ['speedRating'] },
];
const FACET_BY_KEY = Object.fromEntries(FACETS.map((f) => [f.key, f]));
const SUB_LABELS = { width: 'Width (mm)', aspect: 'Profile', rim: 'Rim (inches)' };
const groupNodes = new Map();

function option(label, count, pressed, onclick, { unavailable = false, name = label } = {}) {
  return h('button', {
    type: 'button', class: `option${unavailable ? ' unavailable' : ''}`, 'aria-pressed': String(pressed),
    'aria-label': `${name}, ${plural(count, 'tyre')}`, onclick,
  }, label, h('small', {}, count.toLocaleString(state.display.locale)));
}

function renderFacets(result) {
  // Bucket counts need the results as they would be without the price filter.
  const withoutPrice = state.buckets.length ? search(state.items, { ...state.query, priceMin: null, priceMax: null }).items : [];

  for (const group of FACET_GROUPS) {
    let node = groupNodes.get(group.id);
    if (!node) {
      node = { details: h('details', { class: 'facet', open: group.open }, h('summary', {}, group.title)), body: h('div', {}) };
      node.details.append(node.body);
      groupNodes.set(group.id, node);
      el.facets.append(node.details);
    }
    const content = [];

    if (group.facets) {
      if (group.hint) content.push(h('p', { class: 'facet-hint' }, 'Read it off your tyre sidewall: ', h('b', {}, '205'), ' / ', h('b', {}, '55'), ' R', h('b', {}, '16'), ' is width / profile / rim.'));
      for (const key of group.facets) {
        const values = result.facets[key];
        if (!values.length) continue;
        if (group.facets.length > 1) content.push(h('h3', { class: 'facet-sub' }, SUB_LABELS[key]));
        content.push(h('div', { class: 'options', role: 'group', 'aria-label': FACET_BY_KEY[key].label },
          values.map((v) => option(String(v.value), v.count, v.selected, () => toggleFilter(key, v.value), {
            unavailable: v.count === 0, name: `${FACET_BY_KEY[key].label} ${v.value}`,
          }))));
      }
    } else if (group.id === 'price') {
      const options = state.buckets.map((bucket, i) => {
        const count = withoutPrice.filter((t) => (bucket.min == null || t.price >= bucket.min) && (bucket.max == null || t.price <= bucket.max)).length;
        const selected = state.priceBucket === i;
        if (!count && !selected) return null;
        return option(bucket.label, count, selected, () => update(() => (state.priceBucket = selected ? null : i)), { unavailable: !count });
      }).filter(Boolean);
      if (options.length) content.push(h('div', { class: 'options', role: 'group', 'aria-label': 'Price per tyre' }, options));
    } else if (group.id === 'more') {
      const options = [];
      if (result.inStockCount || state.query.inStock) {
        options.push(option('In stock only', result.inStockCount, state.query.inStock, () => update(() => (state.query.inStock = !state.query.inStock))));
      }
      if (result.runFlatCount || state.query.runFlat) {
        options.push(option('Run-flat only', result.runFlatCount, state.query.runFlat, () => update(() => (state.query.runFlat = !state.query.runFlat))));
      }
      if (options.length) content.push(h('div', { class: 'options' }, options));
    }

    node.details.hidden = content.length === 0 || (group.hint && content.length === 1);
    node.body.replaceChildren(...content);
  }
}

function activeFilterChips() {
  const chips = [];
  const { filters } = state.query;
  const chip = (label, kind, remove) =>
    h('button', { type: 'button', class: 'chip', 'aria-label': `Remove filter ${kind} ${label}`, onclick: () => update(remove) }, h('small', {}, kind), label, icon(CROSS));

  // A complete single size reads better as one chip than as three.
  const single = (key) => (filters[key]?.length === 1 ? filters[key][0] : null);
  const [w, a, r] = [single('width'), single('aspect'), single('rim')];
  const combined = w != null && a != null && r != null;
  if (combined) {
    chips.push(chip(`${w}/${a} R${r}`, 'Size', () => (state.query.filters = { ...filters, width: [], aspect: [], rim: [] })));
  }
  for (const facet of FACETS) {
    if (combined && ['width', 'aspect', 'rim'].includes(facet.key)) continue;
    for (const value of filters[facet.key] ?? []) {
      chips.push(chip(String(value), facet.label, () => (state.query.filters = { ...filters, [facet.key]: filters[facet.key].filter((v) => v !== value) })));
    }
  }
  if (state.priceBucket != null) chips.push(chip(state.buckets[state.priceBucket].label, 'Price', () => (state.priceBucket = null)));
  if (state.query.inStock) chips.push(chip('In stock', 'Only', () => (state.query.inStock = false)));
  if (state.query.runFlat) chips.push(chip('Run-flat', 'Only', () => (state.query.runFlat = false)));
  return chips;
}

function stockLabel(tyre) {
  return h('span', { class: `stock ${tyre.inStock ? 'in' : 'order'}` }, tyre.inStock ? 'In stock' : 'On order');
}

function tags(tyre) {
  return h('div', { class: 'tags' },
    tyre.type && h('span', { class: 'tag' }, tyre.type),
    tyre.vehicleType && h('span', { class: 'tag' }, tyre.vehicleType),
    tyre.runFlat && h('span', { class: 'tag runflat' }, 'Run-flat'));
}

function card(tyre) {
  const off = discountPercent(tyre);
  return h('button', { type: 'button', class: 'card', onclick: () => openDetail(tyre) },
    h('div', { class: 'card-top' }, h('span', { class: 'card-brand' }, tyre.brand), stockLabel(tyre)),
    h('span', { class: 'card-model' }, tyre.model),
    h('span', { class: 'card-size' }, formatSize(tyre), h('span', {}, formatService(tyre))),
    tags(tyre),
    h('div', { class: 'card-price' },
      h('span', { class: 'price' }, money(tyre.price)),
      off > 0 && h('span', { class: 'mrp' }, money(tyre.mrp)),
      off > 0 && h('span', { class: 'off' }, `${off}% off`),
      h('span', { class: 'per' }, 'per tyre')));
}

function render() {
  if (!state.loaded) {
    el.count.textContent = state.offline ? 'Tyre prices are unavailable right now' : 'Loading tyres…';
    showNotice(state.offline ? 'We could not reach the price list. Please ask our staff, or try again shortly.' : null);
    return;
  }
  const result = search(state.items, effectiveQuery());

  renderFacets(result);

  const chips = activeFilterChips();
  if (chips.length || state.query.q.trim()) chips.push(h('button', { type: 'button', class: 'chip clear', onclick: reset }, 'Clear all'));
  el.chips.replaceChildren(...chips);
  const filterCount = chips.length ? chips.length - 1 : 0;
  el.filtersBadge.hidden = filterCount === 0;
  el.filtersBadge.textContent = filterCount;

  el.count.textContent = state.items.length === 0 ? 'No tyres listed yet' : `${plural(result.total, 'tyre')}${isEmptyQuery(effectiveQuery()) ? '' : ' found'}`;
  el.filtersApply.textContent = `Show ${plural(result.total, 'tyre')}`;
  el.grid.replaceChildren(...result.items.slice(0, state.shown).map(card));
  el.empty.hidden = result.total > 0 || state.items.length === 0;
  el.more.hidden = result.total <= state.shown;
  if (!el.more.hidden) el.more.textContent = `Show more tyres (${(result.total - state.shown).toLocaleString(state.display.locale)} more)`;
  el.qClear.hidden = el.q.value === '';

  el.priceNote.textContent = state.display.priceNote;
  const when = state.updatedAt ? new Date(state.updatedAt).toLocaleString(state.display.locale, { dateStyle: 'medium', timeStyle: 'short' }) : null;
  el.updated.textContent = when ? `Prices updated ${when}` : '';
  showNotice(state.offline ? `Offline. Showing the last prices we received${when ? ` (${when})` : ''}; they may be out of date.` : null);
  if (state.display.showroom) document.title = `Tyre Finder | ${state.display.showroom}`;
}

function showNotice(text) {
  el.notice.hidden = !text;
  el.notice.textContent = text ?? '';
}

// ---- Detail dialog ---------------------------------------------------------

function openDetail(tyre) {
  const off = discountPercent(tyre);
  const saving = (n) => (off > 0 ? h('small', {}, `Save ${money((tyre.mrp - tyre.price) * n)}`) : null);
  const priceBox = (label, n, featured) =>
    h('div', { class: featured ? 'featured' : '' }, h('dt', {}, label), h('dd', {}, money(tyre.price * n), saving(n)));
  const spec = (label, value) => (value == null || value === '' ? null : h('div', {}, h('dt', {}, label), h('dd', {}, value)));

  el.detail.replaceChildren(h('div', { class: 'detail-body' },
    h('div', { class: 'detail-head' },
      h('div', {},
        h('span', { class: 'card-brand' }, tyre.brand),
        h('h2', { class: 'detail-title', id: 'detail-title' }, tyre.model),
        h('p', { class: 'detail-size' }, `${formatSize(tyre)} ${formatService(tyre)}`)),
      h('button', { type: 'button', class: 'icon-button', 'aria-label': 'Close', onclick: () => el.detail.close() }, icon(CROSS))),
    h('div', { class: 'detail-meta' }, stockLabel(tyre), tags(tyre),
      off > 0 && h('span', {}, h('span', { class: 'mrp' }, `MRP ${money(tyre.mrp)}`), ' ', h('span', { class: 'off' }, `${off}% off`))),
    h('dl', { class: 'pricing' }, priceBox('1 tyre', 1), priceBox('2 tyres', 2), priceBox('Set of 4', 4, true)),
    h('dl', { class: 'specs' },
      spec('Width', `${tyre.width} mm`),
      spec('Profile', tyre.aspect),
      spec('Rim size', `${tyre.rim} inch`),
      spec('Load index', tyre.loadIndex),
      spec('Speed rating', tyre.speedRating),
      spec('Tyre type', tyre.type),
      spec('Vehicle', tyre.vehicleType),
      spec('Run-flat', tyre.runFlat ? 'Yes' : 'No'),
      spec('Availability', tyre.inStock ? 'In stock' : 'Available on order'),
      spec('Product code', tyre.sku)),
    h('p', { class: 'detail-note' }, state.display.priceNote),
    h('div', { class: 'detail-actions' }, h('button', { type: 'button', class: 'button primary', onclick: () => el.detail.close() }, 'Back to results'))));
  el.detail.showModal();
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
  state.suggestions = state.loaded ? suggest(state.items, el.q.value, { ...effectiveQuery(), q: '' }) : [];
  state.activeSuggestion = -1;
  if (!state.suggestions.length) return closeSuggestions();
  el.suggestions.replaceChildren(...state.suggestions.map((s, i) =>
    h('li', { class: 'suggestion', role: 'option', id: `suggestion-${i}`, 'aria-selected': 'false', onclick: () => applySuggestion(i) },
      h('span', { class: 'suggestion-kind' }, s.kindLabel),
      h('span', { class: 'suggestion-label' }, s.label),
      h('span', { class: 'suggestion-count' }, plural(s.count, 'tyre')))));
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
    state.query.q = '';
    state.query.filters = { ...state.query.filters, ...chosen.filters };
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
    if (!isPristine() || el.q.value) reset();
    maybeReload();
    armIdleTimer();
  }, IDLE_MS);
}

/** A kiosk nobody is using reloads itself when a new version of the app has been deployed. */
function maybeReload() {
  if (KIOSK && state.reloadPending && !state.offline && isPristine() && !el.q.value) location.reload();
}

// ---- Wiring ----------------------------------------------------------------

el.sort.replaceChildren(...Object.entries(SORTS).map(([value, label]) => h('option', { value }, label)));
el.sort.addEventListener('change', () => update(() => (state.query.sort = el.sort.value)));

el.q.addEventListener('input', () => {
  update(() => (state.query.q = el.q.value));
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
  update(() => (state.query.q = ''));
  el.q.focus();
});
document.addEventListener('pointerdown', (event) => {
  if (!el.form.contains(event.target)) closeSuggestions();
});

el.home.addEventListener('click', (event) => {
  event.preventDefault();
  reset();
});
el.emptyClear.addEventListener('click', reset);
el.more.addEventListener('click', () => {
  state.shown += PAGE_SIZE;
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
