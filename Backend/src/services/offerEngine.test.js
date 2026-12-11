import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import Offer from '../models/offer.model.js';
import OfferUsage from '../models/offerUsage.model.js';
import {
  calculateDiscount,
  isItemApplicable,
  getApplicableAmount,
  validateOfferEligibility,
  recordOfferUsage,
  revertOfferUsage,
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
    OfferUsage.countDocuments = async () => 2;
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
});
