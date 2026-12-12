import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import Offer from '../models/offer.model.js';
import OfferUsage from '../models/offerUsage.model.js';
import Order from '../models/order.model.js';
import CourierOrder from '../models/courierOrder.model.js';
import {
  calculateDiscount,
  isItemApplicable,
  getApplicableAmount,
  getUserOfferUsage,
  isFirstTimeUser,
  validateOfferEligibility,
  findBestOffers,
  recordOfferUsage,
  revertOfferUsage,
  clearConsumedCartOffersAfterOrder,
} from './offerEngine.js';

describe('offerEngine pure calculations', () => {
  it('caps flat discount at applicable amount', () => {
    assert.equal(calculateDiscount({ discountType: 'flat', discountValue: 100 }, 80), 80);
    assert.equal(calculateDiscount({ discountType: 'flat', discountValue: 100 }, 349), 100);
  });

  it('calculates percentage discount with maxDiscount cap', () => {
    assert.equal(
      calculateDiscount({ discountType: 'percentage', discountValue: 20, maxDiscount: 150 }, 1000),
      150
    );
    assert.equal(
      calculateDiscount({ discountType: 'percentage', discountValue: 20, maxDiscount: null }, 500),
      100
    );
  });

  it('enforces merchant scope in isItemApplicable and sums in getApplicableAmount', () => {
    const merchantA = new mongoose.Types.ObjectId();
    const merchantB = new mongoose.Types.ObjectId();
    const offer = { scope: 'merchant', merchantId: merchantA, conditions: {} };
    const cart = {
      subtotal: 1000,
      items: [
        { merchantId: merchantA, price: 400, quantity: 1 },
        { merchantId: merchantB, price: 600, quantity: 1 },
      ],
    };

    assert.equal(isItemApplicable(cart.items[0], offer), true);
    assert.equal(isItemApplicable(cart.items[1], offer), false);
    assert.equal(getApplicableAmount(offer, cart), 400);
  });
});

describe('validateOfferEligibility skipCartItemCheck behavior', () => {
  const baseOffer = () => ({
    _id: new mongoose.Types.ObjectId(),
    isActive: true,
    startDate: new Date(Date.now() - 60_000),
    endDate: new Date(Date.now() + 60_000),
    maxUsageTotal: null,
    currentUsage: 0,
    maxUsagePerUser: 2,
    scope: 'admin',
    conditions: { minCartValue: 0, firstTimeUserOnly: false },
  });

  it('rejects exhausted per-user offer even when skipCartItemCheck is true', async () => {
    const origCount = OfferUsage.countDocuments;
    const origUsageFind = OfferUsage.find;
    const origOrderFind = Order.find;
    const orderId1 = new mongoose.Types.ObjectId();
    const orderId2 = new mongoose.Types.ObjectId();

    OfferUsage.countDocuments = async () => 2;
    OfferUsage.find = () => ({
      select: () => ({
        lean: async () => [
          { orderId: orderId1, orderModel: 'Order' },
          { orderId: orderId2, orderModel: 'Order' },
        ],
      }),
    });
    Order.find = () => ({
      select: () => ({
        lean: async () => [
          { _id: orderId1, orderStatus: 'completed', paymentStatus: 'paid' },
          { _id: orderId2, orderStatus: 'placed', paymentStatus: 'delivery_fee_paid' },
        ],
      }),
    });
    try {
      const res = await validateOfferEligibility(
        baseOffer(),
        new mongoose.Types.ObjectId(),
        { items: [], subtotal: 0 },
        { skipCartItemCheck: true }
      );
      assert.deepEqual(res, { eligible: false, reason: 'You have already used this offer' });
    } finally {
      OfferUsage.countDocuments = origCount;
      OfferUsage.find = origUsageFind;
      Order.find = origOrderFind;
    }
  });

  it('marks unused general offer eligible during empty-cart browsing when skipCartItemCheck is true', async () => {
    const origCount = OfferUsage.countDocuments;
    OfferUsage.countDocuments = async () => 0;
    try {
      const emptyBrowse = await validateOfferEligibility(
        baseOffer(),
        new mongoose.Types.ObjectId(),
        { items: [], subtotal: 0 },
        { skipCartItemCheck: true }
      );
      assert.deepEqual(emptyBrowse, { eligible: true });

      const strictCart = await validateOfferEligibility(
        baseOffer(),
        new mongoose.Types.ObjectId(),
        { items: [], subtotal: 0 }
      );
      assert.deepEqual(strictCart, {
        eligible: false,
        reason: 'No eligible items in cart for this offer',
      });
    } finally {
      OfferUsage.countDocuments = origCount;
    }
  });
});

describe('recordOfferUsage idempotency', () => {
  it('does not create duplicate OfferUsage or double-increment currentUsage for the same order', async () => {
    const origFindOne = OfferUsage.findOne;
    const origCreate = OfferUsage.create;
    const origUpdate = Offer.findByIdAndUpdate;

    let createdCount = 0;
    let incrementedCount = 0;
    const userId = new mongoose.Types.ObjectId();
    const offerId = new mongoose.Types.ObjectId();
    const orderId = new mongoose.Types.ObjectId();

    OfferUsage.findOne = () => ({
      lean: async () => (createdCount > 0 ? { _id: new mongoose.Types.ObjectId() } : null),
    });
    OfferUsage.create = async (doc) => {
      createdCount += 1;
      return doc;
    };
    Offer.findByIdAndUpdate = async () => {
      incrementedCount += 1;
    };

    try {
      await recordOfferUsage(userId, offerId, orderId, 'Order', 100);
      await recordOfferUsage(userId, offerId, orderId, 'Order', 100);
      assert.equal(createdCount, 1);
      assert.equal(incrementedCount, 1);
    } finally {
      OfferUsage.findOne = origFindOne;
      OfferUsage.create = origCreate;
      Offer.findByIdAndUpdate = origUpdate;
    }
  });
});

describe('revertOfferUsage on cancellation', () => {
  it('deletes OfferUsage records for the cancelled order and decrements Offer.currentUsage', async () => {
    const origFind = OfferUsage.find;
    const origDeleteMany = OfferUsage.deleteMany;
    const origUpdateOne = Offer.updateOne;

    const orderId = new mongoose.Types.ObjectId();
    const offerId1 = new mongoose.Types.ObjectId();
    const offerId2 = new mongoose.Types.ObjectId();

    let deletedFilter = null;
    const decrementedOffers = [];

    OfferUsage.find = (filter) => ({
      session: () => ({
        lean: async () => (filter.orderId === orderId ? [{ offerId: offerId1 }, { offerId: offerId2 }] : []),
      }),
    });
    OfferUsage.deleteMany = (filter) => ({
      session: async () => {
        deletedFilter = filter;
        return { deletedCount: 2 };
      },
    });
    Offer.updateOne = (filter, update) => ({
      session: async () => {
        decrementedOffers.push({ filter, update });
        return { modifiedCount: 1 };
      },
    });

    try {
      const result = await revertOfferUsage(orderId);
      assert.equal(result.revertedCount, 2);
      assert.deepEqual(deletedFilter, { orderId });
      assert.equal(decrementedOffers.length, 2);
      assert.deepEqual(decrementedOffers[0].update, { $inc: { currentUsage: -1 } });
    } finally {
      OfferUsage.find = origFind;
      OfferUsage.deleteMany = origDeleteMany;
      Offer.updateOne = origUpdateOne;
    }
  });

  it('is a no-op when no OfferUsage records exist for the order', async () => {
    const origFind = OfferUsage.find;
    const origDeleteMany = OfferUsage.deleteMany;
    let deleteCalled = false;

    OfferUsage.find = () => ({
      session: () => ({
        lean: async () => [],
      }),
    });
    OfferUsage.deleteMany = () => {
      deleteCalled = true;
      return { session: async () => ({ deletedCount: 0 }) };
    };

    try {
      const result = await revertOfferUsage(new mongoose.Types.ObjectId());
      assert.equal(result.revertedCount, 0);
      assert.equal(deleteCalled, false);
    } finally {
      OfferUsage.find = origFind;
      OfferUsage.deleteMany = origDeleteMany;
    }
  });

  it('transfers OfferUsage to an active sibling CourierOrder when one merchant order in a multi-cart batch cancels', async () => {
    const origUsageFind = OfferUsage.find;
    const origUsageUpdateMany = OfferUsage.updateMany;
    const origUsageDeleteMany = OfferUsage.deleteMany;
    const origCourierFindById = CourierOrder.findById;
    const origCourierFindOne = CourierOrder.findOne;

    const cancelledOrderId = new mongoose.Types.ObjectId();
    const siblingOrderId = new mongoose.Types.ObjectId();
    const offerId = new mongoose.Types.ObjectId();
    let updatedPayload = null;
    let deleteCalled = false;

    OfferUsage.find = () => ({
      session: () => ({
        lean: async () => [{ offerId, orderModel: 'CourierOrder' }],
      }),
    });
    CourierOrder.findById = () => ({
      select: () => ({
        session: () => ({
          lean: async () => ({ _id: cancelledOrderId, razorpayOrderId: 'order_batch_1' }),
        }),
      }),
    });
    CourierOrder.findOne = () => ({
      select: () => ({
        session: () => ({
          lean: async () => ({ _id: siblingOrderId }),
        }),
      }),
    });
    OfferUsage.updateMany = (_filter, update) => ({
      session: async () => {
        updatedPayload = update;
        return { modifiedCount: 1 };
      },
    });
    OfferUsage.deleteMany = () => {
      deleteCalled = true;
      return { session: async () => ({ deletedCount: 1 }) };
    };

    try {
      const result = await revertOfferUsage(cancelledOrderId);
      assert.equal(result.revertedCount, 0);
      assert.equal(result.transferredToOrderId.toString(), siblingOrderId.toString());
      assert.deepEqual(updatedPayload, { $set: { orderId: siblingOrderId } });
      assert.equal(deleteCalled, false);
    } finally {
      OfferUsage.find = origUsageFind;
      OfferUsage.updateMany = origUsageUpdateMany;
      OfferUsage.deleteMany = origUsageDeleteMany;
      CourierOrder.findById = origCourierFindById;
      CourierOrder.findOne = origCourierFindOne;
    }
  });
});

describe('getUserOfferUsage & isFirstTimeUser active order filtering', () => {
  it('ignores OfferUsage records tied to cancelled, rejected, or unpaid abandoned orders and deduplicates multi-cart courier checkouts', async () => {
    const origCount = OfferUsage.countDocuments;
    const origUsageFind = OfferUsage.find;
    const origOrderFind = Order.find;
    const origCourierFind = CourierOrder.find;

    const userId = new mongoose.Types.ObjectId();
    const offerId = new mongoose.Types.ObjectId();

    const cancelledOrderId = new mongoose.Types.ObjectId();
    const abandonedOrderId = new mongoose.Types.ObjectId();
    const activeOrderId = new mongoose.Types.ObjectId();
    const unpaidCourierId = new mongoose.Types.ObjectId();
    const paidCourierBatchA = new mongoose.Types.ObjectId();
    const paidCourierBatchB = new mongoose.Types.ObjectId();

    OfferUsage.countDocuments = async () => 6;
    OfferUsage.find = () => ({
      select: () => ({
        lean: async () => [
          { orderId: cancelledOrderId, orderModel: 'Order' },
          { orderId: abandonedOrderId, orderModel: 'Order' },
          { orderId: activeOrderId, orderModel: 'Order' },
          { orderId: unpaidCourierId, orderModel: 'CourierOrder' },
          { orderId: paidCourierBatchA, orderModel: 'CourierOrder' },
          { orderId: paidCourierBatchB, orderModel: 'CourierOrder' },
        ],
      }),
    });
    Order.find = () => ({
      select: () => ({
        lean: async () => [
          { _id: cancelledOrderId, orderStatus: 'cancelled', paymentStatus: 'delivery_fee_paid' },
          { _id: abandonedOrderId, orderStatus: 'pending', paymentStatus: 'pending' },
          { _id: activeOrderId, orderStatus: 'completed', paymentStatus: 'paid' },
        ],
      }),
    });
    CourierOrder.find = () => ({
      select: () => ({
        lean: async () => [
          { _id: unpaidCourierId, orderStatus: 'placed', paymentStatus: 'pending', razorpayOrderId: 'rzp_unpaid' },
          { _id: paidCourierBatchA, orderStatus: 'confirmed', paymentStatus: 'paid', razorpayOrderId: 'rzp_batch_1' },
          { _id: paidCourierBatchB, orderStatus: 'confirmed', paymentStatus: 'paid', razorpayOrderId: 'rzp_batch_1' },
        ],
      }),
    });

    try {
      const count = await getUserOfferUsage(userId, offerId);
      assert.equal(count, 2); // 1 active Order + 1 deduplicated CourierOrder checkout batch
    } finally {
      OfferUsage.countDocuments = origCount;
      OfferUsage.find = origUsageFind;
      Order.find = origOrderFind;
      CourierOrder.find = origCourierFind;
    }
  });

  it('isFirstTimeUser excludes pending/cancelled/rejected Orders and unpaid CourierOrders', async () => {
    const origOrderCount = Order.countDocuments;
    const origCourierCount = CourierOrder.countDocuments;
    const queries = [];

    Order.countDocuments = async (q) => {
      queries.push({ model: 'Order', q });
      return 0;
    };
    CourierOrder.countDocuments = async (q) => {
      queries.push({ model: 'CourierOrder', q });
      return 0;
    };

    try {
      const res = await isFirstTimeUser(new mongoose.Types.ObjectId());
      assert.equal(res, true);
      assert.deepEqual(queries[0].q.orderStatus, { $nin: ['cancelled', 'rejected', 'pending'] });
      assert.deepEqual(queries[1].q.paymentStatus, { $nin: ['pending', 'failed'] });
    } finally {
      Order.countDocuments = origOrderCount;
      CourierOrder.countDocuments = origCourierCount;
    }
  });
});

describe('findBestOffers selectedOffers & multi-cart offer cleanup', () => {
  it('stacks auto-applied free delivery with selected stackable discount offers and ignores stale selectedOffers', async () => {
    const origOfferFind = Offer.find;
    const origCount = OfferUsage.countDocuments;

    const discountOfferId = new mongoose.Types.ObjectId();
    const freeDelOfferId = new mongoose.Types.ObjectId();
    const staleOtherMerchantOfferId = new mongoose.Types.ObjectId();
    const now = Date.now();

    OfferUsage.countDocuments = async () => 0;
    Offer.find = () => ({
      sort: () => ({
        lean: async () => [
          {
            _id: discountOfferId,
            title: '₹100 OFF',
            type: 'CART_VALUE',
            scope: 'admin',
            applicableTo: 'both',
            benefitType: 'CART',
            discountType: 'flat',
            discountValue: 100,
            maxUsageTotal: null,
            maxUsagePerUser: 5,
            stackable: true,
            isExclusive: false,
            requiresCoupon: false,
            autoApply: true,
            freeDelivery: false,
            isActive: true,
            startDate: new Date(now - 60_000),
            endDate: new Date(now + 60_000),
            conditions: { minCartValue: 0 },
          },
          {
            _id: freeDelOfferId,
            title: '2 Free Deliveries',
            type: 'FREE_DELIVERY',
            scope: 'admin',
            applicableTo: 'both',
            benefitType: 'DELIVERY',
            discountType: 'flat',
            discountValue: 0,
            maxUsageTotal: null,
            maxUsagePerUser: 2,
            stackable: true,
            isExclusive: false,
            requiresCoupon: false,
            autoApply: true,
            freeDelivery: true,
            freeReturn: true,
            freeWaiting: true,
            isActive: true,
            startDate: new Date(now - 60_000),
            endDate: new Date(now + 60_000),
            conditions: { minCartValue: 0 },
          },
        ],
      }),
    });

    try {
      const cartCtx = {
        items: [{ price: 500, quantity: 1 }],
        subtotal: 500,
        totalDeliveryCharge: 40,
        totalReturnCharge: 20,
      };

      const withSelectedDiscount = await findBestOffers(
        new mongoose.Types.ObjectId(),
        cartCtx,
        null,
        [{ offerId: discountOfferId }],
        'try_and_buy'
      );
      assert.equal(withSelectedDiscount.totalDiscount, 100);
      assert.equal(withSelectedDiscount.freeDelivery, true);

      const withStaleSelection = await findBestOffers(
        new mongoose.Types.ObjectId(),
        cartCtx,
        null,
        [{ offerId: staleOtherMerchantOfferId }],
        'try_and_buy'
      );
      assert.equal(withStaleSelection.totalDiscount, 100);
      assert.equal(withStaleSelection.freeDelivery, true);
    } finally {
      Offer.find = origOfferFind;
      OfferUsage.countDocuments = origCount;
    }
  });

  it('clearConsumedCartOffersAfterOrder clears selectedOffers and exhausted coupons while leaving remaining carts intact', async () => {
    const origOfferFindOne = Offer.findOne;
    const origCount = OfferUsage.countDocuments;
    const origUsageFind = OfferUsage.find;
    const origOrderFind = Order.find;

    const userId = new mongoose.Types.ObjectId();
    const merchantB = new mongoose.Types.ObjectId();
    const couponOfferId = new mongoose.Types.ObjectId();
    const orderId = new mongoose.Types.ObjectId();

    let saved = false;
    const mockCartDoc = {
      userId,
      items: [{ merchantId: merchantB, productId: new mongoose.Types.ObjectId() }],
      selectedOffers: [{ offerId: new mongoose.Types.ObjectId() }],
      couponCode: 'REF-FREEDEL-123',
      save: async () => {
        saved = true;
      },
    };
    const mockCartModel = {
      findOne: async () => mockCartDoc,
    };

    Offer.findOne = () => ({
      lean: async () => ({
        _id: couponOfferId,
        scope: 'admin',
        maxUsagePerUser: 1,
      }),
    });
    OfferUsage.countDocuments = async () => 1;
    OfferUsage.find = () => ({
      select: () => ({
        lean: async () => [{ orderId, orderModel: 'Order' }],
      }),
    });
    Order.find = () => ({
      select: () => ({
        lean: async () => [{ _id: orderId, orderStatus: 'placed', paymentStatus: 'delivery_fee_paid' }],
      }),
    });

    try {
      await clearConsumedCartOffersAfterOrder({ CartModel: mockCartModel, userId });
      assert.equal(saved, true);
      assert.deepEqual(mockCartDoc.selectedOffers, []);
      assert.equal(mockCartDoc.couponCode, null);
    } finally {
      Offer.findOne = origOfferFindOne;
      OfferUsage.countDocuments = origCount;
      OfferUsage.find = origUsageFind;
      Order.find = origOrderFind;
    }
  });
});
