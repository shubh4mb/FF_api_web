import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { buildEmailOtpAddressKey, emailOtpLimiter } from './rateLimit.middleware.js';

describe('rateLimit.middleware', () => {
  it('keys email OTP rate limit by normalized email address when provided', () => {
    assert.equal(
      buildEmailOtpAddressKey({ body: { email: '  User@Example.COM ' }, ip: '1.2.3.4' }),
      'email:user@example.com'
    );
  });

  it('falls back to IP key when email is absent or empty', () => {
    assert.equal(buildEmailOtpAddressKey({ body: {}, ip: '1.2.3.4' }), 'ip:1.2.3.4');
    assert.equal(buildEmailOtpAddressKey({ body: { email: '   ' }, ip: '1.2.3.4' }), 'ip:1.2.3.4');
  });

  it('allows multiple distinct users behind a shared IP without false 429 lockout', async () => {
    const invokeLimiter = (ip, email) =>
      new Promise((resolve) => {
        const req = {
          ip,
          body: { email },
          headers: {},
          app: { get: () => 1 },
        };
        const res = {
          statusCode: 200,
          headers: {},
          setHeader(k, v) {
            this.headers[k.toLowerCase()] = v;
          },
          getHeader(k) {
            return this.headers[k.toLowerCase()];
          },
          status(code) {
            this.statusCode = code;
            return this;
          },
          send(payload) {
            resolve({ statusCode: this.statusCode, payload });
            return this;
          },
          json(payload) {
            resolve({ statusCode: this.statusCode, payload });
            return this;
          },
        };
        emailOtpLimiter(req, res, () => resolve({ statusCode: 200 }));
      });

    for (let i = 0; i < 6; i++) {
      const result = await invokeLimiter('203.0.113.10', `cgnat-user-${i}@example.com`);
      assert.equal(result.statusCode, 200);
    }

    // 6th request for the same email should still be blocked (max 5 per email)
    for (let i = 0; i < 5; i++) {
      const ok = await invokeLimiter('203.0.113.11', 'repeat-target@example.com');
      assert.equal(ok.statusCode, 200);
    }
    const blocked = await invokeLimiter('203.0.113.12', 'repeat-target@example.com');
    assert.equal(blocked.statusCode, 429);
  });
});
