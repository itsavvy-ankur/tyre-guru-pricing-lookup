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

  const authMode = env.AUTH_MODE ?? 'password';
  if (authMode !== 'password' && authMode !== 'iap') throw new ConfigError('AUTH_MODE must be "password" or "iap"');
  if (authMode === 'iap') return { ...base(env, production, storage), ...iapSettings(env) };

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
    ...base(env, production, storage),
    authMode: 'password',
    adminUsers,
    sessionSecret: env.SESSION_SECRET ?? DEV_SESSION_SECRET,
    sessionTtlMs: 8 * 60 * 60_000,
    usingDevCredentials: !env.ADMIN_USERS,
  };
}

/**
 * Settings for running behind Identity-Aware Proxy: Google signs every visitor in, and the
 * people in ADMIN_EMAILS may also manage the inventory. No passwords are involved.
 */
function iapSettings(env) {
  if (!/^\/projects\/\d+\/locations\/[a-z0-9-]+\/services\/[a-z0-9-]+$/.test(env.IAP_AUDIENCE ?? '')) {
    throw new ConfigError('IAP_AUDIENCE is required when AUTH_MODE=iap, in the form /projects/PROJECT_NUMBER/locations/REGION/services/SERVICE_NAME');
  }
  const adminEmails = new Set(String(env.ADMIN_EMAILS ?? '').split(/[,\s]+/).map((e) => e.trim().toLowerCase()).filter(Boolean));
  for (const email of adminEmails) if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new ConfigError(`ADMIN_EMAILS entry "${email}" is not an email address`);
  if (!adminEmails.size) throw new ConfigError('ADMIN_EMAILS is required when AUTH_MODE=iap (comma-separated email addresses of inventory admins)');
  return { authMode: 'iap', iapAudience: env.IAP_AUDIENCE, adminEmails, usingDevCredentials: false };
}

function base(env, production, storage) {
  return {
    production,
    port: Number(env.PORT ?? 8080),
    storage,
    dataFile: env.DATA_FILE ?? '.data/inventory.json',
    gcsBucket: env.GCS_BUCKET ?? null,
    gcsObject: env.GCS_OBJECT ?? 'inventory.json',
    cacheTtlMs: Number(env.CACHE_TTL_MS ?? 30_000),
    display: {
      showroom: env.SHOWROOM_NAME ?? 'Tyrex by TyreGuru',
      currency: env.CURRENCY ?? 'INR',
      locale: env.LOCALE ?? 'en-IN',
      priceNote: env.PRICE_NOTE ?? 'Prices are per tyre. Please confirm the final price and availability with our staff.',
    },
  };
}
