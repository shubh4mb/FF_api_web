import rateLimit from 'express-rate-limit';

/**
 * Strict IP rate limiter for email-sending OTP endpoints
 * (registration OTP, resend OTP, forgot-password OTP) to prevent
 * email quota exhaustion and abuse.
 */
export const emailOtpLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 5, // Max 5 email OTP requests per IP per 15 minutes
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    message: 'Too many verification email requests from this IP. Please try again in 15 minutes.',
  },
});
