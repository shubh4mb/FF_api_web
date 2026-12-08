import { describe, it } from "node:test";
import assert from "node:assert/strict";
import mongoose from "mongoose";
import {
  cleanOrderId,
  isRiderAssignedToOrder,
  getOrderTerminalGuardMessage,
  hasTrialEnded,
  hasCustomerMadeSelection,
  sanitizeOrderForRider,
  normalizeReturnPhotoMeta,
} from "./riderOrderFlowHelper.js";

describe("riderOrderFlowHelper", () => {
  it("cleans quoted and whitespace-padded order IDs", () => {
    assert.equal(cleanOrderId(' "abc123" '), "abc123");
    assert.equal(cleanOrderId("'xyz'"), "xyz");
    assert.equal(cleanOrderId(null), "");
  });

  it("verifies rider assignment fail-closed", () => {
    const riderA = new mongoose.Types.ObjectId().toString();
    const riderB = new mongoose.Types.ObjectId().toString();
    assert.equal(isRiderAssignedToOrder({ deliveryRiderId: riderA }, riderA), true);
    assert.equal(isRiderAssignedToOrder({ deliveryRiderId: riderA }, riderB), false);
    assert.equal(isRiderAssignedToOrder({}, riderA), false);
  });

  it("returns clear terminal guard messages for cancelled, rejected, and completed orders", () => {
    assert.match(
      getOrderTerminalGuardMessage({ orderStatus: "cancelled", reason: "Admin approved cancellation" }),
      /cancelled/i
    );
    assert.match(
      getOrderTerminalGuardMessage({ orderStatus: "accepted", deliveryRiderStatus: "cancelled" }),
      /cancelled/i
    );
    assert.match(
      getOrderTerminalGuardMessage({ orderStatus: "completed" }),
      /already completed/i
    );
    assert.equal(getOrderTerminalGuardMessage({ orderStatus: "completed" }, { allowCompleted: true }), null);
    assert.equal(getOrderTerminalGuardMessage({ orderStatus: "try_phase" }), null);
  });

  it("detects trial end from trialPhaseEnd, paid status, or post-trial rider/order status", () => {
    assert.equal(hasTrialEnded({ trialPhaseEnd: new Date() }), true);
    assert.equal(hasTrialEnded({ paymentStatus: "paid", trialPhaseEnd: null }), true);
    assert.equal(hasTrialEnded({ deliveryRiderStatus: "returning", trialPhaseEnd: null }), true);
    assert.equal(hasTrialEnded({ orderStatus: "return_in_progress", trialPhaseEnd: null }), true);
    assert.equal(hasTrialEnded({ orderStatus: "try_phase", deliveryRiderStatus: "try_phase", paymentStatus: "pending" }), false);
  });

  it("detects whether customer has finalized keep/return selection", () => {
    assert.equal(
      hasCustomerMadeSelection({
        orderStatus: "try_phase",
        items: [{ tryStatus: "pending" }, { tryStatus: "not-triable" }],
      }),
      false
    );
    assert.equal(
      hasCustomerMadeSelection({
        orderStatus: "try_phase",
        items: [{ tryStatus: "accepted" }, { tryStatus: "pending" }],
      }),
      false
    );
    assert.equal(
      hasCustomerMadeSelection({
        orderStatus: "selection_made",
        items: [{ tryStatus: "accepted" }, { tryStatus: "returned" }],
      }),
      true
    );
    assert.equal(
      hasCustomerMadeSelection({
        orderStatus: "try_phase",
        items: [{ tryStatus: "accepted" }, { tryStatus: "out_of_stock", status: "out_of_stock" }],
      }),
      true
    );
  });

  it("strips otp without mutating the original order object", () => {
    const original = { _id: "1", otp: "1234", orderStatus: "try_phase" };
    const safe = sanitizeOrderForRider(original);
    assert.equal(safe.otp, undefined);
    assert.equal(safe.orderStatus, "try_phase");
    assert.equal(original.otp, "1234");
  });

  it("sanitizes single and batch return photo metadata without invalid ObjectIds or captions", () => {
    const validId1 = new mongoose.Types.ObjectId().toString();
    const validId2 = new mongoose.Types.ObjectId().toString();

    const single = normalizeReturnPhotoMeta({ itemId: "undefined", caption: "INVALID" }, 2);
    assert.deepEqual(single, [
      { itemId: null, caption: "general" },
      { itemId: null, caption: "general" },
    ]);

    const batch = normalizeReturnPhotoMeta(
      {
        metadata: JSON.stringify([
          { itemId: validId1, caption: "FRONT" },
          { itemId: validId2, caption: "tag" },
          { itemId: "not-an-id", caption: "bogus" },
        ]),
      },
      3
    );
    assert.deepEqual(batch, [
      { itemId: validId1, caption: "front" },
      { itemId: validId2, caption: "tag" },
      { itemId: null, caption: "general" },
    ]);
  });
});
