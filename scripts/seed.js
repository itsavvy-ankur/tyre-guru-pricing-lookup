// Loads data/sample-inventory.csv into local file storage.
//   npm run seed            (only if the inventory is empty)
//   npm run seed -- --force (replace whatever is there)
import fs from 'node:fs/promises';
import { loadConfig } from '../server/config.js';
import { mapRows, planImport, readRows } from '../server/import.js';
import { Repository } from '../server/repository.js';
import { FileStore } from '../server/store.js';

const config = loadConfig();
if (config.storage !== 'file') {
  console.error('npm run seed only writes to local file storage. Use the admin upload for Cloud Storage.');
  process.exit(1);
}
const repository = new Repository(new FileStore(config.dataFile));
const { items } = await repository.get();
if (items.length && !process.argv.includes('--force')) {
  console.log(`${config.dataFile} already has ${items.length} tyres. Use "npm run seed -- --force" to replace them.`);
  process.exit(0);
}
const mapped = mapRows(await readRows(await fs.readFile(new URL('../data/sample-inventory.csv', import.meta.url))));
const plan = planImport([], mapped, { mode: 'replace', user: 'seed' });
if (plan.errors.length) throw new Error(JSON.stringify(plan.errors.slice(0, 5)));
await repository.mutate(() => plan.items, 'seed');
console.log(`Seeded ${plan.items.length} sample tyres into ${config.dataFile}`);
