import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { resolveResendOtpState, validateEmailOtpPurpose } from './emailOtpHelper.js';

describe('emailOtpHelper', () => {
  it('accepts supported email OTP purposes and fails closed on invalid ones', () => {
    assert.equal(validateEmailOtpPurpose('email_register'), 'email_register');
    assert.equal(validateEmailOtpPurpose('password_reset'), 'password_reset');
    assert.throws(() => validateEmailOtpPurpose('phone_login'), /Invalid OTP purpose/);
    assert.throws(() => validateEmailOtpPurpose(null), /Invalid OTP purpose/);
  });

  it('rejects email_register resend when pending OTP or hashedPassword metadata is missing', () => {
    assert.throws(
      () =>
        resolveResendOtpState({
          purpose: 'email_register',
          existingOtp: null,
          userExists: false,
        }),
      /registration session has expired/i
    );

    assert.throws(
      () =>
        resolveResendOtpState({
          purpose: 'email_register',
          existingOtp: { metadata: { name: 'Test' } },
          userExists: false,
        }),
      /registration session has expired/i
    );
  });

  it('preserves metadata when email_register resend has an active pending registration', () => {
    const metadata = { name: 'Test', hashedPassword: '$2b$10$hashedvalue', referralCode: 'FF10' };
    const state = resolveResendOtpState({
      purpose: 'email_register',
      existingOtp: { metadata },
      userExists: false,
    });
    assert.deepEqual(state, { shouldSend: true, metadata });
  });

  it('does not leak non-existent users on password_reset resend and allows existing users', () => {
    assert.deepEqual(
      resolveResendOtpState({
        purpose: 'password_reset',
        existingOtp: null,
        userExists: false,
      }),
      { shouldSend: false, metadata: null }
    );

    assert.deepEqual(
      resolveResendOtpState({
        purpose: 'password_reset',
        existingOtp: null,
        userExists: true,
      }),
      { shouldSend: true, metadata: null }
    );
  });
});
