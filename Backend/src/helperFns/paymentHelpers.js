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

/** Whether an Order is awaiting its post-trial final payment rather than the upfront delivery fee. */
export function isFinalOrderPayment(order) {
  return Boolean(order && order.paymentStatus === "delivery_fee_paid" && Number(order.finalBilling?.totalPayable) > 0);
}

/**
 * Normalize an Order or CourierOrder into the payment-status payload expected by the app.
 * @param {object} order
 * @param {'upfront'|'final'|'courier'} kind
 */
export function formatPaymentStatusResponse(order, kind = "upfront") {
  const paid =
    kind === "upfront"
      ? ["delivery_fee_paid", "paid"].includes(order.paymentStatus)
      : order.paymentStatus === "paid";

  const state = paid
    ? "paid"
    : order.orderStatus === "cancelled"
      ? "cancelled"
      : order.paymentFailure?.at
        ? "failed"
        : "pending";

  const failure = paid || !order.paymentFailure
    ? null
    : {
        code: order.paymentFailure.code,
        description: order.paymentFailure.description,
        reason: order.paymentFailure.reason,
      };

  return {
    orderId: order._id,
    paid,
    paymentStatus: order.paymentStatus,
    orderStatus: order.orderStatus,
    state,
    failure,
  };
}
