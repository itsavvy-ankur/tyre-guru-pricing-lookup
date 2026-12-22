// Password hashing, stateless signed sessions and sign-in throttling.

import crypto from 'node:crypto';
import { promisify } from 'node:util';

const scrypt = promisify(crypto.scrypt);
const KEY_LENGTH = 32;

export async function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const hash = await scrypt(password, salt, KEY_LENGTH);
  return `scrypt$${salt.toString('base64url')}$${hash.toString('base64url')}`;
}

export async function verifyPassword(password, stored) {
  const [scheme, salt, hash] = String(stored ?? '').split('$');
  if (scheme !== 'scrypt' || !salt || !hash) return false;
  const expected = Buffer.from(hash, 'base64url');
  const actual = await scrypt(String(password), Buffer.from(salt, 'base64url'), expected.length || KEY_LENGTH);
  return expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
}

/** Parses "alice:scrypt$..$..,bob:scrypt$..$.." into a Map of username -> hash. */
export function parseAdminUsers(value) {
  const users = new Map();
  for (const entry of String(value ?? '').split(/[,\n]/)) {
    const trimmed = entry.trim();
    if (!trimmed) continue;
    const at = trimmed.indexOf(':');
    const name = trimmed.slice(0, at).trim().toLowerCase();
    const hash = trimmed.slice(at + 1).trim();
    if (at < 1 || !/^scrypt\$[\w-]+\$[\w-]+$/.test(hash)) throw new Error(`ADMIN_USERS entry for "${name || trimmed}" is not in the form username:scrypt$salt$hash`);
    users.set(name, hash);
  }
  return users;
}

// Verified against when the username is unknown, so both failures take the same time.
// Computed on first password sign-in rather than at start-up: deployments behind Identity-Aware
// Proxy never use it, and a slow hash would delay every cold start.
let dummyHash;

export async function checkCredentials(users, username, password) {
  const name = String(username ?? '').trim().toLowerCase();
  const stored = users.get(name);
  dummyHash ??= hashPassword(crypto.randomBytes(16).toString('hex'));
  const ok = await verifyPassword(String(password ?? ''), stored ?? (await dummyHash));
  return ok && stored ? name : null;
}

function sign(payload, secret) {
  return crypto.createHmac('sha256', secret).update(payload).digest('base64url');
}

export function createSession(username, secret, ttlMs, now = Date.now()) {
  const payload = Buffer.from(JSON.stringify({ u: username, exp: now + ttlMs })).toString('base64url');
  return `${payload}.${sign(payload, secret)}`;
}

/** Returns { username, expiresAt } for a valid, unexpired token, otherwise null. */
export function verifySession(token, secret, now = Date.now()) {
  const [payload, signature, extra] = String(token ?? '').split('.');
  if (!payload || !signature || extra !== undefined) return null;
  const expected = Buffer.from(sign(payload, secret));
  const given = Buffer.from(signature);
  if (expected.length !== given.length || !crypto.timingSafeEqual(expected, given)) return null;
  try {
    const { u, exp } = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (typeof u !== 'string' || typeof exp !== 'number' || exp <= now) return null;
    return { username: u, expiresAt: exp };
  } catch {
    return null;
  }
}

/** Counts failed sign-ins per key (network address) inside a sliding window. */
export class LoginThrottle {
  #failures = new Map();
  constructor({ max = 5, windowMs = 15 * 60_000 } = {}) {
    this.max = max;
    this.windowMs = windowMs;
  }
  #recent(key, now) {
    const recent = (this.#failures.get(key) ?? []).filter((t) => now - t < this.windowMs);
    if (recent.length) this.#failures.set(key, recent);
    else this.#failures.delete(key);
    return recent;
  }
  /** Seconds until another attempt is allowed, or 0 when allowed now. */
  retryAfter(key, now = Date.now()) {
    const recent = this.#recent(key, now);
    if (recent.length < this.max) return 0;
    return Math.ceil((recent[0] + this.windowMs - now) / 1000);
  }
  fail(key, now = Date.now()) {
    this.#failures.set(key, [...this.#recent(key, now), now]);
    // Bound memory if many addresses are hammering the endpoint.
    if (this.#failures.size > 10_000) this.#failures.delete(this.#failures.keys().next().value);
  }
  succeed(key) {
    this.#failures.delete(key);
  }
}
