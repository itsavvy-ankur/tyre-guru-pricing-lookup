// Inventory admin: sign in, then browse, add / edit / delete and upload tyres, alloy wheels and services.

import { emptyQuery, formatService, formatSize, formatWheelSize, search } from '../shared/search.js';

const PAGE_SIZE = 50;
const $ = (id) => document.getElementById(id);

const state = { authMode: 'password', kind: 'tyres', items: [], display: { currency: 'INR', locale: 'en-IN' }, updatedAt: null, page: 1, editing: null, preview: null };

const money = (n) => new Intl.NumberFormat(state.display.locale, { style: 'currency', currency: state.display.currency, maximumFractionDigits: 2 }).format(n);
const when = (iso) => (iso ? new Date(iso).toLocaleString(state.display.locale, { dateStyle: 'medium', timeStyle: 'short' }) : '');

// ---- What differs between the three catalogues --------------------------------
// columns: [heading, value(record), cell class]. fields: the add / edit form, in order.

const text = (name, label, extra = {}) => ({ name, label, ...extra });
const check = (name, label, fallback = false) => ({ name, label, check: true, fallback });
const COMMERCIAL = [
  text('mrp', 'MRP', { inputmode: 'decimal', placeholder: 'Same as price' }),
  text('price', 'Selling price', { inputmode: 'decimal', required: true }),
  text('stock', 'Stock', { inputmode: 'numeric', placeholder: '0' }),
];
const VISIBILITY = [
  check('active', 'Shown to customers', true),
  text('notes', 'Internal notes (never shown to customers)', { wide: true, maxlength: 500 }),
];
const SKU = text('sku', 'SKU', { wide: true, maxlength: 64, placeholder: 'Leave blank to generate' });
const STOCK_COLUMNS = [
  ['MRP', (r) => money(r.mrp), 'num'],
  ['Price', (r) => money(r.price), 'num'],
  ['Stock', (r) => r.stock, 'num'],
];

const KINDS = {
  tyres: {
    label: 'Tyres',
    noun: 'tyre',
    schema: 'tyre',
    hasStock: true,
    title: (r) => `${r.brand} ${r.model}`,
    describe: (r) => `${r.brand} ${r.model} ${formatSize(r)}`,
    filterHint: 'Filter by SKU, brand, model or size',
    columns: [
      ['SKU', (r) => r.sku, 'sku'], ['Brand', (r) => r.brand], ['Model', (r) => r.model],
      ['Size', (r) => `${formatSize(r)} ${formatService(r)}`], ['Type', (r) => r.type], ['Vehicle', (r) => r.vehicleType], ...STOCK_COLUMNS,
    ],
    fields: [
      SKU,
      text('brand', 'Brand', { required: true, maxlength: 60, suggest: true }),
      text('model', 'Model', { required: true, maxlength: 80 }),
      text('width', 'Width (mm)', { inputmode: 'numeric', required: true, placeholder: '205' }),
      text('aspect', 'Profile', { inputmode: 'numeric', placeholder: '55' }),
      text('rim', 'Rim (inches)', { inputmode: 'decimal', required: true, placeholder: '16' }),
      text('loadIndex', 'Load index', { placeholder: '91' }),
      text('speedRating', 'Speed rating', { placeholder: 'V', maxlength: 4 }),
      text('type', 'Tyre type', { maxlength: 40, placeholder: 'Touring', suggest: true }),
      text('vehicleType', 'Vehicle', { maxlength: 40, placeholder: 'Sedan', suggest: true }),
      ...COMMERCIAL,
      check('runFlat', 'Run-flat'),
      ...VISIBILITY,
    ],
    sizeField: 'width',
    importHelp: 'CSV or Excel (.xlsx). Needs columns for brand, model, price and size: one "Size" column such as 205/55 R16 91V, or separate width / profile / rim.',
  },
  alloys: {
    label: 'Alloy wheels',
    noun: 'alloy wheel',
    schema: 'alloy',
    hasStock: true,
    title: (r) => `${r.brand} ${r.model}`,
    describe: (r) => `${r.brand} ${r.model} ${formatWheelSize(r)}`,
    filterHint: 'Filter by SKU, brand, design, size or bolt pattern',
    columns: [
      ['SKU', (r) => r.sku, 'sku'], ['Brand', (r) => r.brand], ['Design', (r) => r.model], ['Size', formatWheelSize],
      ['PCD', (r) => r.pcd], ['Offset', (r) => (r.offset != null ? `ET${r.offset}` : '')], ['Finish', (r) => r.finish], ...STOCK_COLUMNS,
    ],
    fields: [
      SKU,
      text('brand', 'Brand', { required: true, maxlength: 60, suggest: true }),
      text('model', 'Design', { required: true, maxlength: 80 }),
      text('diameter', 'Wheel size (inches)', { inputmode: 'decimal', required: true, placeholder: '17' }),
      text('width', 'Wheel width (J)', { inputmode: 'decimal', placeholder: '7.5' }),
      text('pcd', 'Bolt pattern (PCD)', { placeholder: '5x114.3', suggest: true }),
      text('offset', 'Offset (ET, mm)', { inputmode: 'numeric', placeholder: '40' }),
      text('centreBore', 'Centre bore (mm)', { inputmode: 'decimal', placeholder: '73.1' }),
      text('finish', 'Finish', { maxlength: 40, placeholder: 'Gloss Black', suggest: true }),
      ...COMMERCIAL,
      ...VISIBILITY,
    ],
    sizeField: 'diameter',
    importHelp: 'CSV or Excel (.xlsx). Needs columns for brand, design (or model), price and size: one "Size" column such as 17x7.5, or a diameter column. Bolt pattern (PCD), offset, centre bore and finish are optional.',
  },
  services: {
    label: 'Services',
    noun: 'service',
    schema: 'service',
    hasStock: false,
    title: (r) => r.name,
    describe: (r) => r.name,
    filterHint: 'Filter by name, service type or description',
    columns: [
      ['Service type', (r) => r.category], ['Name', (r) => r.name], ['Description', (r) => r.description, 'wrap'],
      ['Price', (r) => (r.price === 0 ? 'Free' : `${r.priceFrom ? 'From ' : ''}${money(r.price)}`), 'num'],
      ['Unit', (r) => r.unit], ['Minutes', (r) => r.duration, 'num'],
    ],
    fields: [
      SKU,
      text('category', 'Service type', { required: true, maxlength: 40, placeholder: 'Wheel alignment', suggest: true }),
      text('name', 'Name', { required: true, maxlength: 80 }),
      text('description', 'Description shown to customers', { wide: true, maxlength: 300 }),
      text('price', 'Price (0 shows as "Free")', { inputmode: 'decimal', required: true }),
      text('unit', 'Charged', { maxlength: 30, placeholder: 'per tyre', suggest: true }),
      text('duration', 'Time taken (minutes)', { inputmode: 'numeric', placeholder: '30' }),
      check('priceFrom', 'Show as a "From" price'),
      ...VISIBILITY,
    ],
    importHelp: 'CSV or Excel (.xlsx). Needs columns for service type (category), name and price. Description, unit (e.g. per tyre), minutes and a yes / no "from" column are optional.',
  },
};

const kind = () => KINDS[state.kind];

// ---- API -------------------------------------------------------------------

class ApiError extends Error {
  constructor(status, body) {
    super(body?.error?.message ?? `Request failed (${status})`);
    Object.assign(this, { status, code: body?.error?.code, details: body?.error?.details });
  }
}

async function api(path, { method = 'GET', json, body, headers = {} } = {}) {
  let res;
  try {
    res = await fetch(`/api/admin${path}`, {
      method,
      credentials: 'same-origin',
      redirect: 'manual',
      headers: { 'X-TyreGuru-Admin': '1', 'X-Requested-With': 'XMLHttpRequest', ...(json ? { 'Content-Type': 'application/json' } : {}), ...headers },
      body: json ? JSON.stringify(json) : body,
    });
  } catch {
    throw new ApiError(0, { error: { message: 'Could not reach the server. Check the connection and try again.' } });
  }
  // Behind Google sign-in an expired session shows up as a redirect or a bare 401: reload to renew it.
  if (res.type === 'opaqueredirect' || (res.status === 401 && state.authMode === 'iap')) {
    location.reload();
    throw new ApiError(401, { error: { message: 'Your sign-in has expired. Reloading…' } });
  }
  const data = res.status === 204 ? null : await res.json().catch(() => null);
  if (res.status === 401 && path !== '/login') showLogin();
  if (!res.ok) throw new ApiError(res.status, data);
  return data;
}

// ---- Helpers ---------------------------------------------------------------

function h(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value == null || value === false) continue;
    if (key === 'class') node.className = value;
    else if (key === 'onclick') node.addEventListener('click', value);
    else node.setAttribute(key, value === true ? '' : value);
  }
  for (const child of children.flat()) if (child != null && child !== false) node.append(child.nodeType ? child : String(child));
  return node;
}

let toastTimer;
function toast(message, bad = false) {
  const node = $('toast');
  node.textContent = message;
  node.classList.toggle('bad', bad);
  node.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (node.hidden = true), bad ? 7000 : 3500);
}

function showError(node, message) {
  node.textContent = message ?? '';
  node.hidden = !message;
}

// ---- Views -----------------------------------------------------------------

function showLogin() {
  for (const dialog of document.querySelectorAll('dialog[open]')) dialog.close();
  $('app-view').hidden = true;
  $('login-view').hidden = false;
  $('login-form').elements.username.focus();
}

async function showApp(session) {
  state.display = session.display ?? state.display;
  state.authMode = session.authMode ?? 'password';
  $('who').textContent = session.username;
  // With Google sign-in there is no separate admin session to end.
  $('logout').hidden = state.authMode === 'iap';
  $('login-view').hidden = true;
  $('app-view').hidden = false;
  await loadInventory();
}

async function loadInventory() {
  const data = await api(`/${state.kind}`);
  state.items = data.items;
  state.updatedAt = data.updatedAt;
  renderChrome();
  renderTable();
}

async function switchKind(next) {
  if (next === state.kind) return;
  state.kind = next;
  state.items = [];
  state.page = 1;
  $('filter').value = '';
  $('only-inactive').checked = false;
  $('only-out').checked = false;
  renderChrome();
  renderTable();
  await loadInventory().catch((err) => toast(err.message, true));
}

/** Everything on the page that names the current catalogue. */
function renderChrome() {
  const k = kind();
  $('kind-tabs').replaceChildren(...Object.entries(KINDS).map(([id, def]) =>
    h('button', { type: 'button', class: 'tab', role: 'tab', 'aria-selected': String(id === state.kind), onclick: () => switchKind(id) }, def.label)));
  $('head').replaceChildren(
    ...k.columns.map(([heading, , cls]) => h('th', { class: cls === 'num' ? 'num' : null }, heading)),
    h('th', {}, 'Shown'), h('th', {}, 'Last changed'), h('th', {}));
  $('filter').placeholder = k.filterHint;
  $('only-out-label').hidden = !k.hasStock;
  $('add').textContent = `Add ${k.noun}`;
  $('export').href = `/api/admin/${state.kind}/export.csv`;
  $('template').href = `/api/admin/${state.kind}/template.csv`;
  $('import-title').textContent = `Upload ${k.label.toLowerCase()}`;
  $('import-help').textContent = k.importHelp;
  $('mode-legend').textContent = `What should happen to ${k.noun}s that are not in the file?`;
}

function filteredItems() {
  const k = kind();
  let items = search(state.items, { ...emptyQuery(k.schema), q: $('filter').value, sort: k.schema === 'service' ? 'category' : 'brand' }, k.schema).items;
  if ($('only-inactive').checked) items = items.filter((r) => !r.active);
  if (k.hasStock && $('only-out').checked) items = items.filter((r) => r.stock === 0);
  return items;
}

function renderTable() {
  const k = kind();
  const all = state.items;
  const hidden = all.filter((r) => !r.active).length;
  $('summary').textContent = all.length
    ? `${all.length} ${k.noun}s. ${hidden} hidden from customers${k.hasStock ? `, ${all.filter((r) => r.stock === 0).length} out of stock` : ''}. Last change ${when(state.updatedAt)}.`
    : `No ${k.noun}s yet.`;

  const items = filteredItems();
  const pages = Math.max(1, Math.ceil(items.length / PAGE_SIZE));
  state.page = Math.min(state.page, pages);
  const slice = items.slice((state.page - 1) * PAGE_SIZE, state.page * PAGE_SIZE);

  $('rows').replaceChildren(...slice.map((r) =>
    h('tr', { class: `clickable${r.active ? '' : ' inactive'}`, onclick: () => openEdit(r) },
      ...k.columns.map(([heading, value, cls]) => h('td', { class: [cls, heading === 'Stock' && r.stock === 0 ? 'zero' : ''].filter(Boolean).join(' ') || null }, value(r) ?? '')),
      h('td', {}, r.active ? 'Yes' : 'Hidden'),
      h('td', { class: 'muted' }, [when(r.updatedAt), r.updatedBy].filter(Boolean).join(' by ')),
      h('td', {}, h('button', { class: 'button', type: 'button', 'aria-label': `Edit ${r.sku}` }, 'Edit')))));

  $('no-rows').hidden = items.length > 0;
  $('table').hidden = items.length === 0;
  $('page-info').textContent = `Page ${state.page} of ${pages} (${items.length} ${k.noun}s)`;
  $('prev').disabled = state.page <= 1;
  $('next').disabled = state.page >= pages;
}

// ---- Add / edit ------------------------------------------------------------

const editForm = $('edit-form');

function buildForm(record) {
  const k = kind();
  const lists = [];
  $('edit-fields').replaceChildren(...k.fields.map((f) => {
    if (f.check) {
      return h('label', { class: 'check' }, h('input', { name: f.name, type: 'checkbox', checked: record?.[f.name] ?? f.fallback }), ` ${f.label}`);
    }
    const input = h('input', {
      name: f.name, value: record?.[f.name] ?? '', inputmode: f.inputmode, placeholder: f.placeholder, maxlength: f.maxlength,
      required: f.required, list: f.suggest ? `list-${f.name}` : null, readonly: f.name === 'sku' && Boolean(record),
    });
    if (f.suggest) {
      const values = [...new Set(state.items.map((r) => r[f.name]).filter(Boolean))].sort();
      lists.push(h('datalist', { id: `list-${f.name}` }, values.map((value) => h('option', { value }))));
    }
    return h('label', { class: f.wide ? 'span-2' : null }, `${f.label} `, input, h('small', { 'data-error': f.name }));
  }));
  $('datalists').replaceChildren(...lists);
}

function setFieldErrors(errors = []) {
  const { sizeField } = kind();
  for (const small of editForm.querySelectorAll('[data-error]')) {
    const error = errors.find((e) => e.field === small.dataset.error || (e.field === 'size' && small.dataset.error === sizeField));
    small.textContent = error?.message ?? '';
    small.closest('label').classList.toggle('invalid', Boolean(error));
  }
}

function openEdit(record) {
  const k = kind();
  state.editing = record;
  $('edit-title').textContent = record ? `Edit ${k.title(record)}` : `Add ${k.noun}`;
  buildForm(record);
  $('delete').hidden = !record;
  $('delete').textContent = `Delete ${k.noun}`;
  showError($('edit-error'), null);
  $('edit-dialog').showModal();
}

editForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const k = kind();
  const body = Object.fromEntries(k.fields.map((f) => [f.name, f.check ? editForm.elements[f.name].checked : editForm.elements[f.name].value]));
  try {
    const saved = state.editing
      ? await api(`/${state.kind}/${encodeURIComponent(state.editing.sku)}`, { method: 'PUT', json: body })
      : await api(`/${state.kind}`, { method: 'POST', json: body });
    $('edit-dialog').close();
    toast(`Saved ${k.title(saved)} (${saved.sku})`);
    await loadInventory();
  } catch (err) {
    setFieldErrors(err.code === 'validation_failed' ? err.details : []);
    showError($('edit-error'), err.code === 'validation_failed' ? 'Please correct the highlighted fields.' : err.message);
  }
});

$('delete').addEventListener('click', async () => {
  const r = state.editing;
  if (!r || !confirm(`Delete ${kind().describe(r)} (${r.sku})? This cannot be undone from here.`)) return;
  try {
    await api(`/${state.kind}/${encodeURIComponent(r.sku)}`, { method: 'DELETE' });
    $('edit-dialog').close();
    toast(`Deleted ${r.sku}`);
    await loadInventory();
  } catch (err) {
    showError($('edit-error'), err.message);
  }
});

// ---- Upload ----------------------------------------------------------------

const importForm = $('import-form');
const confirmBox = $('confirm-remove');

function resetPreview() {
  state.preview = null;
  $('import-result').hidden = true;
  $('import-apply').disabled = true;
  showError($('import-error'), null);
}

function renderImport({ summary, errors }) {
  const stat = (n, label, cls) => h('li', { class: cls }, h('b', {}, n), label);
  $('import-summary').replaceChildren(
    stat(summary.total, 'rows read'),
    stat(summary.added, 'to add', summary.added ? 'good' : ''),
    stat(summary.updated, 'to update', summary.updated ? 'good' : ''),
    stat(summary.unchanged, 'unchanged'),
    stat(summary.removed, 'to remove', summary.removed ? 'bad' : ''),
    ...(errors.length ? [stat(errors.length, 'problems', 'bad')] : []),
  );
  $('import-errors').hidden = errors.length === 0;
  $('import-errors').querySelector('tbody').replaceChildren(...errors.slice(0, 200).map((e) =>
    h('tr', {}, h('td', {}, e.row), h('td', { class: 'sku' }, e.sku ?? ''), h('td', {}, e.field), h('td', {}, e.message))));

  const needsConfirm = errors.length === 0 && summary.removed > 0;
  confirmBox.hidden = !needsConfirm;
  confirmBox.querySelector('input').checked = false;
  confirmBox.querySelector('span').textContent = `I understand that ${summary.removed} ${kind().noun}(s) not in this file will be removed.`;
  $('import-result').hidden = false;
  $('import-apply').disabled = errors.length > 0 || needsConfirm || summary.added + summary.updated + summary.removed === 0;
  if (errors.length) showError($('import-error'), 'Fix the problems in the file and upload it again. Nothing has been changed.');
  else if ($('import-apply').disabled && !needsConfirm) showError($('import-error'), 'This file matches what is already there. There is nothing to apply.');
}

async function sendImport(extra) {
  const file = $('import-file').files[0];
  if (!file) throw new ApiError(0, { error: { message: 'Choose a file first.' } });
  const query = new URLSearchParams({ mode: importForm.elements.mode.value, ...extra });
  return api(`/${state.kind}/import?${query}`, { method: 'POST', body: file, headers: { 'Content-Type': 'application/octet-stream' } });
}

importForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  resetPreview();
  try {
    state.preview = await sendImport({ dryRun: 'true' });
    renderImport(state.preview);
  } catch (err) {
    showError($('import-error'), err.message);
  }
});

$('import-apply').addEventListener('click', async () => {
  const removed = state.preview?.summary.removed ?? 0;
  $('import-apply').disabled = true;
  try {
    const { summary } = await sendImport(removed ? { confirmRemove: removed } : {});
    $('import-dialog').close();
    toast(`Upload applied: ${summary.added} added, ${summary.updated} updated, ${summary.removed} removed.`);
    await loadInventory();
  } catch (err) {
    // The inventory changed since the preview, or the file no longer validates: show the fresh picture.
    if (err.details?.summary) renderImport({ summary: err.details.summary, errors: err.details.errors ?? [] });
    showError($('import-error'), err.message);
  }
});

confirmBox.querySelector('input').addEventListener('change', (event) => ($('import-apply').disabled = !event.target.checked));
$('import-file').addEventListener('change', resetPreview);
for (const radio of importForm.elements.mode) radio.addEventListener('change', resetPreview);

$('import-open').addEventListener('click', () => {
  importForm.reset();
  resetPreview();
  $('import-dialog').showModal();
});

// ---- Wiring ----------------------------------------------------------------

$('login-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  showError($('login-error'), null);
  try {
    await api('/login', { method: 'POST', json: { username: form.elements.username.value, password: form.elements.password.value } });
    form.reset();
    await showApp(await api('/session'));
  } catch (err) {
    showError($('login-error'), err.message);
    form.elements.password.value = '';
  }
});

$('logout').addEventListener('click', async () => {
  await api('/logout', { method: 'POST' }).catch(() => {});
  state.items = [];
  $('rows').replaceChildren();
  showLogin();
});

$('add').addEventListener('click', () => openEdit(null));
for (const id of ['filter', 'only-inactive', 'only-out']) {
  $(id).addEventListener('input', () => {
    state.page = 1;
    renderTable();
  });
}
$('prev').addEventListener('click', () => (state.page--, renderTable()));
$('next').addEventListener('click', () => (state.page++, renderTable()));
for (const button of document.querySelectorAll('[data-close]')) button.addEventListener('click', () => button.closest('dialog').close());

try {
  await showApp(await api('/session'));
} catch (err) {
  if (err.code === 'not_admin') {
    $('denied-message').textContent = err.message;
    $('denied-view').hidden = false;
  } else {
    if (err.status !== 401) toast(err.message, true);
    showLogin();
  }
}
