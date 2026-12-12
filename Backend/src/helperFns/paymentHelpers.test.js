import test from "node:test";
import assert from "node:assert/strict";
import {
  pickCapturedPayment,
  describeFailure,
  isFinalOrderPayment,
  formatPaymentStatusResponse,
} from "./paymentHelpers.js";

test("pickCapturedPayment ignores failed/authorized attempts and returns the captured one", () => {
  const items = [{ id: "p1", status: "failed" }, { id: "p2", status: "authorized" }, { id: "p3", status: "captured" }];
  assert.equal(pickCapturedPayment(items).id, "p3");
  assert.equal(pickCapturedPayment([{ id: "p1", status: "failed" }]), null);
  assert.equal(pickCapturedPayment(undefined), null);
});

test("describeFailure keeps the fields the app shows", () => {
  const f = describeFailure({ id: "pay_1", error_code: "BAD_REQUEST_ERROR", error_description: "Payment cancelled by user", error_reason: "payment_cancelled", error_step: "payment_authentication" }, "webhook");
  assert.equal(f.code, "BAD_REQUEST_ERROR");
  assert.equal(f.reason, "payment_cancelled");
  assert.equal(f.paymentId, "pay_1");
  assert.ok(f.at instanceof Date);
});

test("isFinalOrderPayment detects post-trial final payment without confusing upfront or paid orders", () => {
  assert.equal(isFinalOrderPayment({ paymentStatus: "delivery_fee_paid", finalBilling: { totalPayable: 999 } }), true);
  assert.equal(isFinalOrderPayment({ paymentStatus: "pending", finalBilling: { totalPayable: 999 } }), false);
  assert.equal(isFinalOrderPayment({ paymentStatus: "paid", finalBilling: { totalPayable: 999 } }), false);
  assert.equal(isFinalOrderPayment({ paymentStatus: "delivery_fee_paid", finalBilling: { totalPayable: 0 } }), false);
  assert.equal(isFinalOrderPayment(null), false);
});

test("formatPaymentStatusResponse distinguishes upfront, final, and courier paid states", () => {
  const deliveryPaidOrder = {
    _id: "ord_1",
    paymentStatus: "delivery_fee_paid",
    orderStatus: "try_phase",
    paymentFailure: { code: "BAD_REQUEST_ERROR", description: "Bank declined", reason: "payment_failed", at: new Date() },
  };
  const upfrontView = formatPaymentStatusResponse(deliveryPaidOrder, "upfront");
  assert.equal(upfrontView.paid, true);
  assert.equal(upfrontView.state, "paid");
  assert.equal(upfrontView.failure, null);

  const finalView = formatPaymentStatusResponse(deliveryPaidOrder, "final");
  assert.equal(finalView.paid, false);
  assert.equal(finalView.state, "failed");
  assert.equal(finalView.failure.description, "Bank declined");

  const paidFinal = formatPaymentStatusResponse({ _id: "ord_1", paymentStatus: "paid", orderStatus: "completed" }, "final");
  assert.equal(paidFinal.paid, true);
  assert.equal(paidFinal.state, "paid");

  const cancelledCourier = formatPaymentStatusResponse({ _id: "c_1", paymentStatus: "pending", orderStatus: "cancelled" }, "courier");
  assert.equal(cancelledCourier.paid, false);
  assert.equal(cancelledCourier.state, "cancelled");
});
