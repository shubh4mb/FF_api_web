import Order from '../../models/order.model.js';
import CourierOrder from '../../models/courierOrder.model.js';
import Merchant from '../../models/merchant.model.js';
import Warehouse from '../../models/warehouse.model.js';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { ApiError } from '../../utils/ApiError.js';
import { ApiResponse } from '../../utils/ApiResponse.js';
import { getIO } from '../../config/socket.js';
import { emitOrderUpdate } from '../../sockets/order.socket.js';
import { emitWarehouseOrderUpdate } from '../../sockets/warehouseOrder.socket.js';
import { enqueueOrder } from '../../helperFns/orderFns.js';
import { inferZone } from '../../utils/zoneInfer.js';
import { notifyOrderEvent } from '../../helperFns/notificationHelper.js';
import { cancelAndCleanupOrder } from '../../helperFns/orderCancellationHelper.js';
import { settleOrder } from '../../helperFns/orderSettlement.js';
import { getDayStartIST } from '../../helperFns/weeklyPayoutHelper.js';
import mongoose from 'mongoose';

const findAdminWarehouseOrder = async (orderId, session = null) => {
  const applySession = (q) => (session ? q.session(session) : q);
  let order = await applySession(Order.findById(orderId));
  if (order) return { order, isCourier: false };

  order = await applySession(CourierOrder.findById(orderId));
  if (order) return { order, isCourier: true };

  return { order: null, isCourier: false };
};

/**
 * GET /admin/warehouse/orders
 * List all warehouse-fulfilled orders with filters
 */
export const getAllWarehouseOrders = asyncHandler(async (req, res) => {
  const {
    warehouseId,
    fulfillmentType,
    orderStatus,
    settlementStatus,
    page = 1,
    limit = 20,
  } = req.query;

  const baseFilter = { fulfillmentSource: 'warehouse' };
  if (warehouseId) baseFilter.warehouseId = warehouseId;
  if (orderStatus) {
    baseFilter.orderStatus = orderStatus;
  } else {
    baseFilter.orderStatus = { $ne: 'pending' };
  }
  if (settlementStatus) baseFilter.settlementStatus = settlementStatus;

  const skip = (Number(page) - 1) * Number(limit);
  const includeTB = !fulfillmentType || fulfillmentType === 'try_and_buy';
  const includeCourier = !fulfillmentType || fulfillmentType === 'courier';

  const [tbOrders, courierOrders] = await Promise.all([
    includeTB
      ? Order.find(baseFilter)
          .populate('userId', 'name phone phoneNumber')
          .populate('warehouseId', 'name code')
          .populate('merchantId', 'shopName')
          .populate('involvedMerchantIds', 'shopName')
          .sort({ createdAt: -1 })
          .lean()
      : [],
    includeCourier
      ? CourierOrder.find(baseFilter)
          .populate('userId', 'name phone phoneNumber')
          .populate('warehouseId', 'name code')
          .populate('merchantId', 'shopName')
          .populate('involvedMerchantIds', 'shopName')
          .sort({ createdAt: -1 })
          .lean()
      : [],
  ]);

  const merged = [
    ...tbOrders.map((o) => ({
      ...o,
      fulfillmentType: 'try_and_buy',
      sourceMerchantId: o.merchantId || o.sourceMerchantId,
    })),
    ...courierOrders.map((o) => ({
      ...o,
      fulfillmentType: 'courier',
      sourceMerchantId: o.merchantId || o.sourceMerchantId,
    })),
  ].sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));

  const total = merged.length;
  const orders = merged.slice(skip, skip + Number(limit));

  return res
    .status(200)
    .json(new ApiResponse(200, { orders, total, page: Number(page), limit: Number(limit) }, 'Orders retrieved'));
});

/**
 * GET /admin/warehouse/orders/:orderId
 * Get full detail of a single warehouse order
 */
export const getWarehouseOrderById = asyncHandler(async (req, res) => {
  const { orderId } = req.params;
  let order = await Order.findById(orderId)
    .populate('userId', 'name phone phoneNumber email')
    .populate('warehouseId', 'name code address')
    .populate('merchantId', 'shopName phoneNumber email')
    .populate('involvedMerchantIds', 'shopName phoneNumber')
    .populate('deliveryRiderId', 'name phone')
    .lean();

  if (order) {
    order.fulfillmentType = 'try_and_buy';
    order.sourceMerchantId = order.merchantId;
  } else {
    order = await CourierOrder.findById(orderId)
      .populate('userId', 'name phone phoneNumber email')
      .populate('warehouseId', 'name code address')
      .populate('merchantId', 'shopName phoneNumber email')
      .populate('involvedMerchantIds', 'shopName phoneNumber')
      .lean();
    if (order) {
      order.fulfillmentType = 'courier';
      order.sourceMerchantId = order.merchantId;
    }
  }

  if (!order) throw new ApiError(404, 'Warehouse order not found');

  return res.status(200).json(new ApiResponse(200, { order }, 'Order retrieved'));
});

/**
 * PATCH /admin/warehouse/orders/:orderId/accept
 * Admin accepts warehouse order -> queues for rider matching (if T&B) or confirms (if courier).
 */
export const adminAcceptWarehouseOrder = asyncHandler(async (req, res) => {
  const { orderId } = req.params;
  const { order, isCourier } = await findAdminWarehouseOrder(orderId);
  if (!order) throw new ApiError(404, 'Warehouse order not found');

  if (order.orderStatus !== 'placed') {
    throw new ApiError(400, `Cannot accept order in status: ${order.orderStatus}`);
  }

  order.orderStatus = isCourier ? 'confirmed' : 'accepted';
  order.customerDeliveryStatus = 'accepted';

  // Queue for rider assignment if Try & Buy
  if (!isCourier) {
    const pickupCoords = order.pickupLocation?.coordinates;
    const deliveryCoords = order.deliveryLocation?.coordinates;

    if (pickupCoords && deliveryCoords) {
      const zoneId = await inferZone(pickupCoords[1], pickupCoords[0]);
      const merchantOrWh = order.merchantId || order.sourceMerchantId || order.warehouseId;

      const queueResult = await enqueueOrder({
        orderId: order._id.toString(),
        merchantId: merchantOrWh.toString(),
        zoneId,
        pickupLat: pickupCoords[1],
        pickupLng: pickupCoords[0],
        customerLat: deliveryCoords[1],
        customerLng: deliveryCoords[0],
        isWarehouseOrder: true,
      });

      if (queueResult?.success) {
        order.deliveryRiderStatus = 'queued';
        if (order.queuedZone !== undefined) order.queuedZone = queueResult.zoneId;
      }
    }
  }

  await order.save();

  try {
    const io = getIO();
    emitOrderUpdate(io, order._id.toString(), order);
    if (order.warehouseId) {
      await emitWarehouseOrderUpdate(io, order.warehouseId, order._id.toString(), order);
    }
  } catch (socketErr) {
    console.error('Socket emit error in adminAcceptWarehouseOrder:', socketErr);
  }

  try {
    notifyOrderEvent('customer', 'order_accepted', {
      userId: order.userId,
      orderId: order._id,
    });
  } catch (notifErr) {
    console.error('Customer notification error in adminAcceptWarehouseOrder:', notifErr);
  }

  return res
    .status(200)
    .json(new ApiResponse(200, { order }, 'Order accepted and queued for fulfillment'));
});

/**
 * PATCH /admin/warehouse/orders/:orderId/reject
 * Admin rejects warehouse order -> releases stock, refunds user wallet if applicable.
 */
export const adminRejectWarehouseOrder = asyncHandler(async (req, res) => {
  const { orderId } = req.params;
  const { reason } = req.body;

  const result = await cancelAndCleanupOrder({
    orderId,
    cancelledBy: 'admin',
    reason: reason || 'Rejected by warehouse admin',
    action: 'rejected',
    req,
  });

  if (!result.success) {
    throw new ApiError(result.statusCode || 400, result.error || 'Failed to reject warehouse order');
  }

  return res
    .status(200)
    .json(
      new ApiResponse(
        200,
        { order: result.order, refundAmount: result.refundAmount },
        'Order rejected, stock released, and resources cleaned up'
      )
    );
});

/**
 * PATCH /admin/warehouse/orders/:orderId/pack
 * Admin marks warehouse order packed -> generates OTP for rider pickup, notifies rider.
 */
export const adminPackWarehouseOrder = asyncHandler(async (req, res) => {
  const { orderId } = req.params;
  const { order } = await findAdminWarehouseOrder(orderId);
  if (!order) throw new ApiError(404, 'Warehouse order not found');

  order.orderStatus = 'packed';
  order.otp = String(Math.floor(1000 + Math.random() * 9000));

  await order.save();

  try {
    const io = getIO();
    emitOrderUpdate(io, order._id.toString(), order);
    if (order.warehouseId) {
      await emitWarehouseOrderUpdate(io, order.warehouseId, order._id.toString(), order);
    }
  } catch (socketErr) {
    console.error('Socket emit error in adminPackWarehouseOrder:', socketErr);
  }

  if (order.deliveryRiderId) {
    try {
      notifyOrderEvent('rider', 'pickup_ready', {
        riderId: order.deliveryRiderId,
        orderId: order._id,
      });
    } catch (notifErr) {
      console.error('Rider notification error in adminPackWarehouseOrder:', notifErr);
    }
  }

  return res
    .status(200)
    .json(new ApiResponse(200, { order, otp: order.otp }, 'Order packed and pickup OTP generated'));
});

/**
 * PATCH /admin/warehouse/orders/:orderId/status
 * Update order status (admin override with side effects)
 */
export const updateWarehouseOrderStatus = asyncHandler(async (req, res) => {
  const { orderStatus, reason } = req.body;

  const validStatuses = [
    'placed', 'accepted', 'packed', 'cancelled', 'rejected',
    'in_transit', 'try_phase', 'selection_made', 'return_in_progress', 'completed',
    'confirmed', 'shipped', 'delivered', 'returned',
  ];

  if (!validStatuses.includes(orderStatus)) {
    throw new ApiError(400, `Invalid orderStatus. Must be one of: ${validStatuses.join(', ')}`);
  }

  const { order, isCourier } = await findAdminWarehouseOrder(req.params.orderId);
  if (!order) throw new ApiError(404, 'Warehouse order not found');

  const prevStatus = order.orderStatus;
  order.orderStatus = orderStatus;
  if (reason) order.reason = reason;

  // Lifecycle side effects
  if (orderStatus === 'accepted' && prevStatus === 'placed') {
    order.customerDeliveryStatus = 'accepted';
    if (!isCourier) {
      const pickupCoords = order.pickupLocation?.coordinates;
      const deliveryCoords = order.deliveryLocation?.coordinates;
      if (pickupCoords && deliveryCoords) {
        const zoneId = await inferZone(pickupCoords[1], pickupCoords[0]);
        const merchantOrWh = order.merchantId || order.sourceMerchantId || order.warehouseId;
        const queueResult = await enqueueOrder({
          orderId: order._id.toString(),
          merchantId: merchantOrWh.toString(),
          zoneId,
          pickupLat: pickupCoords[1],
          pickupLng: pickupCoords[0],
          customerLat: deliveryCoords[1],
          customerLng: deliveryCoords[0],
          isWarehouseOrder: true,
        });
        if (queueResult?.success) {
          order.deliveryRiderStatus = 'queued';
          if (order.queuedZone !== undefined) order.queuedZone = queueResult.zoneId;
        }
      }
    }
  } else if (orderStatus === 'packed' && !order.otp) {
    order.otp = String(Math.floor(1000 + Math.random() * 9000));
  } else if (['cancelled', 'rejected'].includes(orderStatus) && !['cancelled', 'rejected'].includes(prevStatus)) {
    const result = await cancelAndCleanupOrder({
      orderId: order._id,
      cancelledBy: 'admin',
      reason: reason || `Order marked as ${orderStatus} by admin`,
      action: orderStatus,
      req,
    });

    if (!result.success) {
      throw new ApiError(result.statusCode || 400, result.error || `Failed to update order status to ${orderStatus}`);
    }

    return res
      .status(200)
      .json(new ApiResponse(200, { order: result.order, refundAmount: result.refundAmount }, 'Order status updated and resources cleaned up'));
  }

  await order.save();

  try {
    const io = getIO();
    emitOrderUpdate(io, order._id.toString(), order);
    if (order.warehouseId) {
      await emitWarehouseOrderUpdate(io, order.warehouseId, order._id.toString(), order);
    }
  } catch (socketErr) {
    console.error('Socket emit error in updateWarehouseOrderStatus:', socketErr);
  }

  return res.status(200).json(new ApiResponse(200, { order }, 'Order status updated'));
});

/**
 * POST /admin/warehouse/orders/:orderId/settle
 * Settle a warehouse order via unified orderSettlement helper (supports multi-brand Option A).
 */
export const settleWarehouseOrder = asyncHandler(async (req, res) => {
  const session = await mongoose.startSession();
  session.startTransaction();

  try {
    const { order } = await findAdminWarehouseOrder(req.params.orderId, session);
    if (!order) throw new ApiError(404, 'Warehouse order not found');

    if (order.settlementStatus === 'settled') {
      throw new ApiError(400, 'Order already settled');
    }

    if (!['completed', 'delivered', 'selection_made'].includes(order.orderStatus)) {
      throw new ApiError(400, 'Order must be completed/delivered before settlement');
    }

    const result = await settleOrder(order, session);
    await session.commitTransaction();
    session.endSession();

    return res
      .status(200)
      .json(
        new ApiResponse(
          200,
          { order, merchantPayout: result?.merchantPayout ?? order.merchantPayout ?? 0 },
          'Warehouse order settled and merchant payout recorded'
        )
      );
  } catch (err) {
    await session.abortTransaction();
    session.endSession();
    throw err;
  }
});

/**
 * GET /admin/warehouse/orders/stats
 * Quick stats: total orders, revenue, commission earned, pending settlements
 */
export const getWarehouseOrderStats = asyncHandler(async (req, res) => {
  const { warehouseId, from, to } = req.query;

  const matchStage = { fulfillmentSource: 'warehouse', orderStatus: { $ne: 'pending' } };
  if (warehouseId) matchStage.warehouseId = new mongoose.Types.ObjectId(warehouseId);
  if (from || to) {
    matchStage.createdAt = {};
    if (from) matchStage.createdAt.$gte = getDayStartIST(new Date(from));
    if (to) {
      const end = getDayStartIST(new Date(to));
      end.setTime(end.getTime() + 24 * 60 * 60 * 1000 - 1);
      matchStage.createdAt.$lte = end;
    }
  }

  const [tbStats, courierStats] = await Promise.all([
    Order.aggregate([
      { $match: matchStage },
      {
        $group: {
          _id: null,
          totalOrders: { $sum: 1 },
          totalRevenue: { $sum: { $ifNull: ['$totalAmount', 0] } },
          totalCommission: { $sum: { $ifNull: ['$commissionAmount', 0] } },
          totalMerchantPayout: { $sum: { $ifNull: ['$merchantPayout', 0] } },
          pendingSettlements: {
            $sum: { $cond: [{ $eq: ['$settlementStatus', 'unsettled'] }, 1, 0] },
          },
        },
      },
    ]),
    CourierOrder.aggregate([
      { $match: matchStage },
      {
        $group: {
          _id: null,
          totalOrders: { $sum: 1 },
          totalRevenue: { $sum: { $ifNull: ['$totalAmount', 0] } },
          totalCommission: { $sum: { $ifNull: ['$commissionAmount', 0] } },
          totalMerchantPayout: { $sum: { $ifNull: ['$merchantPayout', 0] } },
          pendingSettlements: {
            $sum: { $cond: [{ $eq: ['$settlementStatus', 'unsettled'] }, 1, 0] },
          },
        },
      },
    ]),
  ]);

  const a = tbStats[0] || {};
  const b = courierStats[0] || {};
  const stats = {
    totalOrders: (a.totalOrders || 0) + (b.totalOrders || 0),
    totalRevenue: (a.totalRevenue || 0) + (b.totalRevenue || 0),
    totalCommission: (a.totalCommission || 0) + (b.totalCommission || 0),
    totalMerchantPayout: (a.totalMerchantPayout || 0) + (b.totalMerchantPayout || 0),
    pendingSettlements: (a.pendingSettlements || 0) + (b.pendingSettlements || 0),
  };

  return res
    .status(200)
    .json(new ApiResponse(200, { stats }, 'Warehouse order stats'));
});
