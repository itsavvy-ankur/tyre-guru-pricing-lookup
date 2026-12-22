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
  // In the background: the instance is already accepting requests.
  const started = Date.now();
  app.locals.warmUp().then((results) => {
    const failed = results.filter((r) => r.status === 'rejected').map((r) => r.reason?.message ?? r.reason);
    console.log(failed.length ? `Warm-up incomplete after ${Date.now() - started} ms: ${failed.join('; ')}` : `Warm-up done in ${Date.now() - started} ms`);
  });
});

// Cloud Run sends SIGTERM before stopping an instance.
process.on('SIGTERM', () => server.close(() => process.exit(0)));
