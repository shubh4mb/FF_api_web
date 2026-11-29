import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import Order from '../models/order.model.js';
import CourierOrder from '../models/courierOrder.model.js';
import { getDayStartIST, IST_OFFSET_MS } from './weeklyPayoutHelper.js';
import { getApplicableAmount, isItemApplicable } from '../services/offerEngine.js';
import {
  isWarehouseFulfilledOrder,
  checkMerchantOrderAccess,
  buildPlacedOrdersFilter,
  enrichOrderForMerchantView,
} from './orderAccessHelper.js';

describe('Unified Order & CourierOrder schema contracts', () => {
  it('defaults fulfillmentSource to merchant and stores multi-brand warehouse ownership', () => {
    const userId = new mongoose.Types.ObjectId();
    const brandA = new mongoose.Types.ObjectId();
    const brandB = new mongoose.Types.ObjectId();
    const warehouseId = new mongoose.Types.ObjectId();
    const prodA = new mongoose.Types.ObjectId();
    const prodB = new mongoose.Types.ObjectId();

    const regular = new Order({
      userId,
      merchantId: brandA,
      totalAmount: 500,
      items: [{ productId: prodA, name: 'Shirt', price: 500, quantity: 1 }],
    });
    assert.equal(regular.fulfillmentSource, 'merchant');
    assert.equal(regular.constructor.modelName, 'Order');
    assert.equal(regular.validateSync(), undefined);

    const warehouseOrder = new Order({
      userId,
      merchantId: brandA,
      involvedMerchantIds: [brandA, brandB],
      fulfillmentSource: 'warehouse',
      warehouseId,
      warehouseDetails: { name: 'FlashFits Kaloor', code: 'FF-KLR' },
      totalAmount: 1300,
      appliedOffers: [
        { offerId: new mongoose.Types.ObjectId(), scope: 'merchant', merchantId: brandB, discountApplied: 100 },
      ],
      merchantSettlements: [
        { merchantId: brandA, salesAmount: 500, commissionRate: 4, commissionAmount: 20, merchantDiscount: 0, merchantPayout: 480 },
        { merchantId: brandB, salesAmount: 800, commissionRate: 4, commissionAmount: 32, merchantDiscount: 100, merchantPayout: 668 },
      ],
      items: [
        { productId: prodA, warehouseProductId: new mongoose.Types.ObjectId(), merchantId: brandA, name: 'Urbane Tee', price: 500, quantity: 1 },
        { productId: prodB, warehouseProductId: new mongoose.Types.ObjectId(), merchantId: brandB, name: 'Breezo Jeans', price: 800, quantity: 1 },
      ],
    });
    assert.equal(warehouseOrder.fulfillmentSource, 'warehouse');
    assert.equal(warehouseOrder.involvedMerchantIds.length, 2);
    assert.equal(warehouseOrder.items[0].merchantId.toString(), brandA.toString());
    assert.equal(warehouseOrder.items[1].merchantId.toString(), brandB.toString());
    assert.equal(warehouseOrder.constructor.modelName, 'Order');
    assert.equal(warehouseOrder.validateSync(), undefined);
  });

  it('validates CourierOrder with warehouse fulfillment and involvedMerchantIds', () => {
    const brandA = new mongoose.Types.ObjectId();
    const warehouseId = new mongoose.Types.ObjectId();
    const courierOrder = new CourierOrder({
      userId: new mongoose.Types.ObjectId(),
      merchantId: brandA,
      involvedMerchantIds: [brandA],
      fulfillmentSource: 'warehouse',
      warehouseId,
      warehouseDetails: { name: 'FlashFits Kaloor', code: 'FF-KLR' },
      totalAmount: 900,
      totalPayable: 940,
      items: [{ productId: new mongoose.Types.ObjectId(), merchantId: brandA, name: 'Hoodie', price: 900, quantity: 1 }],
    });
    assert.equal(courierOrder.fulfillmentSource, 'warehouse');
    assert.equal(courierOrder.constructor.modelName, 'CourierOrder');
    assert.equal(courierOrder.validateSync(), undefined);
  });
});

describe('Option A multi-brand warehouse offer scoping & IST helpers', () => {
  it('scopes merchant offers strictly to that brand items in a shared warehouse cart', () => {
    const brandA = new mongoose.Types.ObjectId();
    const brandB = new mongoose.Types.ObjectId();
    const brandAOffer = { scope: 'merchant', merchantId: brandA, conditions: {} };
    const adminOffer = { scope: 'admin', conditions: {} };

    const cart = {
      subtotal: 1300,
      merchantTotals: { [brandA.toString()]: 500, [brandB.toString()]: 800 },
      items: [
        { merchantId: brandA, price: 500, quantity: 1 },
        { merchantId: brandB, price: 800, quantity: 1 },
      ],
    };

    assert.equal(isItemApplicable(cart.items[0], brandAOffer), true);
    assert.equal(isItemApplicable(cart.items[1], brandAOffer), false);
    assert.equal(getApplicableAmount(brandAOffer, cart), 500);
    assert.equal(getApplicableAmount(adminOffer, cart), 1300);
  });

  it('computes IST business day start cleanly at 18:30 UTC of previous day', () => {
    const midIstDay = new Date('2026-11-25T10:00:00.000Z'); // 15:30 IST on 2026-11-25
    const start = getDayStartIST(midIstDay);
    assert.equal(start.toISOString(), '2026-11-24T18:30:00.000Z');
    assert.equal(IST_OFFSET_MS, 5.5 * 60 * 60 * 1000);
  });
});

describe('Brand merchant read-only vs warehouse operator role boundaries', () => {
  it('excludes warehouse-fulfilled orders from brand merchant placed-orders filter and includes them for warehouse operators', () => {
    const brandId = new mongoose.Types.ObjectId().toString();
    const warehouseId = new mongoose.Types.ObjectId().toString();

    const brandFilter = buildPlacedOrdersFilter({ accountType: 'brand', warehouseId: null }, brandId);
    assert.deepEqual(brandFilter.fulfillmentSource, { $ne: 'warehouse' });
    assert.ok(Array.isArray(brandFilter.$or));

    const whFilter = buildPlacedOrdersFilter({ accountType: 'warehouse', warehouseId }, brandId);
    assert.equal(whFilter.warehouseId, warehouseId);
    assert.equal(whFilter.fulfillmentSource, 'warehouse');
    assert.equal(whFilter.orderStatus, 'placed');
  });

  it('forbids (403) a brand merchant from operating on a warehouse-fulfilled order while allowing assigned warehouse operator', () => {
    const brandId = new mongoose.Types.ObjectId();
    const warehouseId = new mongoose.Types.ObjectId();
    const otherWarehouseId = new mongoose.Types.ObjectId();

    const warehouseOrder = {
      _id: new mongoose.Types.ObjectId(),
      merchantId: brandId,
      warehouseId,
      fulfillmentSource: 'warehouse',
      orderStatus: 'placed',
    };

    assert.equal(isWarehouseFulfilledOrder(warehouseOrder), true);

    const brandAttempt = checkMerchantOrderAccess(warehouseOrder, {
      _id: brandId,
      accountType: 'brand',
      warehouseId: null,
    });
    assert.equal(brandAttempt.allowed, false);
    assert.equal(brandAttempt.status, 403);

    const wrongWhAttempt = checkMerchantOrderAccess(warehouseOrder, {
      _id: new mongoose.Types.ObjectId(),
      accountType: 'warehouse',
      warehouseId: otherWarehouseId,
    });
    assert.equal(wrongWhAttempt.allowed, false);
    assert.equal(wrongWhAttempt.status, 403);

    const validWhAttempt = checkMerchantOrderAccess(warehouseOrder, {
      _id: new mongoose.Types.ObjectId(),
      accountType: 'warehouse',
      warehouseId,
    });
    assert.equal(validWhAttempt.allowed, true);
    assert.equal(validWhAttempt.isWarehouseOrder, true);
  });

  it('marks warehouse orders canOperate: false, strips pickup OTP, and scopes multi-brand amounts for brand merchants', () => {
    const brandA = new mongoose.Types.ObjectId();
    const brandB = new mongoose.Types.ObjectId();
    const warehouseId = new mongoose.Types.ObjectId();

    const multiBrandWhOrder = {
      _id: new mongoose.Types.ObjectId(),
      merchantId: brandA,
      involvedMerchantIds: [brandA, brandB],
      warehouseId,
      fulfillmentSource: 'warehouse',
      orderStatus: 'completed',
      otp: 4321,
      totalAmount: 1300,
      finalBilling: { baseAmount: 1300 },
      items: [
        { merchantId: brandA, price: 500, quantity: 1, tryStatus: 'accepted' },
        { merchantId: brandB, price: 800, quantity: 1, tryStatus: 'accepted' },
      ],
    };

    const brandAView = enrichOrderForMerchantView(multiBrandWhOrder, brandA, false);
    assert.equal(brandAView.canOperate, false);
    assert.equal(brandAView.otp, undefined);
    assert.equal(brandAView.actualPurchasedAmount, 500);

    const whView = enrichOrderForMerchantView(multiBrandWhOrder, new mongoose.Types.ObjectId(), true);
    assert.equal(whView.canOperate, true);
    assert.equal(whView.otp, 4321);
    assert.equal(whView.actualPurchasedAmount, 1300);
  });
});
