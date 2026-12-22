// Verifies the signed identity header that Identity-Aware Proxy adds to every request.
// https://cloud.google.com/iap/docs/signed-headers-howto

import crypto from 'node:crypto';

export const IAP_HEADER = 'x-goog-iap-jwt-assertion';
const KEYS_URL = 'https://www.gstatic.com/iap/verify/public_key-jwk';
const ISSUER = 'https://cloud.google.com/iap';
const CLOCK_SKEW_S = 30;

const decode = (part) => JSON.parse(Buffer.from(part, 'base64url').toString('utf8'));

/**
 * Returns verify(token) -> { email } for a valid assertion, or null. A token is valid when it is
 * signed by one of Google's IAP keys, issued for this exact service (audience) and not expired.
 */
export function createIapVerifier({ audience, fetchKeys = defaultFetchKeys, now = () => Date.now() }) {
  let keys = new Map();
  let fetchedAt = 0;

  async function keyFor(kid) {
    // Google rotates these keys; refetch on an unknown key id, but not more than once a minute.
    if (!keys.has(kid) && now() - fetchedAt > 60_000) {
      const jwks = await fetchKeys();
      keys = new Map(jwks.keys.map((jwk) => [jwk.kid, crypto.createPublicKey({ key: jwk, format: 'jwk' })]));
      fetchedAt = now();
    }
    return keys.get(kid) ?? null;
  }

  async function verify(token) {
    const parts = String(token ?? '').split('.');
    if (parts.length !== 3) return null;
    let header;
    let claims;
    try {
      header = decode(parts[0]);
      claims = decode(parts[1]);
    } catch {
      return null;
    }
    if (header.alg !== 'ES256' || typeof header.kid !== 'string') return null;
    const key = await keyFor(header.kid);
    if (!key) return null;
    const signed = crypto.verify('sha256', Buffer.from(`${parts[0]}.${parts[1]}`), { key, dsaEncoding: 'ieee-p1363' }, Buffer.from(parts[2], 'base64url'));
    if (!signed) return null;

    const seconds = now() / 1000;
    if (claims.iss !== ISSUER || claims.aud !== audience) return null;
    if (typeof claims.exp !== 'number' || claims.exp < seconds - CLOCK_SKEW_S) return null;
    if (typeof claims.iat !== 'number' || claims.iat > seconds + CLOCK_SKEW_S) return null;
    if (typeof claims.email !== 'string' || !claims.email.includes('@')) return null;
    return { email: claims.email.toLowerCase() };
  }

  /** Fetches Google's signing keys now, so the first visitor does not wait for them. */
  verify.prefetch = async () => {
    if (!keys.size) await keyFor('');
  };
  return verify;
}

async function defaultFetchKeys() {
  const res = await fetch(KEYS_URL, { signal: AbortSignal.timeout(5000) });
  if (!res.ok) throw new Error(`Could not fetch IAP public keys (${res.status})`);
  return res.json();
}
