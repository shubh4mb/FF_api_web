import { describe, it, afterEach } from "node:test";
import assert from "node:assert/strict";
import mongoose from "mongoose";
import Offer from "../models/offer.model.js";
import OfferUsage from "../models/offerUsage.model.js";
import {
  applyItemSelectionsOnOrder,
  syncCouponOnOrder,
  recalculateOrderBilling,
} from "./postTrialOrderHelper.js";

function makeMockOrder(overrides = {}) {
  const itemAId = new mongoose.Types.ObjectId();
  const itemBId = new mongoose.Types.ObjectId();
  const items = [
    { _id: itemAId, name: "Shirt A", price: 500, quantity: 1, tryStatus: "pending", status: "available" },
    { _id: itemBId, name: "Jeans B", price: 800, quantity: 1, tryStatus: "pending", status: "available" },
  ];
  items.id = (id) => items.find((i) => i._id.toString() === String(id));

  return {
    _id: new mongoose.Types.ObjectId(),
    userId: new mongoose.Types.ObjectId(),
    merchantId: new mongoose.Types.ObjectId(),
    orderStatus: "try_phase",
    deliveryRiderStatus: "try_phase",
    items,
    deliveryCharge: 60,
    originalDeliveryCharge: 60,
    returnCharge: 40,
    originalReturnCharge: 40,
    appliedOffers: [],
    finalBilling: { deliveryTip: 0 },
    ...overrides,
  };
}

describe("postTrialOrderHelper", () => {
  const restores = [];

  afterEach(() => {
    while (restores.length > 0) {
      const fn = restores.pop();
      fn();
    }
  });

  const stub = (obj, key, impl) => {
    const orig = obj[key];
    obj[key] = impl;
    restores.push(() => {
      obj[key] = orig;
    });
  };

  it("allows keep/return selection before OTP and locks flipping after OTP when selection was made", () => {
    const order = makeMockOrder();
    const [itemA, itemB] = order.items;

    const first = applyItemSelectionsOnOrder(order, [
      { itemId: itemA._id.toString(), tryStatus: "keep" },
      { itemId: itemB._id.toString(), tryStatus: "return", returnReason: "Too tight" },
    ]);
    assert.equal(first.ok, true);
    assert.equal(itemA.tryStatus, "accepted");
    assert.equal(itemB.tryStatus, "returned");
    assert.equal(itemB.returnReason, "Too tight");

    order.orderStatus = "selection_made";
    order.trialPhaseEnd = new Date();

    // Re-submitting the identical selection for payment succeeds
    const sameRes = applyItemSelectionsOnOrder(order, [
      { itemId: itemA._id.toString(), tryStatus: "keep" },
      { itemId: itemB._id.toString(), tryStatus: "returned" },
    ]);
    assert.equal(sameRes.ok, true);

    // Flipping an item after OTP verification is rejected
    const flipRes = applyItemSelectionsOnOrder(order, [
      { itemId: itemA._id.toString(), tryStatus: "returned" },
      { itemId: itemB._id.toString(), tryStatus: "returned" },
    ]);
    assert.equal(flipRes.ok, false);
    assert.equal(flipRes.status, 400);
  });

  it("allows initial selection after OTP if customer had not submitted selection yet", () => {
    const order = makeMockOrder({
      orderStatus: "try_phase",
      trialPhaseEnd: new Date(),
    });
    const [itemA, itemB] = order.items;

    const res = applyItemSelectionsOnOrder(order, [
      { itemId: itemA._id.toString(), tryStatus: "keep" },
      { itemId: itemB._id.toString(), tryStatus: "keep" },
    ]);
    assert.equal(res.ok, true);
    assert.equal(res.keptItemsCount, 2);
  });

  it("enforces targetUserId ownership on personalized referral coupons", async () => {
    const ownerId = new mongoose.Types.ObjectId();
    const otherUserId = new mongoose.Types.ObjectId();
    const offerDoc = {
      _id: new mongoose.Types.ObjectId(),
      title: "Referral Reward: Free Delivery",
      couponCode: "REF-FREEDEL-ABC123",
      type: "FREE_DELIVERY",
      scope: "admin",
      applicableTo: "both",
      requiresCoupon: true,
      targetUserId: ownerId,
      freeDelivery: true,
      freeReturn: true,
      freeWaiting: true,
      maxUsagePerUser: 1,
      isActive: true,
      startDate: new Date(Date.now() - 60_000),
      endDate: new Date(Date.now() + 60_000),
    };

    stub(Offer, "findOne", () => ({
      lean: async () => offerDoc,
    }));
    stub(OfferUsage, "countDocuments", async () => 0);

    const orderWrongUser = makeMockOrder({ userId: otherUserId });
    const wrongRes = await syncCouponOnOrder({
      order: orderWrongUser,
      userId: otherUserId,
      couponCode: "ref-freedel-abc123",
    });
    assert.equal(wrongRes.ok, false);
    assert.match(wrongRes.message, /not valid for your account/i);

    const orderOwner = makeMockOrder({ userId: ownerId });
    const okRes = await syncCouponOnOrder({
      order: orderOwner,
      userId: ownerId,
      couponCode: "ref-freedel-abc123",
    });
    assert.equal(okRes.ok, true);
    assert.equal(orderOwner.couponCode, "REF-FREEDEL-ABC123");
    assert.equal(orderOwner.appliedOffers.length, 1);
    assert.equal(orderOwner.appliedOffers[0].freeDelivery, true);
  });

  it("recalculates billing cleanly with overtime and restores charges when coupon is removed", async () => {
    const freeDelOfferId = new mongoose.Types.ObjectId();
    const start = new Date("2026-12-07T10:00:00.000Z");
    const end = new Date("2026-12-07T10:15:00.000Z"); // 15 mins -> 5 mins overtime -> ₹10

    const order = makeMockOrder({
      orderStatus: "selection_made",
      trialPhaseStart: start,
      trialPhaseEnd: end,
      deliveryCharge: 0, // was made 0 at checkout by coupon
      originalDeliveryCharge: 60,
      returnCharge: 0,
      originalReturnCharge: 40,
      couponCode: "FREEDEL",
      appliedOffers: [
        {
          offerId: freeDelOfferId,
          couponCode: "FREEDEL",
          requiresCoupon: true,
          freeDelivery: true,
          freeReturn: true,
          freeWaiting: true,
        },
      ],
    });
    order.items[0].tryStatus = "accepted"; // ₹500
    order.items[1].tryStatus = "returned";

    stub(Offer, "findById", () => ({
      lean: async () => ({
        _id: freeDelOfferId,
        type: "FREE_DELIVERY",
        freeDelivery: true,
        freeReturn: true,
        freeWaiting: true,
        conditions: {},
      }),
    }));
    stub(OfferUsage, "deleteMany", async () => ({ deletedCount: 1 }));

    const withCoupon = await recalculateOrderBilling({ order });
    assert.equal(withCoupon.billing.overtimePenalty, 0);
    assert.equal(withCoupon.billing.deliveryCharge, 0);
    assert.equal(withCoupon.billing.effectiveReturnCharge, 0);
    assert.equal(withCoupon.billing.totalPayable, 500);

    // Now remove the coupon: original delivery (60), return (40), and overtime (10) restore!
    await syncCouponOnOrder({ order, userId: order.userId, removeCoupon: true });
    const withoutCoupon = await recalculateOrderBilling({ order });
    assert.equal(withoutCoupon.billing.overtimePenalty, 10);
    assert.equal(withoutCoupon.billing.deliveryCharge, 60);
    assert.equal(withoutCoupon.billing.effectiveReturnCharge, 40);
    assert.equal(withoutCoupon.billing.totalPayable, 610);
  });

  it("preserves auto-applied Welcome Free Delivery (even with couponCode='FREEDELIVERY') when applying or removing FREE100", async () => {
    const welcomeOfferId = new mongoose.Types.ObjectId();
    const free100OfferId = new mongoose.Types.ObjectId();

    const order = makeMockOrder({
      orderStatus: "try_phase",
      deliveryCharge: 0,
      originalDeliveryCharge: 93,
      returnCharge: 0,
      originalReturnCharge: 48,
      couponCode: "FREEDELIVERY",
      appliedOffers: [
        {
          offerId: welcomeOfferId,
          title: "Welcome Gift: 2 Free Deliveries",
          couponCode: "FREEDELIVERY",
          type: "FREE_DELIVERY",
          requiresCoupon: false,
          autoApply: true,
          scope: "admin",
          freeDelivery: true,
          freeReturn: true,
          freeWaiting: true,
          conditions: {},
        },
      ],
    });
    order.items[0].tryStatus = "accepted"; // ₹500
    order.items[1].tryStatus = "returned";

    const welcomeOfferDoc = {
      _id: welcomeOfferId,
      title: "Welcome Gift: 2 Free Deliveries",
      couponCode: "FREEDELIVERY",
      type: "FREE_DELIVERY",
      requiresCoupon: false,
      autoApply: true,
      scope: "admin",
      freeDelivery: true,
      freeReturn: true,
      freeWaiting: true,
      conditions: {},
    };
    const free100OfferDoc = {
      _id: free100OfferId,
      title: "100rs free cash",
      couponCode: "FREE100",
      type: "CART_VALUE",
      requiresCoupon: true,
      autoApply: false,
      scope: "admin",
      applicableTo: "try_and_buy",
      discountType: "flat",
      discountValue: 100,
      freeDelivery: false,
      freeReturn: false,
      freeWaiting: false,
      isActive: true,
      startDate: new Date(Date.now() - 60_000),
      endDate: new Date(Date.now() + 60_000),
      conditions: {},
    };

    let deletedUsageOfferIds = [];
    stub(Offer, "findOne", () => ({
      lean: async () => free100OfferDoc,
    }));
    stub(Offer, "findById", (id) => ({
      lean: async () => (String(id) === String(welcomeOfferId) ? welcomeOfferDoc : free100OfferDoc),
    }));
    stub(OfferUsage, "countDocuments", async () => 0);
    stub(OfferUsage, "deleteMany", async (filter) => {
      deletedUsageOfferIds.push(filter?.offerId?.$in || []);
      return { deletedCount: 1 };
    });

    const applyRes = await syncCouponOnOrder({
      order,
      userId: order.userId,
      couponCode: "FREE100",
    });
    assert.equal(applyRes.ok, true);
    assert.equal(deletedUsageOfferIds.length, 0);
    assert.equal(order.appliedOffers.length, 2);

    const afterFree100 = await recalculateOrderBilling({ order });
    assert.equal(afterFree100.hasFreeDelivery, true);
    assert.equal(afterFree100.billing.deliveryCharge, 0);
    assert.equal(afterFree100.billing.effectiveReturnCharge, 0);
    assert.equal(afterFree100.billing.totalPayable, 400); // ₹500 - ₹100 FREE100, ₹0 delivery/return

    // Removing FREE100 later still keeps Welcome Gift Free Delivery intact
    await syncCouponOnOrder({ order, userId: order.userId, removeCoupon: true });
    assert.equal(order.appliedOffers.length, 1);
    assert.equal(String(order.appliedOffers[0].offerId), String(welcomeOfferId));
    const afterRemove = await recalculateOrderBilling({ order });
    assert.equal(afterRemove.billing.deliveryCharge, 0);
    assert.equal(afterRemove.billing.totalPayable, 500);
  });
});
