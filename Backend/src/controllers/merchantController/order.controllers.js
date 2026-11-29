import mongoose from "mongoose";
import Order from "../../models/order.model.js";
import ProductFlat from "../../models/productFlat.model.js";
import { emitOrderUpdate } from "../../sockets/order.socket.js";
import { emitWarehouseOrderUpdate } from "../../sockets/warehouseOrder.socket.js";
import { getIO } from "../../config/socket.js";
import DeliveryRider from "../../models/deliveryRider.model.js";
import { assignNearestRider } from "../../helperFns/deliveryRiderFns.js";
import { enqueueOrder } from '../../helperFns/orderFns.js';
import Merchant from "../../models/merchant.model.js";
import { creditWallet } from "../../helperFns/walletHelper.js";
import { notifyOrderEvent } from "../../helperFns/notificationHelper.js";
import { inferZone } from "../../utils/zoneInfer.js";
import { storageService } from "../../services/storage.service.js";
import { cancelAndCleanupOrder } from "../../helperFns/orderCancellationHelper.js";
import {
  isWarehouseFulfilledOrder,
  checkMerchantOrderAccess,
  buildPlacedOrdersFilter,
  enrichOrderForMerchantView,
} from "../../helperFns/orderAccessHelper.js";

const generateOTP = () => Math.floor(1000 + Math.random() * 9000);

export const saveProductDetails = async (req, res) => {
  try {
    const { name, description } = req.body;
    const productId = req.params.id;

    // Validate that at least one field is provided
    if (!name && !description) {
      return res.status(400).json({
        message: 'At least one of name or description is required'
      });
    }

    // Validate name if provided
    if (name !== undefined && (!name || name.trim().length === 0)) {
      return res.status(400).json({
        message: 'Product name cannot be empty'
      });
    }

    // Build update object dynamically
    const updateFields = {};
    if (name !== undefined) updateFields.name = name.trim();
    if (description !== undefined) updateFields.description = description;

    // Find and update product
    const flatDoc = await ProductFlat.findById(productId).select('styleGroupId');
    const sgId = flatDoc ? flatDoc.styleGroupId : productId;
    
    await ProductFlat.updateMany(
      { $or: [{ _id: productId }, { styleGroupId: sgId }] },
      { $set: updateFields }
    );
    
    const updatedProduct = await ProductFlat.findById(productId)
      .populate('brandId', 'name')
      .populate('categoryId', 'name')
      .populate('subCategoryId', 'name')
      .populate('merchantId', 'name');

    if (!updatedProduct) {
      return res.status(404).json({ message: 'Product not found or inactive' });
    }

    res.status(200).json({
      message: '✅ Product details updated successfully',
      product: updatedProduct
    });

  } catch (error) {
    console.log(error);
    res.status(500).json({ message: '❌ ' + error.message });
  }
};


export const getPlacedOrder = async (req, res) => {
  try {
    const merchant = await Merchant.findById(req.merchantId).select('accountType warehouseId');
    const filter = buildPlacedOrdersFilter(merchant, req.merchantId);

    const query = Order.find(filter)
      .select('orderStatus items totalAmount deliveryRiderStatus createdAt deliveryLocation userId fulfillmentSource warehouseId warehouseDetails merchantId involvedMerchantIds')
      .sort({ createdAt: -1 });
    if (merchant?.accountType === 'warehouse' && merchant.warehouseId) {
      query.populate('merchantId', 'shopName');
    }
    const orders = await query.lean();
    return res.status(200).json({ orders });
  } catch (err) {
    console.error("getPlacedOrder error:", err);
    return res.status(500).json({ message: "Error fetching placed orders" });
  }
};


export const orderRequestForMerchant = async (req, res) => {
  const io = getIO();
  let queueResult = null; // ← Declare here, outside any block

  try {
    const { orderId } = req.params;
    const { status } = req.body;

    const merchant = await Merchant.findById(req.merchantId);
    if (!merchant) return res.status(404).json({ message: "Merchant not found" });

    const order = await Order.findById(orderId)
      .populate('merchantId', 'shopName address')
      .populate('warehouseId', 'name code address');

    const access = checkMerchantOrderAccess(order, merchant);
    if (!access.allowed) {
      return res.status(access.status).json({ message: access.error });
    }
    const isWarehouseOrder = access.isWarehouseOrder;
    const orderWhId = order.warehouseId?._id?.toString() || order.warehouseId?.toString();
    const orderMId = order.merchantId?._id?.toString() || order.merchantId?.toString();

    if (status === "accept" || status === "ACCEPTED") {
      if (['cancelled', 'rejected'].includes(order.orderStatus) || order.customerDeliveryStatus === 'cancelled') {
        return res.status(400).json({ message: "Cannot accept order: this order has already been cancelled" });
      }
      if (order.orderStatus !== 'placed') {
        return res.status(400).json({ message: `Cannot accept order in '${order.orderStatus}' state` });
      }

      order.orderStatus = 'accepted';
      order.customerDeliveryStatus = "accepted";

      if (true) {
        // Validate that order has required coordinates
        if (!order.pickupLocation?.coordinates?.length || !order.deliveryLocation?.coordinates?.length) {
          return res.status(400).json({ message: "Order missing pickup or delivery coordinates" });
        }

        const pickupCoordinates = order.pickupLocation.coordinates;
        const pickupLocation = {
          lat: pickupCoordinates[1],
          lng: pickupCoordinates[0],
        };

        const customerCoordinates = order.deliveryLocation.coordinates;
        const customerLocation = {
          lat: customerCoordinates[1],
          lng: customerCoordinates[0],
        };

        const zoneId = await inferZone(pickupLocation.lat, pickupLocation.lng);
        const queueMerchantId = orderMId || order.sourceMerchantId?.toString() || merchant._id.toString();

        queueResult = await enqueueOrder({
          orderId: order._id.toString(),
          merchantId: queueMerchantId,
          zoneId,
          pickupLat: pickupLocation.lat,
          pickupLng: pickupLocation.lng,
          customerLat: customerLocation.lat,
          customerLng: customerLocation.lng,
          isWarehouseOrder,
        });

        if (queueResult?.success) {
          order.deliveryRiderStatus = "queued";
          order.queuedZone = queueResult.zoneId;
        } else {
          order.deliveryRiderStatus = "unassigned";
        }
      }

      const emitPayload = {
        _id: orderId,
        orderId,
        orderStatus: order.orderStatus,
        deliveryRiderStatus: order.deliveryRiderStatus,
        queuedZone: queueResult?.zoneId,
        merchantId: order.merchantId?._id || order.merchantId || merchant._id,
        warehouseId: order.warehouseId?._id || order.warehouseId || null,
        fulfillmentSource: isWarehouseOrder ? 'warehouse' : 'merchant',
      };

      io.in(`merchant:${merchant._id}`).socketsJoin(orderId);
      io.to(`merchant:${merchant._id}`).emit("orderUpdate", emitPayload);
      if (isWarehouseOrder && orderWhId) {
        io.to(`warehouse:${orderWhId}`).emit("orderUpdate", emitPayload);
      }
      io.to(orderId).emit("orderUpdate", emitPayload);

      // 📱 Customer notification: "Order Confirmed" (selective milestone #2)
      notifyOrderEvent("customer", "order_accepted", {
        userId: order.userId,
        orderId: order._id,
      });
    }

    if (status === "reject" || status === "REJECTED") {
      const result = await cancelAndCleanupOrder({
        orderId,
        cancelledBy: isWarehouseOrder ? 'warehouse' : 'merchant',
        reason: req.body.reason || "Merchant rejected the order",
        action: 'rejected',
        req,
      });

      if (!result.success) {
        return res.status(result.statusCode || 400).json({ message: result.error });
      }

      return res.status(200).json({
        message: "Order rejected.",
        orderId,
        order: result.order,
      });
    }

    await order.save();
    emitOrderUpdate(io, orderId, order);
    if (isWarehouseOrder && orderWhId) {
      await emitWarehouseOrderUpdate(io, orderWhId, orderId, order);
    }
    console.log(order, 'order');
    return res.status(200).json({
      message: "Order accepted & queued for rider.",
      orderId,
      order,
      queuedZone: queueResult?.success ? queueResult.zoneId : undefined,
    });

  } catch (err) {
    console.error("Error in orderRequestForMerchant:", err);
    return res.status(500).json({ message: "Internal server error" });
  }
};
export const getAllOrder = async (req, res) => {
  try {
    const merchant = await Merchant.findById(req.merchantId).select('accountType warehouseId');
    const isWarehouseAccount = merchant?.accountType === 'warehouse' && Boolean(merchant.warehouseId);

    const selectFields = 'orderStatus items totalAmount finalBilling deliveryRiderStatus createdAt updatedAt deliveryRiderId deliveryRiderDetails deliveryLocation userId otp cancellationRequest cancellationRequestReason riderUnresponsiveReport fulfillmentSource warehouseId warehouseDetails merchantId involvedMerchantIds fulfillmentType settlementStatus reason cancelledBy cancelledAt hasUnavailableItems unavailableItemsCount customerCancellationAllowed paymentStatus refundAmount customerDeliveryStatus';

    if (isWarehouseAccount) {
      const rawOrders = await Order.find({
        warehouseId: merchant.warehouseId,
        fulfillmentSource: 'warehouse',
        orderStatus: { $ne: 'pending' },
      })
        .populate('merchantId', 'shopName')
        .populate('involvedMerchantIds', 'shopName')
        .select(selectFields)
        .sort({ createdAt: -1 })
        .lean();
      const orders = rawOrders.map((o) => enrichOrderForMerchantView(o, req.merchantId, true));
      return res.status(200).json({ orders });
    }

    const rawOrders = await Order.find({
      $or: [{ merchantId: req.merchantId }, { involvedMerchantIds: req.merchantId }],
      orderStatus: { $ne: 'pending' },
    })
      .populate('warehouseId', 'name code')
      .populate('merchantId', 'shopName')
      .select(selectFields)
      .sort({ createdAt: -1 })
      .lean();
    const orders = rawOrders.map((o) => enrichOrderForMerchantView(o, req.merchantId, false));
    return res.status(200).json({ orders });
  } catch (error) {
    return res.status(500).json({ message: "Error fetching orders" });
  }
};

const findOrderForMerchant = async (orderId, merchantId) => {
  const merchant = await Merchant.findById(merchantId);
  if (!merchant) return { error: "Merchant not found", status: 404 };

  const order = await Order.findById(orderId);
  const access = checkMerchantOrderAccess(order, merchant);
  if (!access.allowed) {
    return { error: access.error, status: access.status };
  }

  return { order, isWarehouseOrder: access.isWarehouseOrder, merchant };
};

export const requestOrderCancellation = async (req, res) => {
  const { orderId } = req.params;
  const { reason } = req.body;

  try {
    const { order, isWarehouseOrder, error, status } = await findOrderForMerchant(orderId, req.merchantId);
    if (error) return res.status(status).json({ message: error });

    const terminalStatuses = ["completed", "cancelled", "rejected"];
    if (terminalStatuses.includes(order.orderStatus)) {
      return res.status(400).json({ message: `Cannot request cancellation for order in ${order.orderStatus} state` });
    }

    order.cancellationRequest = 'pending';
    order.cancellationRequestReason = reason || "Merchant requested cancellation";
    await order.save();

    const io = getIO();
    emitOrderUpdate(io, orderId, order);
    if (isWarehouseOrder && order.warehouseId) {
      await emitWarehouseOrderUpdate(io, order.warehouseId, orderId, order);
    }

    return res.status(200).json({
      success: true,
      message: "Cancellation request submitted to admin",
      order
    });
  } catch (error) {
    console.error("Request Cancellation Error:", error);
    return res.status(500).json({ message: "Internal server error" });
  }
};

export const markItemOutOfStock = async (req, res) => {
  const io = getIO();
  const { orderId } = req.params;
  const { itemId, reason } = req.body;

  try {
    if (!itemId) {
      return res.status(400).json({ message: "Item ID is required" });
    }

    const { order, isWarehouseOrder, error, status } = await findOrderForMerchant(orderId, req.merchantId);
    if (error) return res.status(status).json({ message: error });

    // Allow marking out of stock only while order is pre-transit and not cancelled
    const allowedStatuses = ['placed', 'accepted'];
    if (!allowedStatuses.includes(order.orderStatus) || order.customerDeliveryStatus === 'cancelled') {
      return res.status(400).json({
        message: `Cannot modify items when order is in '${order.orderStatus}' state`
      });
    }

    // Find the item in order.items
    const itemIndex = order.items.findIndex(
      i => i._id.toString() === itemId.toString()
    );
    if (itemIndex === -1) {
      return res.status(404).json({ message: "Item not found in order" });
    }

    const item = order.items[itemIndex];
    if (item.status === 'out_of_stock') {
      return res.status(400).json({ message: "Item is already marked as out of stock" });
    }

    // Mark item out of stock
    item.status = 'out_of_stock';
    item.tryStatus = 'out_of_stock';
    item.outOfStockReason = reason || 'Item unavailable at store partner';
    item.outOfStockAt = new Date();

    // 1. Release reserved inventory in ProductFlat so stock isn't locked
    if (item.variantId) {
      try {
        await ProductFlat.updateOne(
          { _id: item.variantId },
          { $inc: { reservedStock: -(item.quantity || 1) } }
        );
      } catch (stockErr) {
        console.error(`Error releasing stock for variant ${item.variantId}:`, stockErr);
      }
    }

    const availableItems = order.items.filter(i => i.status !== 'out_of_stock');
    const unavailableCount = order.items.filter(i => i.status === 'out_of_stock').length;

    // CASE 1: ALL items in this order are now out of stock!
    if (availableItems.length === 0) {
      order.hasUnavailableItems = true;
      order.unavailableItemsCount = unavailableCount;
      await order.save();

      const cancelResult = await cancelAndCleanupOrder({
        orderId,
        cancelledBy: isWarehouseOrder ? 'warehouse' : 'merchant',
        reason: 'All items marked out of stock by store partner',
        action: 'rejected',
        req,
      });

      return res.status(200).json({
        success: true,
        allItemsOutOfStock: true,
        message: "All items marked out of stock. Order cancelled and customer notified.",
        order: cancelResult.order || order,
      });
    }

    // CASE 2: At least 1 item is still available!
    order.hasUnavailableItems = true;
    order.unavailableItemsCount = unavailableCount;
    order.customerCancellationAllowed = true;

    // Recalculate totalAmount based only on available items
    const newTotal = availableItems.reduce(
      (sum, i) => sum + (Number(i.price || 0) * (Number(i.quantity) || 1)),
      0
    );
    order.totalAmount = newTotal;

    // If order was prepaid online, refund the out-of-stock item amount to customer wallet
    if (order.paymentStatus === 'paid' && item.price) {
      const refundItemAmount = Number(item.price) * (Number(item.quantity) || 1);
      const shortId = order._id.toString().slice(-5).toUpperCase();
      try {
        await creditWallet({
          ownerType: 'user',
          ownerId: order.userId,
          amount: refundItemAmount,
          description: `Refund: ₹${refundItemAmount} for out-of-stock item (${item.name || 'item'}) in Order #${shortId}`,
          orderId: order._id,
        });
      } catch (walletErr) {
        console.error("Wallet refund error for out-of-stock item:", walletErr);
      }
    }

    await order.save();

    // Broadcast real-time updates via Socket.IO
    emitOrderUpdate(io, orderId, order);
    if (isWarehouseOrder && order.warehouseId) {
      await emitWarehouseOrderUpdate(io, order.warehouseId, orderId, order);
    }

    const eventPayload = {
      orderId: order._id.toString(),
      item: {
        _id: item._id,
        name: item.name,
        price: item.price,
        quantity: item.quantity,
        size: item.size,
        image: item.image,
      },
      remainingItemsCount: availableItems.length,
      newTotal: order.totalAmount,
      customerCancellationAllowed: true,
      message: `"${item.name || 'An item'}" is out of stock. Order updated with remaining items.`,
    };

    io.to(orderId.toString()).emit("orderItemUnavailable", eventPayload);
    if (order.userId) {
      io.to(`user:${order.userId}`).emit("orderItemUnavailable", eventPayload);
    }

    // 📱 Push notification to customer
    if (order.userId) {
      notifyOrderEvent("customer", "item_out_of_stock", {
        userId: order.userId,
        orderId: order._id,
        message: `"${item.name || 'An item'}" is out of stock in order #${order._id.toString().slice(-5).toUpperCase()}. Remaining items are being packed. Tap to review or cancel.`,
        data: {
          orderId: order._id.toString(),
          type: "item_out_of_stock",
          itemId: item._id.toString(),
        },
      });
    }

    return res.status(200).json({
      success: true,
      allItemsOutOfStock: false,
      message: `Item marked out of stock. Order updated with ${availableItems.length} remaining item(s).`,
      order,
      item,
      remainingCount: availableItems.length,
    });

  } catch (error) {
    console.error("markItemOutOfStock error:", error);
    return res.status(500).json({ message: "Error marking item as out of stock", error: error.message });
  }
};

export const orderPacked = async (req, res) => {
  const io = getIO();
  const { orderId } = req.params;
  try {
    const { order, isWarehouseOrder, error, status } = await findOrderForMerchant(orderId, req.merchantId);
    if (error) return res.status(status).json({ message: error });

    // Guard: Prevent packing cancelled or rejected orders
    if (['cancelled', 'rejected'].includes(order.orderStatus) || order.customerDeliveryStatus === 'cancelled') {
      return res.status(400).json({ message: "Cannot mark packed: this order has already been cancelled" });
    }

    // Guard: Order must be in 'accepted' state to be packed
    if (order.orderStatus !== 'accepted') {
      return res.status(400).json({ message: `Cannot pack order in '${order.orderStatus}' state. Order must be in 'accepted' state.` });
    }

    // Guard: Ensure there is at least 1 available item to pack
    const availableItems = (order.items || []).filter(i => i.status !== 'out_of_stock');
    if (availableItems.length === 0) {
      return res.status(400).json({ message: "Cannot mark packed: all items in this order are out of stock" });
    }

    order.orderStatus = "packed";
    order.otp = generateOTP();
    await order.save();
    emitOrderUpdate(io, orderId, order);
    if (isWarehouseOrder && order.warehouseId) {
      await emitWarehouseOrderUpdate(io, order.warehouseId, orderId, order);
    }

    // 📱 Rider notification: "Order packed, ready for pickup"
    if (order.deliveryRiderId) {
      notifyOrderEvent("rider", "pickup_ready", {
        riderId: order.deliveryRiderId,
        orderId: order._id,
      });
    }

    return res.status(200).json({ message: "Order packed & OTP generated", otp: order.otp });
  } catch (error) {
    console.error("orderPacked error:", error);
    return res.status(500).json({ message: "Error updating order status" });
  }
};

export const getPackingPhotos = async (req, res) => {
  try {
    const { orderId } = req.params;
    const order = await Order.findById(orderId).select('packingPhotos items');
    if (!order) {
      return res.status(404).json({ message: "Order not found" });
    }
    return res.status(200).json({ packingPhotos: order.packingPhotos || [], items: order.items });
  } catch (error) {
    console.error("Error fetching packing photos:", error);
    return res.status(500).json({ message: "Internal server error" });
  }
};

export const uploadPackingPhoto = async (req, res) => {
  try {
    const { orderId, itemId } = req.body;

    if (!req.file) {
      return res.status(400).json({ message: "No image file provided" });
    }
    if (!orderId || !itemId) {
      return res.status(400).json({ message: "orderId and itemId are required" });
    }

    let order = null;
    if (req.merchantId) {
      const lookup = await findOrderForMerchant(orderId, req.merchantId);
      if (lookup.error) return res.status(lookup.status).json({ message: lookup.error });
      order = lookup.order;
    } else {
      order = await Order.findById(orderId);
      if (!order) {
        return res.status(404).json({ message: "Order not found" });
      }
    }

    // Verify item exists in order
    const itemExists = order.items.some(item => 
      item._id?.toString() === itemId.toString() || 
      item.variantId?.toString() === itemId.toString()
    );
    if (!itemExists) {
      return res.status(400).json({ message: "Item does not belong to this order" });
    }

    // Upload to Cloudinary
    const result = await storageService.uploadSingle(req.file, "packing_proofs");
    if (!result) {
      return res.status(500).json({ message: "Failed to upload image to Cloudinary" });
    }

    // Add to order packingPhotos
    const photoObj = {
      url: result.url,
      public_id: result.public_id,
      itemId: itemId,
      uploadedAt: new Date()
    };

    order.packingPhotos = order.packingPhotos || [];
    order.packingPhotos.push(photoObj);
    await order.save();

    const io = getIO();
    emitOrderUpdate(io, orderId, order);
    if ((order.fulfillmentSource === 'warehouse' || order.warehouseId) && order.warehouseId) {
      await emitWarehouseOrderUpdate(io, order.warehouseId, orderId, order);
    }

    return res.status(200).json({
      success: true,
      message: "Packing proof photo uploaded successfully",
      photo: photoObj
    });
  } catch (error) {
    console.error("Error uploading packing photo:", error);
    return res.status(500).json({ message: "Error uploading photo", error: error.message });
  }
};

export const deletePackingPhoto = async (req, res) => {
  try {
    const { orderId, photoId } = req.params;
    const { order, error, status } = await findOrderForMerchant(orderId, req.merchantId);
    if (error) return res.status(status).json({ message: error });

    const photo = (order.packingPhotos || []).find(p => p._id.toString() === photoId);
    if (!photo) return res.status(404).json({ message: "Photo not found" });

    // Delete from Cloudinary
    if (photo.public_id) {
      await storageService.deleteFile(photo.public_id);
    }

    // Pull from array
    order.packingPhotos.pull({ _id: photoId });
    await order.save();

    const io = getIO();
    emitOrderUpdate(io, orderId, order);

    return res.status(200).json({ success: true, message: "Photo deleted successfully" });
  } catch (error) {
    console.error("Error deleting packing photo:", error);
    return res.status(500).json({ message: "Error deleting photo", error: error.message });
  }
};

export const getPackingInfoPublic = async (req, res) => {
  try {
    const { orderId } = req.params;
    const order = await Order.findById(orderId).select('packingPhotos items orderStatus');
    if (!order) {
      return res.status(404).json({ message: "Order not found" });
    }
    return res.status(200).json({ 
      orderStatus: order.orderStatus,
      items: order.items.map(item => ({
        _id: item._id,
        name: item.name,
        size: item.size,
        image: item.image,
        quantity: item.quantity
      })),
      packingPhotos: order.packingPhotos || []
    });
  } catch (error) {
    console.error("Error fetching public packing info:", error);
    return res.status(500).json({ message: "Internal server error" });
  }
};

export const reportUnresponsiveRider = async (req, res) => {
  try {
    const { orderId } = req.params;
    const { order, error, status } = await findOrderForMerchant(orderId, req.merchantId);
    if (error) return res.status(status).json({ success: false, message: error });

    if (!order.deliveryRiderId) {
      return res.status(400).json({ success: false, message: "No rider assigned to this order" });
    }

    if (order.riderUnresponsiveReport?.status === 'pending') {
      return res.status(400).json({ success: false, message: "You have already reported the rider. An admin is reviewing it." });
    }

    order.riderUnresponsiveReport = {
      reportedBy: 'merchant',
      status: 'pending',
      reportedAt: new Date()
    };

    await order.save();
    return res.status(200).json({ success: true, message: "Report submitted successfully. Admin will review." });
  } catch (error) {
    console.error("Report Unresponsive Rider Error:", error);
    return res.status(500).json({ success: false, message: "Server error" });
  }
};

/**
 * GET /merchant/warehouse-sales
 * Returns all warehouse-fulfilled orders containing this brand's items (Option A multi-brand aware).
 * Shown as a read-only section in the brand merchant dashboard.
 */
export const getMyWarehouseSales = async (req, res) => {
  try {
    const merchantId = req.merchantId;
    const merchantObjId = new mongoose.Types.ObjectId(merchantId);
    const { orderStatus, page = 1, limit = 20 } = req.query;

    const filter = {
      fulfillmentSource: 'warehouse',
      $or: [{ merchantId: merchantObjId }, { involvedMerchantIds: merchantObjId }],
      orderStatus: orderStatus || { $ne: 'pending' },
    };

    const skip = (Number(page) - 1) * Number(limit);

    const [orders, total] = await Promise.all([
      Order.find(filter)
        .populate('warehouseId', 'name code')
        .select(
          'orderStatus fulfillmentSource deliveryMode items totalAmount finalBilling commissionRate commissionAmount merchantPayout merchantSettlements settlementStatus createdAt warehouseId warehouseDetails merchantId involvedMerchantIds'
        )
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(Number(limit))
        .lean(),
      Order.countDocuments(filter),
    ]);

    const enrichedOrders = orders.map((o) => {
      const mSettlement = (o.merchantSettlements || []).find(
        (ms) => ms.merchantId?.toString() === merchantId.toString()
      );
      const myItems = (o.items || []).filter(
        (it) => !it.merchantId || it.merchantId.toString() === merchantId.toString()
      );
      return {
        ...o,
        canOperate: false,
        myItemsCount: myItems.length,
        myMerchantPayout: mSettlement ? mSettlement.merchantPayout : o.merchantPayout,
        mySalesAmount: mSettlement ? mSettlement.salesAmount : undefined,
      };
    });

    // Summary stats across both primary and secondary-brand orders in unified Order collection
    const stats = await Order.aggregate([
      {
        $match: {
          fulfillmentSource: 'warehouse',
          $or: [{ merchantId: merchantObjId }, { involvedMerchantIds: merchantObjId }],
          orderStatus: { $ne: 'pending' },
        },
      },
      {
        $addFields: {
          _mySettlement: {
            $arrayElemAt: [
              {
                $filter: {
                  input: { $ifNull: ['$merchantSettlements', []] },
                  as: 'ms',
                  cond: { $eq: ['$$ms.merchantId', merchantObjId] },
                },
              },
              0,
            ],
          },
          _isMultiBrand: { $gt: [{ $size: { $ifNull: ['$involvedMerchantIds', []] } }, 1] },
          _myAcceptedSales: {
            $sum: {
              $map: {
                input: {
                  $filter: {
                    input: { $ifNull: ['$items', []] },
                    as: 'item',
                    cond: {
                      $and: [
                        { $in: ['$$item.tryStatus', ['accepted', 'not-triable', 'keep']] },
                        {
                          $or: [
                            { $eq: ['$$item.merchantId', merchantObjId] },
                            { $eq: [{ $ifNull: ['$$item.merchantId', null] }, null] },
                          ],
                        },
                      ],
                    },
                  },
                },
                as: 'it',
                in: { $multiply: ['$$it.price', { $ifNull: ['$$it.quantity', 1] }] },
              },
            },
          },
          _myAllItemsTotal: {
            $sum: {
              $map: {
                input: {
                  $filter: {
                    input: { $ifNull: ['$items', []] },
                    as: 'item',
                    cond: {
                      $and: [
                        { $ne: ['$$item.status', 'out_of_stock'] },
                        {
                          $or: [
                            { $eq: ['$$item.merchantId', merchantObjId] },
                            { $eq: [{ $ifNull: ['$$item.merchantId', null] }, null] },
                          ],
                        },
                      ],
                    },
                  },
                },
                as: 'it',
                in: { $multiply: ['$$it.price', { $ifNull: ['$$it.quantity', 1] }] },
              },
            },
          },
        },
      },
      {
        $group: {
          _id: null,
          totalSales: {
            $sum: {
              $cond: [
                { $ne: ['$_mySettlement', null] },
                { $ifNull: ['$_mySettlement.salesAmount', 0] },
                {
                  $cond: [
                    { $in: ['$orderStatus', ['delivered', 'completed', 'selection_made']] },
                    {
                      $cond: [
                        {
                          $and: [
                            { $not: '$_isMultiBrand' },
                            { $ne: ['$finalBilling.baseAmount', null] },
                            { $gte: ['$finalBilling.baseAmount', 0] },
                          ],
                        },
                        '$finalBilling.baseAmount',
                        '$_myAcceptedSales',
                      ],
                    },
                    {
                      $cond: ['$_isMultiBrand', '$_myAllItemsTotal', { $ifNull: ['$totalAmount', '$_myAllItemsTotal'] }],
                    },
                  ],
                },
              ],
            },
          },
          totalPayout: {
            $sum: {
              $cond: [
                { $ne: ['$_mySettlement', null] },
                { $ifNull: ['$_mySettlement.merchantPayout', 0] },
                { $ifNull: ['$merchantPayout', 0] },
              ],
            },
          },
          totalOrders: { $sum: 1 },
          pendingSettlements: {
            $sum: { $cond: [{ $ne: ['$settlementStatus', 'settled'] }, 1, 0] },
          },
        },
      },
    ]);

    return res.status(200).json({
      orders: enrichedOrders,
      total,
      page: Number(page),
      limit: Number(limit),
      stats: stats[0] || { totalSales: 0, totalPayout: 0, totalOrders: 0, pendingSettlements: 0 },
    });
  } catch (error) {
    console.error('getMyWarehouseSales error:', error);
    return res.status(500).json({ message: '❌ ' + error.message });
  }
};

