import Order from '../../models/order.model.js';
import CourierOrder from '../../models/courierOrder.model.js';
import Merchant from '../../models/merchant.model.js';
import { getIO } from '../../config/socket.js';
import { emitOrderUpdate } from '../../sockets/order.socket.js';
import { emitWarehouseOrderUpdate } from '../../sockets/warehouseOrder.socket.js';
import { enqueueOrder } from '../../helperFns/orderFns.js';
import { inferZone } from '../../utils/zoneInfer.js';
import { storageService } from '../../services/storage.service.js';
import { cancelAndCleanupOrder } from '../../helperFns/orderCancellationHelper.js';
import { notifyOrderEvent } from '../../helperFns/notificationHelper.js';
import { getDayStartIST } from '../../helperFns/weeklyPayoutHelper.js';

const generateOTP = () => Math.floor(1000 + Math.random() * 9000);

const findWarehouseOrderDoc = async (orderId, warehouseId) => {
  const filter = { _id: orderId, warehouseId };
  let order = await Order.findOne(filter);
  if (order) return { order, isCourier: false };

  order = await CourierOrder.findOne(filter);
  if (order) return { order, isCourier: true };

  return { order: null, isCourier: false };
};

/**
 * GET /merchant/warehouse-orders/placed
 * Get all placed (pending acceptance) orders for this warehouse operator.
 */
export const getWarehousePlacedOrders = async (req, res) => {
  try {
    const merchant = await Merchant.findById(req.merchantId);
    if (!merchant || merchant.accountType !== 'warehouse' || !merchant.warehouseId) {
      return res.status(403).json({ message: 'Not a warehouse operator' });
    }

    const orders = await Order.find({
      warehouseId: merchant.warehouseId,
      fulfillmentSource: 'warehouse',
      orderStatus: 'placed',
    })
      .populate('merchantId', 'shopName')
      .select('orderStatus items totalAmount deliveryRiderStatus createdAt deliveryLocation userId fulfillmentSource warehouseId warehouseDetails merchantId involvedMerchantIds')
      .sort({ createdAt: -1 })
      .lean();

    return res.status(200).json({ orders });
  } catch (error) {
    console.error('getWarehousePlacedOrders error:', error);
    return res.status(500).json({ message: error.message });
  }
};

/**
 * GET /merchant/warehouse-orders/all
 * Get all warehouse orders for this operator (any status).
 */
export const getAllWarehouseOrdersForOperator = async (req, res) => {
  try {
    const merchant = await Merchant.findById(req.merchantId);
    if (!merchant || merchant.accountType !== 'warehouse' || !merchant.warehouseId) {
      return res.status(403).json({ message: 'Not a warehouse operator' });
    }

    const { orderStatus, page = 1, limit = 20 } = req.query;
    const baseFilter = { warehouseId: merchant.warehouseId, fulfillmentSource: 'warehouse' };
    if (orderStatus) {
      baseFilter.orderStatus = orderStatus;
    } else {
      baseFilter.orderStatus = { $ne: 'pending' };
    }

    const skip = (Number(page) - 1) * Number(limit);
    const [tbOrders, courierOrders] = await Promise.all([
      Order.find(baseFilter)
        .populate('userId', 'name phone phoneNumber')
        .populate('merchantId', 'shopName')
        .populate('involvedMerchantIds', 'shopName')
        .sort({ createdAt: -1 })
        .lean(),
      CourierOrder.find(baseFilter)
        .populate('userId', 'name phone phoneNumber')
        .populate('merchantId', 'shopName')
        .populate('involvedMerchantIds', 'shopName')
        .sort({ createdAt: -1 })
        .lean(),
    ]);

    const merged = [
      ...tbOrders.map((o) => ({ ...o, fulfillmentType: 'try_and_buy', canOperate: true })),
      ...courierOrders.map((o) => ({ ...o, fulfillmentType: 'courier', canOperate: true })),
    ].sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));

    const total = merged.length;
    const orders = merged.slice(skip, skip + Number(limit));

    return res.status(200).json({ orders, total, page: Number(page), limit: Number(limit) });
  } catch (error) {
    console.error('getAllWarehouseOrdersForOperator error:', error);
    return res.status(500).json({ message: error.message });
  }
};

/**
 * GET /merchant/warehouse-orders/:orderId
 * Get detail of a single warehouse order.
 */
export const getWarehouseOrderDetailForOperator = async (req, res) => {
  try {
    const merchant = await Merchant.findById(req.merchantId);
    if (!merchant || merchant.accountType !== 'warehouse' || !merchant.warehouseId) {
      return res.status(403).json({ message: 'Not a warehouse operator' });
    }

    const filter = { _id: req.params.orderId, warehouseId: merchant.warehouseId };
    let order = await Order.findOne(filter)
      .populate('userId', 'name phone phoneNumber email')
      .populate('deliveryRiderId', 'name phone')
      .populate('merchantId', 'shopName')
      .populate('involvedMerchantIds', 'shopName')
      .lean();

    if (!order) {
      order = await CourierOrder.findOne(filter)
        .populate('userId', 'name phone phoneNumber email')
        .populate('merchantId', 'shopName')
        .populate('involvedMerchantIds', 'shopName')
        .lean();
      if (order) order.fulfillmentType = 'courier';
    }

    if (!order) return res.status(404).json({ message: 'Order not found' });

    return res.status(200).json({ order });
  } catch (error) {
    console.error('getWarehouseOrderDetail error:', error);
    return res.status(500).json({ message: error.message });
  }
};

/**
 * PATCH /merchant/warehouse-orders/:orderId/accept
 * Warehouse operator accepts the order -> queues for rider assignment.
 */
export const acceptWarehouseOrder = async (req, res) => {
  try {
    const io = getIO();
    const merchant = await Merchant.findById(req.merchantId);
    if (!merchant || merchant.accountType !== 'warehouse' || !merchant.warehouseId) {
      return res.status(403).json({ message: 'Not a warehouse operator' });
    }

    const { order, isCourier } = await findWarehouseOrderDoc(req.params.orderId, merchant.warehouseId);
    if (!order) return res.status(404).json({ message: 'Order not found' });

    if (order.orderStatus !== 'placed') {
      return res.status(400).json({ message: `Cannot accept order in status: ${order.orderStatus}` });
    }

    order.orderStatus = isCourier ? 'confirmed' : 'accepted';
    order.customerDeliveryStatus = 'accepted';

    // Queue for rider assignment (Try & Buy)
    if (!isCourier) {
      const pickupCoords = order.pickupLocation?.coordinates;
      const deliveryCoords = order.deliveryLocation?.coordinates;

      if (pickupCoords && deliveryCoords) {
        const zoneId = await inferZone(pickupCoords[1], pickupCoords[0]);
        const orderMerchantId = order.merchantId || order.sourceMerchantId || merchant._id;

        const queueResult = await enqueueOrder({
          orderId: order._id.toString(),
          merchantId: orderMerchantId.toString(),
          zoneId,
          pickupLat: pickupCoords[1],
          pickupLng: pickupCoords[0],
          customerLat: deliveryCoords[1],
          customerLng: deliveryCoords[0],
          isWarehouseOrder: true,
        });

        if (queueResult.success) {
          order.deliveryRiderStatus = 'queued';
          if (order.queuedZone !== undefined) order.queuedZone = queueResult.zoneId;
        }
      }
    }

    await order.save();

    emitOrderUpdate(io, order._id.toString(), order);
    await emitWarehouseOrderUpdate(io, merchant.warehouseId, order._id.toString(), order);

    if (order.userId) {
      notifyOrderEvent('customer', 'order_accepted', {
        userId: order.userId,
        orderId: order._id,
      });
    }

    return res.status(200).json({ success: true, order, message: 'Order accepted and queued for rider' });
  } catch (error) {
    console.error('acceptWarehouseOrder error:', error);
    return res.status(500).json({ message: error.message });
  }
};

/**
 * PATCH /merchant/warehouse-orders/:orderId/reject
 * Warehouse operator rejects the order.
 */
export const rejectWarehouseOrder = async (req, res) => {
  try {
    const merchant = await Merchant.findById(req.merchantId);
    if (!merchant || merchant.accountType !== 'warehouse' || !merchant.warehouseId) {
      return res.status(403).json({ message: 'Not a warehouse operator' });
    }

    const { order } = await findWarehouseOrderDoc(req.params.orderId, merchant.warehouseId);
    if (!order) return res.status(404).json({ message: 'Order not found' });

    const result = await cancelAndCleanupOrder({
      orderId: order._id,
      cancelledBy: 'warehouse',
      reason: req.body.reason || 'Rejected by warehouse operator',
      action: 'rejected',
      req,
    });

    if (!result.success) {
      return res.status(result.statusCode || 400).json({ message: result.error || 'Failed to reject order' });
    }

    return res.status(200).json({
      success: true,
      message: 'Order rejected, stock released, and resources cleaned up',
      order: result.order,
      refundAmount: result.refundAmount,
    });
  } catch (error) {
    console.error('rejectWarehouseOrder error:', error);
    return res.status(500).json({ message: error.message });
  }
};

/**
 * PATCH /merchant/warehouse-orders/:orderId/packed
 * Mark order as packed with OTP generated for rider pickup.
 */
export const markWarehouseOrderPacked = async (req, res) => {
  try {
    const io = getIO();
    const merchant = await Merchant.findById(req.merchantId);
    if (!merchant || merchant.accountType !== 'warehouse' || !merchant.warehouseId) {
      return res.status(403).json({ message: 'Not a warehouse operator' });
    }

    const { order } = await findWarehouseOrderDoc(req.params.orderId, merchant.warehouseId);
    if (!order) return res.status(404).json({ message: 'Order not found' });

    if (order.orderStatus !== 'accepted' && order.orderStatus !== 'confirmed') {
      return res.status(400).json({ message: `Cannot pack order in status: ${order.orderStatus}` });
    }

    order.orderStatus = 'packed';
    order.otp = String(generateOTP());
    await order.save();

    emitOrderUpdate(io, order._id.toString(), order);
    await emitWarehouseOrderUpdate(io, merchant.warehouseId, order._id.toString(), order);

    if (order.deliveryRiderId) {
      notifyOrderEvent('rider', 'pickup_ready', {
        riderId: order.deliveryRiderId,
        orderId: order._id,
      });
    }

    return res.status(200).json({ success: true, otp: order.otp, message: 'Order marked as packed' });
  } catch (error) {
    console.error('markWarehouseOrderPacked error:', error);
    return res.status(500).json({ message: error.message });
  }
};

/**
 * POST /merchant/warehouse-orders/:orderId/packing-photo
 * Upload packing photos for a warehouse order.
 */
export const uploadWarehousePackingPhoto = async (req, res) => {
  try {
    const io = getIO();
    const merchant = await Merchant.findById(req.merchantId);
    if (!merchant || merchant.accountType !== 'warehouse' || !merchant.warehouseId) {
      return res.status(403).json({ message: 'Not a warehouse operator' });
    }

    const { order } = await findWarehouseOrderDoc(req.params.orderId, merchant.warehouseId);
    if (!order) return res.status(404).json({ message: 'Order not found' });

    if (!req.file) return res.status(400).json({ message: 'No file uploaded' });

    const uploaded = await storageService.upload(req.file, 'warehouse-packing-photos');
    order.packingPhotos = order.packingPhotos || [];
    order.packingPhotos.push({
      url: uploaded.url,
      public_id: uploaded.public_id,
      uploadedAt: new Date(),
    });
    await order.save();

    emitOrderUpdate(io, order._id.toString(), order);
    await emitWarehouseOrderUpdate(io, merchant.warehouseId, order._id.toString(), order);

    return res.status(200).json({ success: true, packingPhotos: order.packingPhotos });
  } catch (error) {
    console.error('uploadWarehousePackingPhoto error:', error);
    return res.status(500).json({ message: error.message });
  }
};

/**
 * GET /merchant/warehouse-orders/stats
 * Dashboard stats for the warehouse operator.
 */
export const getWarehouseOperatorStats = async (req, res) => {
  try {
    const merchant = await Merchant.findById(req.merchantId);
    if (!merchant || merchant.accountType !== 'warehouse' || !merchant.warehouseId) {
      return res.status(403).json({ message: 'Not a warehouse operator' });
    }

    const warehouseId = merchant.warehouseId;
    const today = getDayStartIST();
    const baseFilter = { warehouseId, fulfillmentSource: 'warehouse', orderStatus: { $ne: 'pending' } };

    const [
      tbTotal,
      courierTotal,
      tbToday,
      courierToday,
      tbPending,
      courierPending,
      tbCompleted,
      courierCompleted,
      tbRevAgg,
      courierRevAgg,
    ] = await Promise.all([
      Order.countDocuments(baseFilter),
      CourierOrder.countDocuments(baseFilter),
      Order.countDocuments({ ...baseFilter, createdAt: { $gte: today } }),
      CourierOrder.countDocuments({ ...baseFilter, createdAt: { $gte: today } }),
      Order.countDocuments({ ...baseFilter, orderStatus: 'placed' }),
      CourierOrder.countDocuments({ ...baseFilter, orderStatus: 'placed' }),
      Order.countDocuments({ ...baseFilter, orderStatus: { $in: ['completed', 'delivered'] } }),
      CourierOrder.countDocuments({ ...baseFilter, orderStatus: { $in: ['completed', 'delivered'] } }),
      Order.aggregate([
        { $match: { warehouseId: merchant.warehouseId, fulfillmentSource: 'warehouse', orderStatus: { $in: ['completed', 'delivered', 'selection_made'] } } },
        {
          $group: {
            _id: null,
            total: {
              $sum: {
                $cond: [
                  { $and: [{ $ne: ['$finalBilling.baseAmount', null] }, { $gte: ['$finalBilling.baseAmount', 0] }] },
                  '$finalBilling.baseAmount',
                  {
                    $sum: {
                      $map: {
                        input: {
                          $filter: {
                            input: { $ifNull: ['$items', []] },
                            as: 'item',
                            cond: { $in: ['$$item.tryStatus', ['accepted', 'not-triable', 'keep']] },
                          },
                        },
                        as: 'it',
                        in: { $multiply: ['$$it.price', { $ifNull: ['$$it.quantity', 1] }] },
                      },
                    },
                  },
                ],
              },
            },
          },
        },
      ]),
      CourierOrder.aggregate([
        { $match: { warehouseId: merchant.warehouseId, fulfillmentSource: 'warehouse', orderStatus: { $in: ['completed', 'delivered'] } } },
        { $group: { _id: null, total: { $sum: { $ifNull: ['$totalAmount', 0] } } } },
      ]),
    ]);

    return res.status(200).json({
      stats: {
        totalOrders: tbTotal + courierTotal,
        todayOrders: tbToday + courierToday,
        pendingOrders: tbPending + courierPending,
        completedOrders: tbCompleted + courierCompleted,
        totalRevenue: (tbRevAgg[0]?.total || 0) + (courierRevAgg[0]?.total || 0),
      },
    });
  } catch (error) {
    console.error('getWarehouseOperatorStats error:', error);
    return res.status(500).json({ message: error.message });
  }
};
