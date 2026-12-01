import assert from 'node:assert/strict';
import { test } from 'node:test';
import { LoginThrottle, checkCredentials, createSession, hashPassword, parseAdminUsers, verifyPassword, verifySession } from '../server/auth.js';

test('passwords are salted and verified', async () => {
  const a = await hashPassword('correct horse');
  const b = await hashPassword('correct horse');
  assert.notEqual(a, b);
  assert.ok(!a.includes('correct'));
  assert.equal(await verifyPassword('correct horse', a), true);
  assert.equal(await verifyPassword('wrong', a), false);
  assert.equal(await verifyPassword('x', 'garbage'), false);
});

test('admin accounts are parsed and checked', async () => {
  const users = parseAdminUsers(`Asha:${await hashPassword('pw-one-long')}, ravi:${await hashPassword('pw-two-long')}`);
  assert.deepEqual([...users.keys()], ['asha', 'ravi']);
  assert.equal(await checkCredentials(users, 'ASHA', 'pw-one-long'), 'asha');
  assert.equal(await checkCredentials(users, 'asha', 'pw-two-long'), null);
  assert.equal(await checkCredentials(users, 'nobody', 'pw-one-long'), null);
  assert.throws(() => parseAdminUsers('asha:plaintext'), /username:scrypt/);
});

test('sessions expire and cannot be forged', () => {
  const secret = 's'.repeat(32);
  const token = createSession('asha', secret, 1000, 10_000);
  assert.deepEqual(verifySession(token, secret, 10_500), { username: 'asha', expiresAt: 11_000 });
  assert.equal(verifySession(token, secret, 11_000), null, 'expired');
  assert.equal(verifySession(token, 'other-secret', 10_500), null, 'wrong key');
  const [payload, sig] = token.split('.');
  const forged = Buffer.from(JSON.stringify({ u: 'root', exp: 99_999 })).toString('base64url');
  assert.equal(verifySession(`${forged}.${sig}`, secret, 10_500), null, 'tampered payload');
  assert.equal(verifySession(`${payload}.`, secret, 10_500), null);
  assert.equal(verifySession(undefined, secret), null);
});

test('throttle blocks after five failures inside the window', () => {
  const throttle = new LoginThrottle({ max: 5, windowMs: 900_000 });
  for (let i = 0; i < 4; i++) throttle.fail('1.2.3.4', 1000 + i);
  assert.equal(throttle.retryAfter('1.2.3.4', 2000), 0);
  throttle.fail('1.2.3.4', 2000);
  assert.equal(throttle.retryAfter('1.2.3.4', 3000), 898);
  assert.equal(throttle.retryAfter('5.6.7.8', 3000), 0, 'other addresses are unaffected');
  assert.equal(throttle.retryAfter('1.2.3.4', 1000 + 900_001), 0, 'window passes');
  throttle.succeed('1.2.3.4');
  assert.equal(throttle.retryAfter('1.2.3.4', 3000), 0);
});
