// The server loads the inventory (and, behind IAP, Google's keys) right after it starts.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createApp } from '../server/app.js';
import { loadConfig } from '../server/config.js';
import { KINDS } from '../server/kinds.js';
import { Repository } from '../server/repository.js';
import { MemoryStore } from '../server/store.js';

test('warm-up loads the inventory so the first request is served from memory', async () => {
  const store = new MemoryStore();
  await new Repository(store).mutate(KINDS.tyre, () => [{ sku: 'X', active: true, stock: 1 }]);
  let reads = 0;
  const counting = { read: () => (reads++, store.read()), version: () => store.version(), write: (d, v) => store.write(d, v) };
  const repository = new Repository(counting);
  const app = createApp({ repository, config: loadConfig({}) });
  const results = await app.locals.warmUp();
  assert.ok(results.every((r) => r.status === 'fulfilled'));
  assert.equal(reads, 1);
  assert.equal((await repository.get()).all.tyre.length, 1);
  assert.equal(reads, 1, 'served from the warmed cache');
});

test('warm-up never throws, and prefetches IAP keys when behind IAP', async () => {
  const failing = { read: async () => { throw new Error('storage down'); }, version: async () => { throw new Error('storage down'); }, write: async () => {} };
  let prefetched = 0;
  const verifyIap = Object.assign(async () => null, { prefetch: async () => { prefetched++; } });
  const config = loadConfig({ AUTH_MODE: 'iap', IAP_AUDIENCE: '/projects/1/locations/asia-south1/services/s', ADMIN_EMAILS: 'a@gmail.com' });
  const app = createApp({ repository: new Repository(failing), config, verifyIap });
  const results = await app.locals.warmUp();
  assert.deepEqual(results.map((r) => r.status), ['rejected', 'fulfilled']);
  assert.equal(prefetched, 1);
});
