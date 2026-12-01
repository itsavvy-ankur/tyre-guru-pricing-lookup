import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { KINDS } from '../server/kinds.js';
import { Repository } from '../server/repository.js';
import { ConflictError, FileStore, MemoryStore, NO_VERSION } from '../server/store.js';

const tmpFile = async () => path.join(await fs.mkdtemp(path.join(os.tmpdir(), 'tyre-store-')), 'inventory.json');
const doc = (items) => ({ schemaVersion: 1, items });

for (const [name, make] of [['MemoryStore', async () => new MemoryStore()], ['FileStore', async () => new FileStore(await tmpFile(), { keepBackups: 2 })]]) {
  test(`${name}: versioned writes reject stale writers`, async () => {
    const store = await make();
    assert.deepEqual(await store.read(), { doc: null, version: NO_VERSION });
    const v1 = await store.write(doc([1]), NO_VERSION);
    assert.equal(await store.version(), v1);
    await assert.rejects(store.write(doc([2]), NO_VERSION), ConflictError);
    const v2 = await store.write(doc([1, 2]), v1);
    assert.notEqual(v2, v1);
    assert.deepEqual((await store.read()).doc, doc([1, 2]));
  });
}

test('FileStore keeps a bounded number of backups', async () => {
  const file = await tmpFile();
  const store = new FileStore(file, { keepBackups: 2 });
  let v = NO_VERSION;
  for (let i = 0; i < 5; i++) v = await store.write(doc([i]), v);
  assert.deepEqual((await fs.readdir(path.join(path.dirname(file), 'backups'))).sort(), ['inventory-00000003.json', 'inventory-00000004.json']);
});

test('Repository: simultaneous edits from two instances both persist', async () => {
  const store = new MemoryStore();
  const a = new Repository(store);
  const b = new Repository(store);
  await a.mutate(KINDS.tyre, () => [{ sku: 'X', active: true, stock: 1 }]);
  await Promise.all([
    a.mutate(KINDS.tyre, (items) => [...items, { sku: 'A', active: true, stock: 0 }]),
    b.mutate(KINDS.tyre, (items) => [...items, { sku: 'B', active: true, stock: 0 }]),
    a.mutate(KINDS.tyre, (items) => [...items, { sku: 'C', active: false, stock: 0 }]),
  ]);
  const inv = await a.get({ fresh: true });
  const [items, publicItems] = [inv.all.tyre, inv.public.tyre];
  assert.deepEqual(items.map((t) => t.sku).sort(), ['A', 'B', 'C', 'X']);
  assert.deepEqual(publicItems.map((t) => t.sku).sort(), ['A', 'B', 'X'], 'inactive tyres are not public');
});

test('Repository: reads are cached and revalidated after the TTL', async () => {
  const store = new MemoryStore();
  let reads = 0;
  const counting = { read: () => (reads++, store.read()), version: () => store.version(), write: (d, v) => store.write(d, v) };
  const cached = new Repository(counting, { cacheTtlMs: 60_000 });
  await cached.get();
  await cached.get();
  assert.equal(reads, 1);
  await new Repository(store).mutate(KINDS.tyre, () => [{ sku: 'N', active: true, stock: 1 }]);
  assert.equal((await cached.get()).all.tyre.length, 0, 'served from cache inside the TTL');
  assert.equal((await cached.get({ fresh: true })).all.tyre.length, 1);
});

test('Repository: an aborted change leaves the inventory untouched', async () => {
  const repo = new Repository(new MemoryStore());
  await repo.mutate(KINDS.tyre, () => [{ sku: 'X', active: true, stock: 1 }]);
  await assert.rejects(repo.mutate(KINDS.tyre, () => { throw new Error('invalid'); }), /invalid/);
  assert.equal((await repo.get({ fresh: true })).all.tyre.length, 1);
});
