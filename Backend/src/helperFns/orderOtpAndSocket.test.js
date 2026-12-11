import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  isCustomerOtpStage,
  isMerchantOtpStage,
  sanitizeOrderForCustomer,
} from "./riderOrderFlowHelper.js";
import { emitOrderUpdate } from "../sockets/order.socket.js";

describe("OTP stage visibility & customer sanitization", () => {
  it("exposes customer OTP only at delivery arrival and before trial completion after selection", () => {
    const trialStages = [
      { orderStatus: "placed", deliveryRiderStatus: "pending", expectedCustomer: false, expectedMerchant: false },
      { orderStatus: "packed", deliveryRiderStatus: "en_route_pickup", expectedCustomer: false, expectedMerchant: true },
      { orderStatus: "in_transit", deliveryRiderStatus: "en_route_delivery", expectedCustomer: false, expectedMerchant: false },
      { orderStatus: "in_transit", deliveryRiderStatus: "at_delivery", expectedCustomer: true, expectedMerchant: false },
      { orderStatus: "try_phase", deliveryRiderStatus: "at_delivery", expectedCustomer: false, expectedMerchant: false },
      { orderStatus: "selection_made", deliveryRiderStatus: "at_delivery", trialPhaseEnd: null, expectedCustomer: true, expectedMerchant: false },
      { orderStatus: "selection_made", deliveryRiderStatus: "at_delivery", trialPhaseEnd: new Date(), expectedCustomer: false, expectedMerchant: false },
      { orderStatus: "return_in_progress", deliveryRiderStatus: "en_route_merchant_return", expectedCustomer: false, expectedMerchant: true },
      { orderStatus: "return_in_progress", deliveryRiderStatus: "at_merchant_return", expectedCustomer: false, expectedMerchant: true },
      { orderStatus: "completed", deliveryRiderStatus: "completed", expectedCustomer: false, expectedMerchant: false },
      { orderStatus: "cancelled", deliveryRiderStatus: "cancelled", expectedCustomer: false, expectedMerchant: false },
    ];

    for (const scenario of trialStages) {
      assert.equal(
        isCustomerOtpStage(scenario),
        scenario.expectedCustomer,
        `isCustomerOtpStage failed for ${scenario.orderStatus}/${scenario.deliveryRiderStatus}`
      );
      assert.equal(
        isMerchantOtpStage(scenario),
        scenario.expectedMerchant,
        `isMerchantOtpStage failed for ${scenario.orderStatus}/${scenario.deliveryRiderStatus}`
      );

      const original = { ...scenario, otp: "9182" };
      const sanitized = sanitizeOrderForCustomer(original);
      assert.equal(sanitized.otp, scenario.expectedCustomer ? "9182" : null);
      assert.equal(original.otp, "9182");
    }

    assert.equal(sanitizeOrderForCustomer(null), null);
  });
});

describe("emitOrderUpdate room-scoped OTP filtering", () => {
  function createMockIo() {
    const emitted = [];
    return {
      emitted,
      to(room) {
        return {
          emit(event, payload) {
            emitted.push({ room, event, payload });
          },
        };
      },
    };
  }

  it("omits otp from shared rooms and sends otp only to the authorized role room", async () => {
    const io = createMockIo();
    await emitOrderUpdate(io, "ord_123", {
      _id: "ord_123",
      userId: "user_1",
      merchantId: "merch_1",
      riderId: "rider_1",
      orderStatus: "packed",
      deliveryRiderStatus: "en_route_pickup",
      otp: "4567",
    });

    const byRoom = new Map(io.emitted.map((e) => [e.room, e.payload]));

    const sharedOrderPayload = byRoom.get("ord_123");
    assert.ok(sharedOrderPayload, "expected emit to shared order room");
    assert.equal("otp" in sharedOrderPayload, false);

    const userPayload = byRoom.get("user:user_1") || byRoom.get("user_1");
    assert.ok(userPayload, "expected emit to user room");
    assert.equal(userPayload.otp, null);

    const merchantPayload = byRoom.get("merchant:merch_1");
    assert.ok(merchantPayload, "expected emit to merchant room");
    assert.equal(merchantPayload.otp, "4567");

    const riderPayload = byRoom.get("rider:rider_1") || byRoom.get("riderSocket:rider_1");
    if (riderPayload) {
      assert.equal("otp" in riderPayload, false);
    }
  });

  it("delivers otp to customer room during selection_made before trialPhaseEnd and clears in merchant/shared rooms", async () => {
    const io = createMockIo();
    await emitOrderUpdate(io, "ord_456", {
      _id: "ord_456",
      userId: "user_2",
      merchantId: "merch_2",
      riderId: "rider_2",
      orderStatus: "selection_made",
      deliveryRiderStatus: "at_delivery",
      trialPhaseEnd: null,
      otp: "7788",
    });

    const byRoom = new Map(io.emitted.map((e) => [e.room, e.payload]));
    assert.equal("otp" in byRoom.get("ord_456"), false);
    assert.equal((byRoom.get("user:user_2") || byRoom.get("user_2")).otp, "7788");
    assert.equal(byRoom.get("merchant:merch_2").otp, null);
  });
});
