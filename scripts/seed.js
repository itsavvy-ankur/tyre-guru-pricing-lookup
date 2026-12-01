// Loads the sample tyres, alloy wheels and services from data/ into local file storage.
//   npm run seed            (only if the inventory is empty)
//   npm run seed -- --force (replace whatever is there)
import fs from 'node:fs/promises';
import { loadConfig } from '../server/config.js';
import { mapRows, planImport, readRows } from '../server/import.js';
import { KINDS } from '../server/kinds.js';
import { Repository } from '../server/repository.js';
import { FileStore } from '../server/store.js';

const SAMPLES = [
  [KINDS.tyre, 'sample-inventory.csv'],
  [KINDS.alloy, 'sample-alloys.csv'],
  [KINDS.service, 'sample-services.csv'],
];

const config = loadConfig();
if (config.storage !== 'file') {
  console.error('npm run seed only writes to local file storage. Use the admin upload for Cloud Storage.');
  process.exit(1);
}
const repository = new Repository(new FileStore(config.dataFile));
const { all } = await repository.get();
const existing = Object.values(all).reduce((n, list) => n + list.length, 0);
if (existing && !process.argv.includes('--force')) {
  console.log(`${config.dataFile} already has ${existing} records. Use "npm run seed -- --force" to replace them.`);
  process.exit(0);
}
for (const [kind, file] of SAMPLES) {
  const mapped = mapRows(await readRows(await fs.readFile(new URL(`../data/${file}`, import.meta.url))), kind);
  const plan = planImport([], mapped, { mode: 'replace', user: 'seed', kind });
  if (plan.errors.length) throw new Error(`${file}: ${JSON.stringify(plan.errors.slice(0, 5))}`);
  await repository.mutate(kind, () => plan.items, 'seed');
  console.log(`Seeded ${plan.items.length} sample ${kind.noun}s into ${config.dataFile}`);
}
