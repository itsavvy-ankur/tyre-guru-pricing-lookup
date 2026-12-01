import { createApp } from './app.js';
import { ConfigError, loadConfig } from './config.js';
import { Repository } from './repository.js';
import { FileStore, GcsStore } from './store.js';

let config;
try {
  config = loadConfig();
} catch (err) {
  if (!(err instanceof ConfigError)) throw err;
  console.error(`Configuration error: ${err.message}`);
  process.exit(1);
}

const store = config.storage === 'gcs' ? new GcsStore(config.gcsBucket, config.gcsObject) : new FileStore(config.dataFile);
const repository = new Repository(store, { cacheTtlMs: config.cacheTtlMs });
const app = createApp({ repository, config });

const server = app.listen(config.port, () => {
  const where = config.storage === 'gcs' ? `gs://${config.gcsBucket}/${config.gcsObject}` : config.dataFile;
  console.log(`Tyre pricing lookup listening on http://localhost:${config.port} (storage: ${where})`);
  if (config.authMode === 'iap') console.log(`Identity-Aware Proxy mode: ${config.adminEmails.size} inventory admin(s), audience ${config.iapAudience}`);
  if (config.usingDevCredentials) console.warn('WARNING: using the built-in development admin account (admin / tyrex-admin). Set ADMIN_USERS before deploying.');
});

// Cloud Run sends SIGTERM before stopping an instance.
process.on('SIGTERM', () => server.close(() => process.exit(0)));
