import test from "node:test";
import assert from "node:assert/strict";
import { pickCapturedPayment, describeFailure } from "./paymentHelpers.js";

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
