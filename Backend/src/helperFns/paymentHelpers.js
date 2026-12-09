// Pure helpers for payment finalisation (no I/O, so they are cheap to unit test).
export const SWEEP_REASON = "Payment session expired (abandoned checkout)";

/** First captured payment in a Razorpay "payments of an order" response, or null. */
export function pickCapturedPayment(items = []) {
  return items.find((p) => p?.status === "captured") || null;
}

/** Normalise a Razorpay payment.failed entity into what we store on the order. */
export function describeFailure(payment = {}, source = "webhook") {
  return {
    code: payment.error_code || null,
    description: payment.error_description || null,
    reason: payment.error_reason || null,
    step: payment.error_step || null,
    paymentId: payment.id || null,
    source,
    at: new Date(),
  };
}
