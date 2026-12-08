import rateLimit, { ipKeyGenerator } from 'express-rate-limit';

export function buildEmailOtpAddressKey(req) {
  const rawEmail = req.body?.email;
  if (typeof rawEmail === 'string') {
    const cleanEmail = rawEmail.trim().toLowerCase();
    if (cleanEmail) {
      return `email:${cleanEmail}`;
    }
  }
  return `ip:${ipKeyGenerator(req.ip || '0.0.0.0')}`;
}

const emailOtpIpLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 30, // Broad IP ceiling to accommodate carrier CGNAT / shared Wi-Fi
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    message: 'Too many verification email requests from this network. Please try again in 15 minutes.',
  },
});

const emailOtpPerAddressLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 5, // Max 5 email OTP requests per email address per 15 minutes
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: buildEmailOtpAddressKey,
  message: {
    success: false,
    message: 'Too many verification email requests for this email. Please try again in 15 minutes.',
  },
});

/**
 * Dual rate limiter for email-sending OTP endpoints
 * (registration OTP, resend OTP, forgot-password OTP):
 * caps both per-IP abuse (30 / 15m) and per-email spam (5 / 15m)
 * without locking out unrelated users sharing carrier CGNAT IPs.
 */
export const emailOtpLimiter = (req, res, next) => {
  emailOtpIpLimiter(req, res, (err) => {
    if (err) return next(err);
    return emailOtpPerAddressLimiter(req, res, next);
  });
};
