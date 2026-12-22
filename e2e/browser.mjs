// Browser checks for the customer and admin interfaces. Not part of `npm test` because it needs a
// browser download. It edits the inventory, so run it against freshly seeded local data:
//
//   npm install --no-save playwright && npx playwright install chromium-headless-shell
//   npm run seed -- --force && npm start          (in another terminal)
//   node e2e/browser.mjs                           (screenshots go to e2e/shots/)
//   npm run seed -- --force                        (restore the sample data)
import { chromium } from 'playwright';
import fs from 'node:fs';
const BASE = process.env.BASE ?? 'http://localhost:8080';
fs.mkdirSync('e2e/shots', { recursive: true });
const b = await chromium.launch();
const problems = [];
const ok = (cond, msg) => { console.log(`${cond ? 'PASS' : 'FAIL'}  ${msg}`); if (!cond) problems.push(msg); };
const watch = (p, name) => { p.on('console', (m) => { if (m.type() === 'error' && !/ERR_INTERNET_DISCONNECTED|status of (401|422)/.test(m.text())) problems.push(`[${name}] console: ${m.text()}`); }); p.on('pageerror', (e) => problems.push(`[${name}] pageerror: ${e.message}`)); };

// ---------- Desktop / landscape kiosk size
let ctx = await b.newContext({ viewport: { width: 1920, height: 1080 } });
let p = await ctx.newPage(); watch(p, 'desktop');
await p.goto(BASE + '/');
await p.waitForSelector('.pg-cell');
ok((await p.textContent('#count')) === '235 tyres', `full catalogue shown: ${await p.textContent('#count')}`);

// ---- Price grid: sizes down the side, brands across the top
const gridShape = () => p.evaluate(() => ({
  rows: document.querySelectorAll('#pg-table tbody tr:not(.pg-rim)').length,
  bands: document.querySelectorAll('#pg-table tbody tr.pg-rim').length,
  brands: [...document.querySelectorAll('#pg-table thead .pg-brand')].map((x) => x.textContent),
}));
ok(await p.getAttribute('#modes .option:nth-child(1)', 'aria-pressed') === 'true', 'tyres open as a price grid');
let shape = await gridShape();
ok(shape.rows === 37 && shape.bands === 9 && shape.brands.length === 10, `all sizes grid: ${shape.rows} sizes in ${shape.bands} rim bands, ${shape.brands.length} brands`);
await p.screenshot({ path: 'e2e/shots/desktop-grid-all.png' });
await p.click('#pg-rims [aria-label^="Rim size 16,"]');
shape = await gridShape();
ok(shape.rows === 8 && shape.bands === 0, `16-inch grid: ${shape.rows} sizes, no bands`);
const rowsOk = await p.evaluate(() => [...document.querySelectorAll('#pg-table tbody tr')].every((tr) => {
  const prices = [...tr.querySelectorAll('.pg-price')].map((x) => Number(x.textContent.replace(/[^\d]/g, '')));
  const best = [...tr.querySelectorAll('.pg-cell.best .pg-price')].map((x) => Number(x.textContent.replace(/[^\d]/g, '')));
  return best.length >= 1 && best.every((v) => v === Math.min(...prices));
}));
ok(rowsOk, 'each size highlights its cheapest brand');
ok(await p.evaluate(() => { const w = document.querySelector('.pg-wrap'); return w.scrollHeight <= w.clientHeight && w.scrollWidth <= w.clientWidth; }), '16-inch grid fits a 1080p screen without scrolling');
await p.screenshot({ path: 'e2e/shots/desktop-grid-16.png' });
await p.click('.pg-cell[aria-label*="2 models"]');
ok((await p.$$('#detail .pg-row')).length === 2, 'tapping a price lists every model of that brand in that size');
await p.screenshot({ path: 'e2e/shots/desktop-grid-cell.png' });
await p.click('#detail .pg-row');
const gridBoxes = await p.$$eval('.pricing dd', (n) => n.map((x) => Number(x.firstChild.textContent.replace(/[^\d]/g, ''))));
ok(gridBoxes.length === 3 && gridBoxes[2] === gridBoxes[0] * 4, 'choosing a model opens its full detail');
await p.keyboard.press('Escape');
await p.click('#pg-types [aria-label^="Tyre type Performance,"]');
ok(/Performance/.test(await p.textContent('#pg-types [aria-pressed="true"]')), 'tyre type narrows the grid');
await p.fill('#q', 'michelin');
shape = await gridShape();
ok(shape.brands.join() === 'Michelin', `search narrows the brand columns: ${shape.brands}`);
await p.click('#home');
ok((await gridShape()).rows === 37, 'start again returns to the full grid');

// ---- The card view is one tap away
await p.click('#modes .option:nth-child(2)');
await p.waitForSelector('.card');
ok(await p.isHidden('#pricegrid') && await p.isVisible('#filters'), 'List shows cards and the filter panel');
await p.screenshot({ path: 'e2e/shots/desktop-home.png' });

await p.fill('#q', 'bri');
await p.waitForSelector('.suggestion');
const first = await p.textContent('.suggestion');
ok(/Brand.*Bridgestone.*tyres/.test(first), `suggestion for "bri": ${first}`);
await p.screenshot({ path: 'e2e/shots/desktop-suggest.png' });
await p.keyboard.press('ArrowDown'); await p.keyboard.press('Enter');
ok((await p.inputValue('#q')) === '', 'typed text cleared after choosing suggestion');
ok(/Brand\s*Bridgestone/.test(await p.textContent('#chips')), 'brand chip added');
const brands = await p.$$eval('#grid .card-brand', (n) => [...new Set(n.map((x) => x.textContent))]);
ok(brands.length === 1 && brands[0] === 'Bridgestone', `only Bridgestone cards: ${brands}`);

await p.click('[aria-label^="Brand Michelin,"]');
await p.click('[aria-label^="Rim size 16,"]');
const sizes = await p.$$eval('#grid .card-size', (n) => n.map((x) => x.firstChild.textContent));
const b2 = await p.$$eval('#grid .card-brand', (n) => [...new Set(n.map((x) => x.textContent))].sort());
ok(sizes.every((s) => s.endsWith('R16')) && b2.join() === 'Bridgestone,Michelin', `OR within brand, AND with rim: ${b2} / ${sizes.length} cards`);
const apolloCount = await p.getAttribute('[aria-label^="Brand Apollo,"]', 'aria-label');
ok(/\d+ tyres?/.test(apolloCount), `other brands keep counts: ${apolloCount}`);
await p.screenshot({ path: 'e2e/shots/desktop-filtered.png' });

await p.click('#home');
ok((await p.textContent('#count')) === '235 tyres', 'logo resets');
await p.click('#modes .option:nth-child(2)');
for (const text of ['205/55 R16', '205 55 16', '2055516']) {
  await p.fill('#q', text);
  const s = await p.$$eval('#grid .card-size', (n) => [...new Set(n.map((x) => x.firstChild.textContent))]);
  ok(s.length === 1 && s[0] === '205/55 R16', `typed "${text}" -> ${s}`);
}
await p.fill('#q', '205');
ok((await p.$$eval('.suggestion-kind', (n) => n.map((x) => x.textContent))).includes('Size'), 'size suggestions offered');
await p.fill('#q', 'zzzz');
ok(await p.isVisible('#empty'), 'empty state shown');
await p.click('#empty-clear');
ok((await p.textContent('#count')) === '235 tyres', 'clear all restores catalogue');
ok(await p.isVisible('.card'), 'clearing filters keeps the chosen view');

await p.selectOption('#sort', 'price-desc');
const prices = await p.$$eval('.price', (n) => n.map((x) => Number(x.textContent.replace(/[^\d]/g, ''))));
ok(prices.every((v, i) => i === 0 || prices[i - 1] >= v), 'sorted high to low');
await p.click('.card');
ok(await p.isVisible('#detail[open]'), 'detail opens');
const boxes = await p.$$eval('.pricing dd', (n) => n.map((x) => Number(x.firstChild.textContent.replace(/[^\d]/g, ''))));
ok(boxes[1] === boxes[0] * 2 && boxes[2] === boxes[0] * 4, `1/2/4 pricing ${boxes}`);
await p.screenshot({ path: 'e2e/shots/desktop-detail.png' });
ok(!(await p.textContent('body')).match(/\bstock: \d|\d+ in stock/i), 'no stock quantity shown');
await p.keyboard.press('Escape');

// ---- Alloy wheels and services tabs
const tabLabels = await p.$$eval('.tab', (n) => n.map((x) => x.firstChild.textContent));
ok(tabLabels.join() === 'Tyres,Alloy wheels,Services', `tabs: ${tabLabels}`);
await p.click('#home');
await p.click('#modes .option:nth-child(2)');
await p.click('[aria-label^="Brand Michelin,"]');
await p.click('.tab:nth-child(2)');
ok((await p.textContent('#count')) === '115 alloy wheels', `alloys tab: ${await p.textContent('#count')}`);
ok(/17 inch/.test(await p.getAttribute('#q', 'placeholder')), 'search placeholder follows the tab');
await p.waitForSelector('.pg-cell');
shape = await gridShape();
ok(shape.rows === 6 && shape.brands.length === 8, `alloy grid: ${shape.rows} wheel sizes, ${shape.brands.length} brands`);
await p.click('#pg-types [aria-label^="Bolt pattern (PCD) 5x114.3,"]');
await p.click('#pg-rims [aria-label^="Wheel size 17,"]');
shape = await gridShape();
ok(shape.rows === 1, `wheel size and bolt pattern narrow the alloy grid: ${shape.rows} row`);
await p.screenshot({ path: 'e2e/shots/desktop-alloy-grid.png' });
const single = await p.$('.pg-cell[aria-label*=" 1 model"]');
if (single) {
  await single.click();
  ok(/confirm this wheel fits/.test(await p.textContent('#detail')), 'a single-model alloy cell opens the wheel detail');
  await p.keyboard.press('Escape');
}
await p.click('#pg-rims .option:nth-child(2)');
await p.click('#pg-types .option:nth-child(2)');
await p.click('#modes .option:nth-child(2)');
await p.waitForSelector('.card');
await p.click('[aria-label^="Wheel size 17,"]');
const wheelSizes = await p.$$eval('#grid .card-size', (n) => [...new Set(n.map((x) => x.textContent.split(' x ')[0]))]);
ok(wheelSizes.join() === '17', `wheel size filter: ${wheelSizes}`);
ok(/Wheel size\s*17"/.test(await p.textContent('#chips')), `alloy chip: ${await p.textContent('#chips')}`);
await p.fill('#q', '5x114');
await p.waitForSelector('.suggestion');
ok(/Bolt pattern.*5x114\.3.*alloy wheel/.test(await p.textContent('.suggestion')), `alloy suggestion: ${await p.textContent('.suggestion')}`);
await p.keyboard.press('ArrowDown'); await p.keyboard.press('Enter');
const pcdTags = await p.$$eval('.card .tag:first-child', (n) => [...new Set(n.map((x) => x.textContent))]);
ok(pcdTags.join() === 'PCD 5x114.3', `bolt pattern filter: ${pcdTags}`);
await p.screenshot({ path: 'e2e/shots/desktop-alloys.png' });
await p.click('.card');
const wheelBoxes = await p.$$eval('.pricing dd', (n) => n.map((x) => Number(x.firstChild.textContent.replace(/[^\d]/g, ''))));
ok(wheelBoxes[1] === wheelBoxes[0] * 4 && wheelBoxes[2] === wheelBoxes[0] * 5, `wheel pricing 1/4/5: ${wheelBoxes}`);
ok(/confirm this wheel fits your car/.test(await p.textContent('#detail')), 'fitment note shown');
await p.screenshot({ path: 'e2e/shots/desktop-alloy-detail.png' });
await p.keyboard.press('Escape');

await p.click('.tab:nth-child(3)');
ok((await p.textContent('#count')) === '16 services', `services tab: ${await p.textContent('#count')}`);
ok(await p.isHidden('#modes'), 'services have no price grid');
await p.click('[aria-label^="Service type Wheel alignment,"]');
ok((await p.$$('.card')).length === 2, 'service type filter');
await p.click('[aria-label^="Service type Wheel alignment,"]');
await p.fill('#q', 'nitrogen');
const servicePrices = await p.$$eval('.card .price', (n) => n.map((x) => x.textContent));
ok(servicePrices.includes('Free') && servicePrices.length === 2, `free service shown as Free: ${servicePrices}`);
await p.fill('#q', '');
ok((await p.$$('.price-from')).length === 3, '"From" prices labelled');
await p.screenshot({ path: 'e2e/shots/desktop-services.png' });
await p.click('.tab:nth-child(1)');
ok(/Brand\s*Michelin/.test(await p.textContent('#chips')), 'each tab keeps its own filters');
ok(await p.getAttribute('#modes .option:nth-child(2)', 'aria-pressed') === 'true', 'each tab keeps its own view');

// touch targets
await p.click('#home');
const small = await p.$$eval('button, select, input, a', (n) => n.filter((x) => x.offsetParent && (x.getBoundingClientRect().height < 43.5 || x.getBoundingClientRect().width < 43.5)).map((x) => x.className || x.id));
ok(small.length === 0, `touch targets >= 44px (${small.slice(0, 5)})`);
await ctx.close();

// ---------- Phone
ctx = await b.newContext({ viewport: { width: 360, height: 740 }, hasTouch: true, isMobile: true });
p = await ctx.newPage(); watch(p, 'phone');
await p.goto(BASE + '/'); await p.waitForSelector('.pg-cell');
ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'phone: the page itself never scrolls sideways');
const sticky = await p.evaluate(async () => { const frame = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))); const w = document.querySelector('.pg-wrap'); const th = document.querySelector('#pg-table tbody tr:not(.pg-rim) th'); const before = Math.round(th.getBoundingClientRect().left); w.scrollLeft = 400; await frame(); const after = Math.round(th.getBoundingClientRect().left); w.scrollLeft = 0; await frame(); return w.scrollWidth > w.clientWidth && before === after; });
ok(sticky, 'phone: brands scroll sideways while the size column stays put');
await p.screenshot({ path: 'e2e/shots/phone-grid.png' });
await p.tap('#modes .option:nth-child(2)');
await p.waitForSelector('.card');
ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'no horizontal scroll at 360px');
const cols = await p.$$eval('.card', (n) => new Set(n.map((x) => x.getBoundingClientRect().left)).size);
ok(cols === 1, 'single column on phone');
await p.screenshot({ path: 'e2e/shots/phone-home.png' });
await p.tap('.tab:nth-child(3)');
ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'services tab fits a phone');
await p.screenshot({ path: 'e2e/shots/phone-services.png' });
await p.tap('.tab:nth-child(1)');
await p.tap('#filters-open');
await p.waitForTimeout(300);
ok(await p.isVisible('#filters-apply'), 'filter panel opens full screen');
await p.tap('[aria-label^="Tyre type All-Terrain,"]');
await p.screenshot({ path: 'e2e/shots/phone-filters.png' });
const applyText = await p.textContent('#filters-apply');
await p.tap('#filters-apply');
await p.waitForTimeout(300);
ok(/Show \d+ tyres/.test(applyText) && (await p.textContent('#filters-badge')) === '1', `apply button "${applyText}", badge 1`);
await p.tap('.card'); await p.screenshot({ path: 'e2e/shots/phone-detail.png' });
ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'no horizontal scroll with dialog');
const small2 = await p.$$eval('button, select, input', (n) => n.filter((x) => x.offsetParent && (x.getBoundingClientRect().height < 43.5 || x.getBoundingClientRect().width < 43.5)).map((x) => x.className || x.id));
ok(small2.length === 0, `phone touch targets (${small2.slice(0, 5)})`);
await ctx.close();

// ---------- 320px
ctx = await b.newContext({ viewport: { width: 320, height: 568 } });
p = await ctx.newPage(); await p.goto(BASE + '/'); await p.waitForSelector('.pg-cell');
ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'no horizontal scroll at 320px');
await ctx.close();

// ---------- Portrait kiosk + idle reset + offline
ctx = await b.newContext({ viewport: { width: 1080, height: 1920 }, hasTouch: true });
p = await ctx.newPage(); watch(p, 'kiosk');
await p.goto(BASE + '/?kiosk=1&idle=10'); await p.waitForSelector('.pg-cell');
ok((await p.$$('a[href]:not(#home)')).length === 0, 'kiosk: no outbound links');
await p.tap('#pg-rims [aria-label^="Rim size 17,"]');
ok(await p.evaluate(() => { const w = document.querySelector('.pg-wrap'); return w.scrollWidth <= w.clientWidth; }), 'portrait kiosk: all 10 brands fit across');
await p.screenshot({ path: 'e2e/shots/kiosk-portrait-grid.png' });
await p.tap('.tab:nth-child(2)');
await p.tap('#pg-rims [aria-label^="Wheel size 18,"]');
await p.tap('.tab:nth-child(1)');
await p.tap('#modes .option:nth-child(2)');
await p.tap('[aria-label^="Brand Pirelli,"]');
await p.fill('#q', 'zero');
await p.tap('.card');
await p.screenshot({ path: 'e2e/shots/kiosk-portrait-detail.png' });
await p.keyboard.press('Escape');
await p.screenshot({ path: 'e2e/shots/kiosk-portrait.png' });
ok((await p.textContent('#count')) !== '235 tyres', 'kiosk: filters applied');
await p.waitForTimeout(11500);
ok((await p.textContent('#count')) === '235 tyres' && (await p.inputValue('#q')) === '' && !(await p.isVisible('#detail[open]')), 'kiosk: idle reset after 10s');
ok(await p.isVisible('#pricegrid') && (await gridShape()).rows === 37, 'kiosk: idle reset returns to the full price grid');
await p.tap('.tab:nth-child(2)');
ok((await p.textContent('#count')) === '115 alloy wheels', 'kiosk: idle reset cleared the alloy filters too');
await p.tap('.tab:nth-child(1)');

await p.waitForFunction(() => navigator.serviceWorker.controller !== null, null, { timeout: 10000 }).catch(() => {});
ok(await p.evaluate(() => navigator.serviceWorker.controller !== null), 'service worker controls the page');
// A returning visitor sees the page at once even while the server is slow to wake up:
// every server response is held for 3 s, but the cached copy is shown straight away.
await p.waitForTimeout(500);
await ctx.route('**/*', async (route) => { await new Promise((r) => setTimeout(r, 3000)); await route.continue().catch(() => {}); });
const slowStart = Date.now();
await p.reload({ waitUntil: 'domcontentloaded' });
await p.waitForSelector('.pg-cell');
const shownAfter = Date.now() - slowStart;
ok(shownAfter < 1500, `cached page shown in ${shownAfter} ms while the server takes 3 s`);
await ctx.unroute('**/*');
await p.waitForTimeout(3500);

// Expired sign-in: the cached page must not hide the server, or the sign-in could never renew.
const pageLoads = [];
await ctx.route('**/api/catalogue', (route) => route.fulfill({ status: 401, body: '' }));
await p.evaluate(() => window.dispatchEvent(new Event('online')));
await p.waitForFunction(() => /sign-in has expired/.test(document.querySelector('#notice').textContent));
await p.waitForFunction(async () => !(await caches.keys()).some((k) => k.startsWith('tyreguru-shell')));
ok(true, 'expired sign-in clears the cached page');
await ctx.route((url) => url.pathname === '/', (route) => (pageLoads.push(Date.now()), route.continue()));
// The idle page may already be reloading itself to renew the sign-in; either reload will do.
await p.reload().catch(() => {});
await p.waitForSelector('.pg-cell');
ok(pageLoads.length >= 1, 'after sign-in expires, the next page load goes to the server (and so through Google sign-in)');
await ctx.unroute('**/api/catalogue');
await ctx.unroute((url) => url.pathname === '/');
await p.reload();
await p.waitForFunction(async () => (await caches.keys()).some((k) => k.startsWith('tyreguru-shell')));
ok(true, 'the cached page is rebuilt once signed in again');

// A new version: an idle kiosk reloads past the cached page to fetch it.
let newVersionLoads = 0;
await ctx.route('**/api/catalogue', async (route) => {
  const { 'if-none-match': _etag, ...headers } = route.request().headers();
  const res = await route.fetch({ headers });
  const body = await res.json();
  await route.fulfill({ response: res, json: { ...body, app: 'new-version' }, headers: { ...res.headers(), etag: '"new-version"' } });
});
await ctx.route((url) => url.pathname === '/', (route) => (newVersionLoads++, route.continue()));
await p.evaluate(() => window.dispatchEvent(new Event('online')));
await p.waitForTimeout(1500);
await p.evaluate(() => window.dispatchEvent(new Event('online')));
await p.waitForEvent('load', { timeout: 15000 }).catch(() => {});
await p.waitForSelector('.pg-cell');
ok(newVersionLoads >= 1, `an idle kiosk reloads from the server when a new version is deployed (${newVersionLoads} page load)`);
await ctx.unroute('**/api/catalogue');
await ctx.unroute((url) => url.pathname === '/');
// Forget the fake version, or the kiosk would rightly reload again once it sees the real one.
await p.evaluate(() => localStorage.clear());
await p.reload();
await p.waitForSelector('.pg-cell');
await p.waitForFunction(async () => (await caches.keys()).some((k) => k.startsWith('tyreguru-shell')) && localStorage.length > 0);
await p.waitForTimeout(500);

await ctx.setOffline(true);
await p.reload(); 
await p.waitForSelector('.pg-cell', { timeout: 15000 });
ok(/Offline/.test(await p.textContent('#notice')), `offline restart works: "${(await p.textContent('#notice')).slice(0, 60)}"`);
await p.fill('#q', 'michelin 225/45 R17');
ok((await p.$$('.pg-cell')).length > 0, 'offline search works');
await p.screenshot({ path: 'e2e/shots/kiosk-offline.png' });
await ctx.setOffline(false);
await ctx.close();

// ---------- Admin
ctx = await b.newContext({ viewport: { width: 1440, height: 900 } });
p = await ctx.newPage(); watch(p, 'admin');
p.on('dialog', (d) => d.accept());
await p.goto(BASE + '/admin/');
await p.waitForSelector('#login-form');
ok(!(await p.isVisible('#app-view')), 'signed out: only sign-in form');
await p.fill('[name=username]', 'admin'); await p.fill('[name=password]', 'wrong'); await p.click('#login-form button');
await p.waitForSelector('#login-error:not([hidden])');
ok(/Incorrect username or password/.test(await p.textContent('#login-error')), 'wrong password rejected');
await p.fill('[name=password]', 'tyrex-admin'); await p.click('#login-form button');
await p.waitForSelector('#rows tr');
ok(/235 tyres/.test(await p.textContent('#summary')), `admin summary: ${await p.textContent('#summary')}`);
await p.screenshot({ path: 'e2e/shots/admin-table.png' });

await p.fill('#filter', 'MICHELIN-PRIMACY4ST-20560R16');
await p.click('#rows tr');
await p.screenshot({ path: 'e2e/shots/admin-edit.png' });
await p.fill('#edit-form [name=price]', '99999');
await p.click('#edit-form button[type=submit]');
await p.waitForSelector('#edit-error:not([hidden])');
ok(/MRP cannot be lower/.test(await p.textContent('[data-error=mrp]')), 'field validation message shown');
await p.fill('#edit-form [name=price]', '8123');
await p.click('#edit-form button[type=submit]');
await p.waitForSelector('#edit-dialog:not([open])', { state: 'attached' });
const cat = await (await fetch(BASE + '/api/catalogue')).json();
ok(cat.items.find((t) => t.sku === 'MICHELIN-PRIMACY4ST-20560R16-92V').price === 8123, 'edited price is in the public catalogue');

// add + delete
await p.click('#add');
await p.fill('#edit-form [name=brand]', 'michelin'); await p.fill('#edit-form [name=model]', 'E2E Test'); await p.fill('#edit-form [name=width]', '205');
await p.fill('#edit-form [name=aspect]', '55'); await p.fill('#edit-form [name=rim]', '16'); await p.fill('#edit-form [name=price]', '5000');
await p.click('#edit-form button[type=submit]');
await p.waitForSelector('#edit-dialog:not([open])', { state: 'attached' });
await p.fill('#filter', 'E2E');
await p.waitForSelector('#rows tr');
ok(/MICHELIN-E2ETEST-20555R16/.test(await p.textContent('#rows')), 'tyre added with generated SKU');
await p.click('#rows tr'); await p.click('#delete');
await p.waitForSelector('#edit-dialog:not([open])', { state: 'attached' });
await p.waitForFunction(() => document.querySelector('#rows').children.length === 0);
ok(true, 'tyre deleted');
await p.fill('#filter', '');

// import preview (xlsx with an error, then good csv)
fs.mkdirSync('e2e/shots', { recursive: true });
fs.writeFileSync('e2e/shots/good.csv', 'Brand,Pattern,Tyre Size,MRP,Price,Qty\nMichelin,Primacy 4 ST,205/60 R16 92V,9550,8000,5\nNewBrand,Model X,195/65 R15 91H,5000,4500,3\n');
fs.writeFileSync('e2e/shots/bad.csv', 'Brand,Pattern,Tyre Size,MRP,Price\nMichelin,Primacy 4 ST,205/60 R16 92V,9550,\nFoo,Bar,weird,1,1\n');
await p.click('#import-open');
await p.setInputFiles('#import-file', 'e2e/shots/bad.csv'); await p.click('#import-preview');
await p.waitForSelector('#import-errors:not([hidden])');
ok((await p.$$('#import-errors tbody tr')).length === 2 && await p.isDisabled('#import-apply'), 'bad file: errors listed, apply disabled');
await p.screenshot({ path: 'e2e/shots/admin-import-errors.png' });
await p.setInputFiles('#import-file', 'e2e/shots/good.csv'); await p.click('#import-preview');
await p.waitForSelector('#import-result:not([hidden])');
const sum = await p.textContent('#import-summary');
ok(/2rows read1to add1to update0unchanged0to remove/.test(sum.replace(/\s/g, '').replace(/rowsread/, 'rows read').replace(/toadd/, 'to add').replace(/toupdate/, 'to update').replace(/toremove/, 'to remove')), `merge preview: ${sum}`);
await p.check('input[value=replace]'); await p.click('#import-preview');
await p.waitForSelector('#confirm-remove:not([hidden])');
ok(await p.isDisabled('#import-apply'), 'replace: apply disabled until confirmed');
await p.screenshot({ path: 'e2e/shots/admin-import-replace.png' });
await p.check('input[value=merge]'); await p.click('#import-preview');
await p.waitForSelector('#import-result:not([hidden])');
await p.click('#import-apply');
await p.waitForSelector('#import-dialog:not([open])', { state: 'attached' });
await p.waitForFunction(() => /236 tyres/.test(document.querySelector('#summary').textContent));
ok(true, 'merge applied: 236 tyres');

// alloys and services
await p.click('#kind-tabs .tab:nth-child(2)');
await p.waitForFunction(() => /115 alloy wheels/.test(document.querySelector('#summary').textContent));
ok((await p.$$eval('#head th', (n) => n.map((x) => x.textContent))).includes('PCD'), 'alloy table columns');
await p.screenshot({ path: 'e2e/shots/admin-alloys.png' });
await p.click('#add');
await p.fill('#edit-form [name=brand]', 'bbs'); await p.fill('#edit-form [name=model]', 'E2E Wheel'); await p.fill('#edit-form [name=diameter]', '99');
await p.fill('#edit-form [name=price]', '20000');
await p.click('#edit-form button[type=submit]');
await p.waitForSelector('#edit-error:not([hidden])');
ok(/between 10 and 26/.test(await p.textContent('[data-error=diameter]')), 'alloy validation message shown');
await p.fill('#edit-form [name=diameter]', '18'); await p.fill('#edit-form [name=pcd]', '5X112');
await p.screenshot({ path: 'e2e/shots/admin-alloy-edit.png' });
await p.click('#edit-form button[type=submit]');
await p.waitForSelector('#edit-dialog:not([open])', { state: 'attached' });
await p.waitForFunction(() => /116 alloy wheels/.test(document.querySelector('#summary').textContent));
const cat2 = await (await fetch(BASE + '/api/catalogue')).json();
const added = cat2.alloys.find((a) => a.model === 'E2E Wheel');
ok(added && added.brand === 'BBS' && added.pcd === '5x112', 'alloy added, brand case aligned, PCD normalised');

await p.click('#kind-tabs .tab:nth-child(3)');
await p.waitForFunction(() => /16 services/.test(document.querySelector('#summary').textContent));
ok(await p.isHidden('#only-out-label'), 'no stock filter for services');
await p.fill('#filter', 'tyre rotation');
await p.click('#rows tr');
await p.fill('#edit-form [name=price]', '350');
await p.click('#edit-form button[type=submit]');
await p.waitForSelector('#edit-dialog:not([open])', { state: 'attached' });
const cat3 = await (await fetch(BASE + '/api/catalogue')).json();
ok(cat3.services.find((x) => x.name === 'Tyre rotation').price === 350, 'edited service price is public');
await p.fill('#filter', '');
fs.writeFileSync('e2e/shots/services.csv', 'Service Type,Service,Charges,Per\nNitrogen,Nitrogen fill,40,per tyre\nDetailing,Tyre dressing,200,per vehicle\n');
await p.click('#import-open');
ok(/service type \(category\), name and price/.test(await p.textContent('#import-help')), 'upload help follows the catalogue');
await p.setInputFiles('#import-file', 'e2e/shots/services.csv'); await p.click('#import-preview');
await p.waitForSelector('#import-result:not([hidden])');
ok(/1to add.*1to update/.test((await p.textContent('#import-summary')).replace(/\s+/g, '').replace('toadd', 'to add').replace('toupdate', 'to update')), `services merge preview: ${(await p.textContent('#import-summary')).replace(/\s+/g, ' ')}`);
await p.screenshot({ path: 'e2e/shots/admin-services-import.png' });
await p.click('#import-apply');
await p.waitForFunction(() => /17 services/.test(document.querySelector('#summary').textContent));
ok(true, 'services upload applied');
await p.click('#kind-tabs .tab:nth-child(1)');
await p.waitForFunction(() => /236 tyres/.test(document.querySelector('#summary').textContent));
ok(true, 'tyres untouched by alloy and service changes');

await p.click('#logout');
await p.waitForSelector('#login-form');
ok((await (await ctx.request.get(BASE + '/api/admin/tyres')).status()) === 401, 'signed out: API refuses');
await ctx.close();

await b.close();
console.log(problems.length ? `\n${problems.length} PROBLEM(S):\n` + problems.join('\n') : '\nALL GOOD');
process.exit(problems.length ? 1 : 0);
