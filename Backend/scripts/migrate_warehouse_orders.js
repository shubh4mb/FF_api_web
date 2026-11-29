/**
 * Idempotent migration script: copies existing WarehouseOrder documents
 * into the unified Order (T&B) or CourierOrder (courier) collections while
 * preserving exact _id values and updating ledger orderModel discriminators.
 *
 * Usage: node scripts/migrate_warehouse_orders.js [--dry-run]
 */
import dotenv from 'dotenv';
import mongoose from 'mongoose';
import Order from '../src/models/order.model.js';
import CourierOrder from '../src/models/courierOrder.model.js';
import WeeklyPayout from '../src/models/weeklyPayout.model.js';
import Transaction from '../src/models/transaction.model.js';
import OfferUsage from '../src/models/offerUsage.model.js';
import ProductFlat from '../src/models/productFlat.model.js';

dotenv.config();

const isDryRun = process.argv.includes('--dry-run');
const isVerify = process.argv.includes('--verify');

async function resolveItemMerchants(wo) {
  const variantIds = (wo.items || []).map(i => i.variantId).filter(Boolean);
  const products = variantIds.length
    ? await ProductFlat.find({ _id: { $in: variantIds } }).select('_id merchantId sourceMerchantId').lean()
    : [];
  const productMap = new Map(products.map(p => [p._id.toString(), p.merchantId || p.sourceMerchantId || null]));

  const involvedSet = new Set();
  if (wo.sourceMerchantId) involvedSet.add(wo.sourceMerchantId.toString());

  const mappedItems = (wo.items || []).map(item => {
    const itemMerchantId =
      item.merchantId ||
      (item.variantId ? productMap.get(item.variantId.toString()) : null) ||
      wo.sourceMerchantId ||
      null;
    if (itemMerchantId) involvedSet.add(itemMerchantId.toString());
    return {
      ...item,
      productId: item.productId || item.variantId || null,
      warehouseProductId: item.warehouseProductId || null,
      merchantId: itemMerchantId,
    };
  });

  return {
    mappedItems,
    involvedMerchantIds: Array.from(involvedSet).map(id => new mongoose.Types.ObjectId(id)),
  };
}

async function run() {
  await mongoose.connect(process.env.MONGODB_URI);
  console.log(`Connected to MongoDB (dryRun=${isDryRun})`);

  const warehouseOrders = await mongoose.connection.db.collection('warehouseorders').find({}).toArray();
  console.log(`Found ${warehouseOrders.length} WarehouseOrder documents.`);

  let migratedTB = 0;
  let migratedCourier = 0;
  let skippedExisting = 0;

  for (const wo of warehouseOrders) {
    const isCourier = wo.fulfillmentType === 'courier';
    const TargetModel = isCourier ? CourierOrder : Order;

    const alreadyExists = await TargetModel.exists({ _id: wo._id });
    if (alreadyExists) {
      skippedExisting += 1;
      continue;
    }

    const { mappedItems, involvedMerchantIds } = await resolveItemMerchants(wo);
    const primaryMerchantId = wo.sourceMerchantId || involvedMerchantIds[0] || null;

    const baseDoc = {
      _id: wo._id,
      userId: wo.userId,
      merchantId: primaryMerchantId,
      involvedMerchantIds,
      merchantDetails: wo.merchantDetails || { name: null, phone: null },
      fulfillmentSource: 'warehouse',
      warehouseId: wo.warehouseId,
      warehouseDetails: wo.warehouseDetails || { name: null, code: null },
      items: mappedItems,
      totalAmount: wo.totalAmount || 0,
      deliveryCharge: wo.deliveryCharge || 0,
      deliveryTip: wo.finalBilling?.deliveryTip || 0,
      discount: wo.finalBilling?.discount || 0,
      gst: wo.finalBilling?.gst || 0,
      serviceGST: wo.finalBilling?.serviceGST || 0,
      appliedOffers: wo.appliedOffers || [],
      deliveryLocation: wo.deliveryLocation,
      orderStatus: wo.orderStatus,
      paymentStatus: wo.paymentStatus,
      paymentMethod: wo.paymentMethod || 'online',
      razorpayOrderId: wo.razorpayOrderId,
      razorpayPaymentId: wo.razorpayPaymentId,
      refundAmount: wo.refundAmount || 0,
      refundDetails: wo.refundDetails,
      settlementStatus: wo.settlementStatus || 'unsettled',
      commissionRate: wo.commissionRate ?? 4,
      commissionAmount: wo.commissionAmount || 0,
      merchantPayout: wo.merchantPayout || 0,
      settlementBreakdown: wo.settlementBreakdown,
      reason: wo.reason,
      cancelledBy: wo.cancelledBy,
      cancelledAt: wo.cancelledAt,
      createdAt: wo.createdAt,
      updatedAt: wo.updatedAt,
    };

    if (!isCourier) {
      Object.assign(baseDoc, {
        deliveryRiderId: wo.deliveryRiderId || null,
        deliveryRiderDetails: wo.deliveryRiderDetails || { name: null, phone: null },
        deliveryRiderStatus: wo.deliveryRiderStatus || null,
        customerDeliveryStatus: wo.customerDeliveryStatus || 'placed',
        finalBilling: wo.finalBilling,
        returnCharge: wo.returnCharge || 0,
        originalDeliveryCharge: wo.originalDeliveryCharge ?? wo.deliveryCharge ?? 0,
        originalReturnCharge: wo.originalReturnCharge ?? wo.returnCharge ?? 0,
        waitingTimeCharge: wo.waitingTimeCharge || 0,
        deliveryDistance: wo.deliveryDistance || 0,
        estimatedTime: wo.estimatedTime || 0,
        couponCode: wo.couponCode || null,
        pickupLocation: wo.pickupLocation,
        otp: wo.otp || null,
        returnPhotos: wo.returnPhotos || [],
        packingPhotos: wo.packingPhotos || [],
        trialPhaseStart: wo.trialPhaseStart || null,
        trialPhaseEnd: wo.trialPhaseEnd || null,
        trialPhaseDuration: wo.trialPhaseDuration || 0,
        overtimePenalty: wo.overtimePenalty || 0,
        photoVerified: Boolean(wo.photoVerified),
        hasReportedIssue: Boolean(wo.hasReportedIssue),
        returnIssueId: wo.returnIssueId || null,
        cancellationRequest: wo.cancellationRequest || 'none',
        cancellationRequestReason: wo.cancellationRequestReason || null,
        riderUnresponsiveReport: wo.riderUnresponsiveReport,
        hasUnavailableItems: Boolean(wo.hasUnavailableItems),
        customerCancellationAllowed: Boolean(wo.customerCancellationAllowed),
        unavailableItemsCount: wo.unavailableItemsCount || 0,
      });
    } else {
      Object.assign(baseDoc, {
        totalPayable: wo.finalBilling?.totalPayable ?? (wo.totalAmount + (wo.deliveryCharge || 0)),
        trackingDetails: wo.trackingDetails,
        deliveredAt: wo.deliveredAt,
        returnRequest: wo.returnRequest,
      });
    }

    if (!isDryRun) {
      await TargetModel.collection.insertOne(baseDoc);
    }

    if (isCourier) migratedCourier += 1;
    else migratedTB += 1;
  }

  if (!isDryRun && !isVerify) {
    const tbIds = warehouseOrders.filter(w => w.fulfillmentType !== 'courier').map(w => w._id);
    const courierIds = warehouseOrders.filter(w => w.fulfillmentType === 'courier').map(w => w._id);

    if (tbIds.length > 0) {
      await WeeklyPayout.updateMany(
        { 'orders.orderId': { $in: tbIds }, 'orders.orderModel': 'WarehouseOrder' },
        { $set: { 'orders.$[elem].orderModel': 'Order' } },
        { arrayFilters: [{ 'elem.orderId': { $in: tbIds }, 'elem.orderModel': 'WarehouseOrder' }] }
      );
      await Transaction.updateMany(
        { orderId: { $in: tbIds }, orderModel: 'WarehouseOrder' },
        { $set: { orderModel: 'Order' } }
      );
      await OfferUsage.updateMany(
        { orderId: { $in: tbIds }, orderModel: 'WarehouseOrder' },
        { $set: { orderModel: 'Order' } }
      );
    }
    if (courierIds.length > 0) {
      await WeeklyPayout.updateMany(
        { 'orders.orderId': { $in: courierIds }, 'orders.orderModel': 'WarehouseOrder' },
        { $set: { 'orders.$[elem].orderModel': 'CourierOrder' } },
        { arrayFilters: [{ 'elem.orderId': { $in: courierIds }, 'elem.orderModel': 'WarehouseOrder' }] }
      );
      await Transaction.updateMany(
        { orderId: { $in: courierIds }, orderModel: 'WarehouseOrder' },
        { $set: { orderModel: 'CourierOrder' } }
      );
      await OfferUsage.updateMany(
        { orderId: { $in: courierIds }, orderModel: 'WarehouseOrder' },
        { $set: { orderModel: 'CourierOrder' } }
      );
    }

    // Clear legacy warehouseOrderId field on transactions migrated to Order/CourierOrder
    await Transaction.updateMany(
      { warehouseOrderId: { $ne: null } },
      { $set: { warehouseOrderId: null } }
    );

    // Backfill merchantSettlements on settled warehouse orders missing it
    const ordersMissingMs = await Order.find({
      fulfillmentSource: 'warehouse',
      settlementStatus: 'settled',
      $or: [{ merchantSettlements: { $exists: false } }, { merchantSettlements: { $size: 0 } }],
    }).lean();

    for (const o of ordersMissingMs) {
      if (o.merchantId) {
        await Order.updateOne(
          { _id: o._id },
          {
            $set: {
              merchantSettlements: [{
                merchantId: o.merchantId,
                salesAmount: o.settlementBreakdown?.grossAmount ?? o.finalBilling?.baseAmount ?? o.totalAmount ?? 0,
                commissionRate: o.commissionRate ?? 4,
                commissionAmount: o.commissionAmount ?? 0,
                merchantDiscount: o.settlementBreakdown?.merchantDiscount ?? 0,
                merchantPayout: o.merchantPayout ?? 0,
              }],
            },
          }
        );
      }
    }
  }

  if (isVerify) {
    const tbIds = warehouseOrders.filter(w => w.fulfillmentType !== 'courier').map(w => w._id);
    const crIds = warehouseOrders.filter(w => w.fulfillmentType === 'courier').map(w => w._id);
    const [inOrders, inCouriers, wpLegacy, txLegacyModel, txWhId, ouLegacy, settledMissingMs] = await Promise.all([
      Order.countDocuments({ _id: { $in: tbIds } }),
      CourierOrder.countDocuments({ _id: { $in: crIds } }),
      WeeklyPayout.countDocuments({ 'orders.orderModel': 'WarehouseOrder' }),
      Transaction.countDocuments({ orderModel: 'WarehouseOrder' }),
      Transaction.countDocuments({ warehouseOrderId: { $ne: null } }),
      OfferUsage.countDocuments({ orderModel: 'WarehouseOrder' }),
      Order.countDocuments({
        fulfillmentSource: 'warehouse',
        settlementStatus: 'settled',
        $or: [{ merchantSettlements: { $exists: false } }, { merchantSettlements: { $size: 0 } }],
      }),
    ]);

    const clean =
      inOrders === tbIds.length &&
      inCouriers === crIds.length &&
      wpLegacy === 0 &&
      txLegacyModel === 0 &&
      txWhId === 0 &&
      ouLegacy === 0 &&
      settledMissingMs === 0;

    console.log({
      db: mongoose.connection.name,
      warehouseOrdersTotal: warehouseOrders.length,
      inOrders,
      expectedOrders: tbIds.length,
      inCouriers,
      expectedCouriers: crIds.length,
      wpLegacy,
      txLegacyModel,
      txWhId,
      ouLegacy,
      settledMissingMs,
      clean,
    });
  } else {
    console.log({
      migratedTB,
      migratedCourier,
      skippedExisting,
      dryRun: isDryRun,
    });
  }

  await mongoose.disconnect();
}

run().catch(err => {
  console.error('Migration failed:', err);
  process.exit(1);
});
