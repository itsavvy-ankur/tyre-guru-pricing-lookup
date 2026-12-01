// Inventory admin: sign in, browse, add / edit / delete tyres, and upload a file with a preview.

import { emptyQuery, formatService, formatSize, search } from '../shared/search.js';

const PAGE_SIZE = 50;
const $ = (id) => document.getElementById(id);

const state = { items: [], display: { currency: 'INR', locale: 'en-IN' }, updatedAt: null, page: 1, editing: null, preview: null };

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
      headers: { 'X-TyreGuru-Admin': '1', ...(json ? { 'Content-Type': 'application/json' } : {}), ...headers },
      body: json ? JSON.stringify(json) : body,
    });
  } catch {
    throw new ApiError(0, { error: { message: 'Could not reach the server. Check the connection and try again.' } });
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

const money = (n) => new Intl.NumberFormat(state.display.locale, { style: 'currency', currency: state.display.currency, maximumFractionDigits: 2 }).format(n);
const when = (iso) => (iso ? new Date(iso).toLocaleString(state.display.locale, { dateStyle: 'medium', timeStyle: 'short' }) : '');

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
  $('who').textContent = session.username;
  $('login-view').hidden = true;
  $('app-view').hidden = false;
  await loadInventory();
}

async function loadInventory() {
  const data = await api('/tyres');
  state.items = data.items;
  state.updatedAt = data.updatedAt;
  renderTable();
}

function filteredItems() {
  let items = search(state.items, { ...emptyQuery(), q: $('filter').value, sort: 'brand' }).items;
  if ($('only-inactive').checked) items = items.filter((t) => !t.active);
  if ($('only-out').checked) items = items.filter((t) => t.stock === 0);
  return items;
}

function renderTable() {
  const all = state.items;
  $('summary').textContent = all.length
    ? `${all.length} tyres. ${all.filter((t) => !t.active).length} hidden from customers, ${all.filter((t) => t.stock === 0).length} out of stock. Last change ${when(state.updatedAt)}.`
    : 'The inventory is empty.';

  const items = filteredItems();
  const pages = Math.max(1, Math.ceil(items.length / PAGE_SIZE));
  state.page = Math.min(state.page, pages);
  const slice = items.slice((state.page - 1) * PAGE_SIZE, state.page * PAGE_SIZE);

  $('rows').replaceChildren(...slice.map((t) =>
    h('tr', { class: `clickable${t.active ? '' : ' inactive'}`, onclick: () => openEdit(t) },
      h('td', { class: 'sku' }, t.sku),
      h('td', {}, t.brand),
      h('td', {}, t.model),
      h('td', {}, `${formatSize(t)} ${formatService(t)}`),
      h('td', {}, t.type ?? ''),
      h('td', {}, t.vehicleType ?? ''),
      h('td', { class: 'num' }, money(t.mrp)),
      h('td', { class: 'num' }, money(t.price)),
      h('td', { class: `num${t.stock === 0 ? ' zero' : ''}` }, t.stock),
      h('td', {}, t.active ? 'Yes' : 'Hidden'),
      h('td', { class: 'muted' }, [when(t.updatedAt), t.updatedBy].filter(Boolean).join(' by ')),
      h('td', {}, h('button', { class: 'button', type: 'button', 'aria-label': `Edit ${t.sku}` }, 'Edit')))));

  $('no-rows').hidden = items.length > 0;
  $('table').hidden = items.length === 0;
  $('page-info').textContent = `Page ${state.page} of ${pages} (${items.length} tyres)`;
  $('prev').disabled = state.page <= 1;
  $('next').disabled = state.page >= pages;

  const fill = (id, field) => $(id).replaceChildren(...[...new Set(all.map((t) => t[field]).filter(Boolean))].sort().map((value) => h('option', { value })));
  fill('brands', 'brand');
  fill('types', 'type');
  fill('vehicles', 'vehicleType');
}

// ---- Add / edit ------------------------------------------------------------

const editForm = $('edit-form');
const TEXT_FIELDS = ['sku', 'brand', 'model', 'width', 'aspect', 'rim', 'loadIndex', 'speedRating', 'type', 'vehicleType', 'mrp', 'price', 'stock', 'notes'];

function setFieldErrors(errors = []) {
  for (const small of editForm.querySelectorAll('[data-error]')) {
    const error = errors.find((e) => e.field === small.dataset.error || (e.field === 'size' && small.dataset.error === 'width'));
    small.textContent = error?.message ?? '';
    small.closest('label').classList.toggle('invalid', Boolean(error));
  }
}

function openEdit(tyre) {
  state.editing = tyre;
  $('edit-title').textContent = tyre ? `Edit ${tyre.brand} ${tyre.model}` : 'Add tyre';
  for (const name of TEXT_FIELDS) editForm.elements[name].value = tyre?.[name] ?? '';
  editForm.elements.sku.readOnly = Boolean(tyre);
  editForm.elements.runFlat.checked = tyre?.runFlat ?? false;
  editForm.elements.active.checked = tyre?.active ?? true;
  $('delete').hidden = !tyre;
  setFieldErrors();
  showError($('edit-error'), null);
  $('edit-dialog').showModal();
}

editForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const body = Object.fromEntries(TEXT_FIELDS.map((name) => [name, editForm.elements[name].value]));
  body.runFlat = editForm.elements.runFlat.checked;
  body.active = editForm.elements.active.checked;
  try {
    const saved = state.editing
      ? await api(`/tyres/${encodeURIComponent(state.editing.sku)}`, { method: 'PUT', json: body })
      : await api('/tyres', { method: 'POST', json: body });
    $('edit-dialog').close();
    toast(`Saved ${saved.brand} ${saved.model} (${saved.sku})`);
    await loadInventory();
  } catch (err) {
    setFieldErrors(err.code === 'validation_failed' ? err.details : []);
    showError($('edit-error'), err.code === 'validation_failed' ? 'Please correct the highlighted fields.' : err.message);
  }
});

$('delete').addEventListener('click', async () => {
  const t = state.editing;
  if (!t || !confirm(`Delete ${t.brand} ${t.model} ${formatSize(t)} (${t.sku})? This cannot be undone from here.`)) return;
  try {
    await api(`/tyres/${encodeURIComponent(t.sku)}`, { method: 'DELETE' });
    $('edit-dialog').close();
    toast(`Deleted ${t.sku}`);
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

function importUrl(extra) {
  const mode = importForm.elements.mode.value;
  return `/import?${new URLSearchParams({ mode, ...extra })}`;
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
  confirmBox.querySelector('span').textContent = `I understand that ${summary.removed} tyre(s) not in this file will be removed.`;
  $('import-result').hidden = false;
  $('import-apply').disabled = errors.length > 0 || needsConfirm || summary.added + summary.updated + summary.removed === 0;
  if (errors.length) showError($('import-error'), 'Fix the problems in the file and upload it again. Nothing has been changed.');
  else if ($('import-apply').disabled && !needsConfirm) showError($('import-error'), 'This file matches the current inventory. There is nothing to apply.');
}

async function sendImport(extra) {
  const file = $('import-file').files[0];
  if (!file) throw new ApiError(0, { error: { message: 'Choose a file first.' } });
  return api(importUrl(extra), { method: 'POST', body: file, headers: { 'Content-Type': 'application/octet-stream' } });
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
  if (err.status !== 401) toast(err.message, true);
  showLogin();
}
