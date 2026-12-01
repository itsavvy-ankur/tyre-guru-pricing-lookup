// Runtime configuration from environment variables.

import { parseAdminUsers } from './auth.js';

// Development-only account: admin / tyrex-admin. Never accepted in production.
const DEV_ADMIN_USERS = 'admin:scrypt$Vdq6ruUrzN8JwgMQCoNgWA$FZb3BJLPPygcukjahVFwsp4dTgFP2Orht7l1M8wg-OA';
const DEV_SESSION_SECRET = 'dev-only-session-secret-do-not-use-in-production';

export class ConfigError extends Error {}

export function loadConfig(env = process.env) {
  const production = env.NODE_ENV === 'production';
  const storage = env.STORAGE ?? 'file';
  if (storage !== 'file' && storage !== 'gcs') throw new ConfigError('STORAGE must be "file" or "gcs"');
  if (storage === 'gcs' && !env.GCS_BUCKET) throw new ConfigError('GCS_BUCKET is required when STORAGE=gcs');

  if (production && !env.ADMIN_USERS) throw new ConfigError('ADMIN_USERS is required in production (see README: admin accounts)');
  if (production && !env.SESSION_SECRET) throw new ConfigError('SESSION_SECRET is required in production');
  if (env.SESSION_SECRET && env.SESSION_SECRET.length < 32) throw new ConfigError('SESSION_SECRET must be at least 32 characters');

  let adminUsers;
  try {
    adminUsers = parseAdminUsers(env.ADMIN_USERS ?? DEV_ADMIN_USERS);
  } catch (err) {
    throw new ConfigError(err.message);
  }
  if (!adminUsers.size) throw new ConfigError('ADMIN_USERS contains no accounts');

  return {
    production,
    port: Number(env.PORT ?? 8080),
    storage,
    dataFile: env.DATA_FILE ?? '.data/inventory.json',
    gcsBucket: env.GCS_BUCKET ?? null,
    gcsObject: env.GCS_OBJECT ?? 'inventory.json',
    cacheTtlMs: Number(env.CACHE_TTL_MS ?? 30_000),
    adminUsers,
    sessionSecret: env.SESSION_SECRET ?? DEV_SESSION_SECRET,
    sessionTtlMs: 8 * 60 * 60_000,
    usingDevCredentials: !env.ADMIN_USERS,
    display: {
      showroom: env.SHOWROOM_NAME ?? 'Tyrex by TyreGuru',
      currency: env.CURRENCY ?? 'INR',
      locale: env.LOCALE ?? 'en-IN',
      priceNote: env.PRICE_NOTE ?? 'Prices are per tyre. Please confirm the final price and availability with our staff.',
    },
  };
}
