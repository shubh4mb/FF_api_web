import { ApiError } from '../utils/ApiError.js';

export const ALLOWED_EMAIL_OTP_PURPOSES = ['email_register', 'password_reset'];

/**
 * Validates that an email OTP purpose belongs to the supported allow-list.
 */
export function validateEmailOtpPurpose(purpose = 'email_register') {
  if (typeof purpose !== 'string' || !ALLOWED_EMAIL_OTP_PURPOSES.includes(purpose)) {
    throw new ApiError(400, 'Invalid OTP purpose');
  }
  return purpose;
}

/**
 * Determines whether resendEmailOtp may issue a new OTP and what metadata to preserve.
 * Fails closed when email_register has lost its registration metadata (e.g. after TTL expiry
 * or max failed attempts deleted the pending OTP record).
 */
export function resolveResendOtpState({ purpose, existingOtp, userExists }) {
  const validPurpose = validateEmailOtpPurpose(purpose);

  if (validPurpose === 'email_register') {
    if (!existingOtp || !existingOtp.metadata?.hashedPassword) {
      throw new ApiError(
        410,
        'Your registration session has expired or exceeded attempts. Please submit your registration details again.'
      );
    }
    return {
      shouldSend: true,
      metadata: existingOtp.metadata,
    };
  }

  // password_reset: avoid leaking whether an account exists
  if (!userExists) {
    return {
      shouldSend: false,
      metadata: null,
    };
  }

  return {
    shouldSend: true,
    metadata: null,
  };
}
