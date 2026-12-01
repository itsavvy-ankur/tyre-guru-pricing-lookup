// Exercises the Cloud Storage store against an emulator. Skipped unless STORAGE_EMULATOR_HOST is set:
//   docker run -d --rm -p 4443:4443 fsouza/fake-gcs-server -scheme http -public-host localhost:4443
//   STORAGE_EMULATOR_HOST=http://localhost:4443 npm test
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { KINDS } from '../server/kinds.js';
import { Repository } from '../server/repository.js';
import { ConflictError, GcsStore, NO_VERSION } from '../server/store.js';

const emulator = process.env.STORAGE_EMULATOR_HOST;

test('GcsStore: generation preconditions give optimistic concurrency', { skip: !emulator && 'STORAGE_EMULATOR_HOST not set' }, async () => {
  const bucket = `tyres-${Date.now()}`;
  const created = await fetch(`${emulator}/storage/v1/b?project=test`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: bucket }) });
  assert.ok(created.ok, 'bucket created in emulator');
  const store = new GcsStore(bucket, 'inventory.json');

  assert.deepEqual(await store.read(), { doc: null, version: NO_VERSION });
  const v1 = await store.write({ items: [1] }, NO_VERSION);
  assert.notEqual(v1, NO_VERSION);
  assert.equal(await store.version(), v1);
  await assert.rejects(store.write({ items: [2] }, NO_VERSION), ConflictError, 'create-only write must fail once the object exists');
  const v2 = await store.write({ items: [1, 2] }, v1);
  await assert.rejects(store.write({ items: [3] }, v1), ConflictError, 'stale generation must fail');
  assert.deepEqual(await store.read(), { doc: { items: [1, 2] }, version: v2 });

  const a = new Repository(store);
  const b = new Repository(new GcsStore(bucket, 'inventory.json'));
  await Promise.all([
    a.mutate(KINDS.tyre, (items) => [...items, 'a']),
    b.mutate(KINDS.tyre, (items) => [...items, 'b']),
  ]);
  assert.deepEqual((await a.get({ fresh: true })).all.tyre.toSorted(), [1, 2, 'a', 'b'].toSorted());
});
