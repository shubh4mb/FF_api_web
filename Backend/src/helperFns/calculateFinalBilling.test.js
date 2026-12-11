import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { calculateFinalBilling } from "./calculateFinalBilling.js";

describe("calculateFinalBilling", () => {
  it("keeps allItemsKept false when all available items are still pending", () => {
    const result = calculateFinalBilling({
      orderItems: [
        {
          price: 350,
          quantity: 1,
          status: "available",
          tryStatus: "pending",
        },
      ],
      deliveryCharge: 22,
      returnCharge: 7,
      discountToApply: 0,
    });

    assert.equal(result.itemsAccepted, 0);
    assert.equal(result.itemsReturned, 0);
    assert.equal(result.allItemsKept, false);
    assert.equal(result.baseAmount, 0);
    assert.equal(result.effectiveReturnCharge, 7);
    assert.equal(result.totalPayable, 29);
  });

  it("matches exact customer payable amount when item is accepted with FREE100 coupon", () => {
    const start = new Date("2026-12-09T06:04:17.782Z");
    const end = new Date("2026-12-09T06:05:27.260Z");

    const result = calculateFinalBilling({
      orderItems: [
        {
          price: 350,
          quantity: 1,
          status: "available",
          tryStatus: "accepted",
        },
      ],
      deliveryCharge: 22,
      returnCharge: 7,
      trialPhaseStart: start,
      trialPhaseEnd: end,
      discountToApply: 100,
      freeWaiting: false,
      freeDelivery: false,
      freeReturn: false,
    });

    assert.equal(result.itemsAccepted, 1);
    assert.equal(result.itemsReturned, 0);
    assert.equal(result.allItemsKept, true);
    assert.equal(result.baseAmount, 350);
    assert.equal(result.effectiveReturnCharge, 0);
    assert.equal(result.returnChargeDeduction, 7);
    assert.equal(result.totalPayable, 272);
  });

  it("does not mark allItemsKept when all items are out_of_stock", () => {
    const result = calculateFinalBilling({
      orderItems: [
        {
          price: 500,
          quantity: 1,
          status: "out_of_stock",
          tryStatus: "pending",
        },
      ],
      deliveryCharge: 22,
      returnCharge: 7,
    });

    assert.equal(result.itemsAccepted, 0);
    assert.equal(result.itemsReturned, 0);
    assert.equal(result.allItemsKept, false);
  });

  it("waives return charge deduction when at least one available item is returned", () => {
    const result = calculateFinalBilling({
      orderItems: [
        {
          price: 350,
          quantity: 1,
          status: "available",
          tryStatus: "accepted",
        },
        {
          price: 450,
          quantity: 1,
          status: "available",
          tryStatus: "returned",
        },
      ],
      deliveryCharge: 22,
      returnCharge: 7,
      discountToApply: 100,
    });

    assert.equal(result.itemsAccepted, 1);
    assert.equal(result.itemsReturned, 1);
    assert.equal(result.allItemsKept, false);
    assert.equal(result.baseAmount, 350);
    assert.equal(result.effectiveReturnCharge, 7);
    assert.equal(result.returnChargeDeduction, 0);
    assert.equal(result.totalPayable, 279);
  });
});
