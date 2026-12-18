import Order from "../../models/order.model.js";
import Merchant from "../../models/merchant.model.js";
import deliveryRiderModel from "../../models/deliveryRider.model.js";
import PendingOrder from "../../models/pendingOrders.model.js";
import { getRiderMeta, setRiderMeta, geoAdd, setHeartbeat } from "../../helperFns/deliveryRiderFns.js";
import { getIO } from "../../config/socket.js";
import { emitOrderUpdate } from "../../sockets/order.socket.js";
import { notifyOrderEvent, sendPushNotifications } from "../../helperFns/notificationHelper.js";
import { haversineDistance } from "../../helperFns/geoHelpers.js";
import { logAuditEvent } from "../../utils/auditLogger.js";
import { notifyMerchant } from "../../sockets/merchant.socket.js";
import { clearRiderTimeout } from "../../helperFns/riderTimeoutHelper.js";
import { inferZone } from "../../utils/zoneInfer.js";
import { heartbeatSession, addOrderToSession } from "../../helperFns/onlineSessionHelper.js";
import ProductFlat from "../../models/productFlat.model.js";
import { generateColorVariantId } from "../../utils/variantAdapter.js";
import { uploadToCloudinary } from "../../config/cloudinary.config.js";
import { recalculateOrderBilling } from "../../helperFns/postTrialOrderHelper.js";
import { recordOfferUsage } from "../../services/offerEngine.js";
import {
  cleanOrderId as normalizeOrderId,
  isRiderAssignedToOrder,
  getOrderTerminalGuardMessage,
  hasTrialEnded,
  hasCustomerMadeSelection,
  sanitizeOrderForRider,
  normalizeReturnPhotoMeta,
} from "../../helperFns/riderOrderFlowHelper.js";

// Universal helper to find Order by ID
const findAnyOrderById = async (orderId) => {
  if (!orderId) return null;
  const cleanId = String(orderId).replace(/^["']|["']$/g, '').trim();
  return Order.findById(cleanId);
};

const findAnyOrderPopulated = async (orderId) => {
  if (!orderId) return null;
  const cleanId = String(orderId).replace(/^["']|["']$/g, '').trim();
  return Order.findById(cleanId)
    .populate('merchantId')
    .populate('warehouseId', 'name code address phone manager')
    .populate('userId', 'name phoneNumber');
};

// Haversine formula to calculate distance between two points in meters
const getDistance = (lat1, lon1, lat2, lon2) => {
  const R = 6371000; // Earth's radius in meters
  const toRad = (deg) => deg * Math.PI / 180;

  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) *
    Math.sin(dLon / 2) * Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c; // Distance in meters
};

export const acceptOrder = async (req, res) => {
  try {
    const { orderId } = req.body;

    const rider = await deliveryRiderModel.findById(req.riderId);
    if (!rider) {
      return res.status(404).json({ message: 'Rider not found' });
    }

    const order = await findAnyOrderPopulated(orderId);

    if (!order) {
      return res.status(404).json({ message: 'Order not found' });
    }

    // Prevent other riders from accepting
    if (order.deliveryRiderId && order.deliveryRiderId.toString() !== rider._id.toString()) {
      return res.status(403).json({ message: 'Order already assigned to another rider' });
    }

    // Guard: allow acceptance when order is merchant-approved or packed
    if (!['accepted', 'packed'].includes(order.orderStatus)) {
      return res.status(400).json({ message: `Order cannot be accepted in "${order.orderStatus}" status` });
    }

    // Update order fields — rider assignment only
    // Delivery charge & billing are already set during order creation (appConfig-based)
    order.deliveryRiderId = rider._id;
    order.deliveryRiderStatus = 'assigned';

    // Save rider details
    order.deliveryRiderDetails = {
      name: rider.fullName,
      phone: rider.phone
    };

    await order.save();

    // ⏰ Clear the 2-minute timeout — rider accepted in time
    clearRiderTimeout(orderId);
    clearRiderTimeout(order._id.toString());

    // ✅ Remove from the matching queue so ghost assignments don't happen later
    await PendingOrder.deleteMany({ orderId: { $in: [orderId, order._id.toString()] } });

    // Update rider's current order
    rider.currentOrderId = orderId;
    rider.isBusy = true;
    await rider.save();

    // Sync busy status to Redis
    try {
      const meta = await getRiderMeta(rider._id.toString());
      await setRiderMeta(rider._id.toString(), meta?.zoneId || 'global', {
        ...meta,
        isBusy: true,
        assignedOrderId: order._id.toString(),
        lastSeenAt: Date.now()
      });
    } catch (redisErr) {
      console.error("Failed to update Redis meta on acceptOrder:", redisErr);
    }

    // Emit real-time update
    emitOrderUpdate(req.io, orderId, order);

    // Notify customer immediately that a rider has been assigned
    notifyOrderEvent(order, 'RIDER_ASSIGNED', {
      title: 'Rider Assigned!',
      body: `${rider.fullName || 'Your delivery partner'} is heading to pick up your order #${String(order._id).slice(-6).toUpperCase()}.`,
    }).catch(() => {});

    return res.status(200).json({
      message: 'Order accepted successfully',
      order: {
        _id: order._id,
        orderStatus: order.orderStatus,
        deliveryCharge: order.deliveryCharge,
        totalAmount: order.totalAmount,
        finalBilling: order.finalBilling,
      }
    });

  } catch (error) {
    console.error('Error in acceptOrder:', error);
    return res.status(500).json({ message: error.message });
  }
};

export const reachedPickupLocation = async (req, res) => {
  console.log("hitting reachedPickupLocation");
  try {
    const { orderId, latitude, longitude } = req.body;
    // console.log(orderId,latitude,longitude,"orderId, latitude, longitude");

    // Validate request body
    if (!orderId || latitude == null || longitude == null) {
      return res.status(400).json({ message: 'orderId, latitude, and longitude are required' });
    }

    // Validate rider
    const rider = await deliveryRiderModel.findById(req.riderId);
    if (!rider) {
      return res.status(404).json({ message: 'Rider not found' });
    }

    // Validate order
    const order = await findAnyOrderById(orderId);
    if (!order) {
      return res.status(404).json({ message: 'Order not found' });
    }
    const terminalMsg = getOrderTerminalGuardMessage(order);
    if (terminalMsg) {
      return res.status(400).json({ message: terminalMsg });
    }
    if (!isRiderAssignedToOrder(order, req.riderId)) {
      return res.status(403).json({ message: 'Not authorized for this order' });
    }
    if (order.deliveryRiderStatus === 'at_pickup') {
      return res.status(200).json({ message: 'Rider confirmed at pickup location', order: sanitizeOrderForRider(order) });
    }
    // Validate pickup location exists on order
    if (!order.pickupLocation?.coordinates?.length) {
      return res.status(400).json({ message: 'Order pickup location not set' });
    }
    const [pickupLng, pickupLat] = order.pickupLocation.coordinates;
    const pickupLocation = {
      latitude: pickupLat,
      longitude: pickupLng,
    };

    // Calculate distance
    const distance = getDistance(
      latitude,
      longitude,
      pickupLocation.latitude,
      pickupLocation.longitude
    );

    // Soft check — log but don't block (GPS can be inaccurate)
    if (distance > 500) {
      console.warn(`Rider ${distance.toFixed(0)}m from pickup — may not be at location`);
    }


    // Update order status
    order.deliveryRiderStatus = 'at_pickup';
    await order.save();
    await PendingOrder.findOneAndDelete({ orderId: orderId });

    // Emit order update
    emitOrderUpdate(req.io, orderId, order);


    res.status(200).json({ message: 'Rider confirmed at pickup location' });
  } catch (error) {
    console.error('Error in reachedPickupLocation:', error);
    res.status(500).json({ message: `❌ ${error.message}` });
  }
};

export const verifyOtp = async (req, res) => {
  try {
    const { orderId, otp } = req.body;
    console.log(orderId, otp, "orderId,otp");

    const order = await findAnyOrderById(orderId);
    if (!order) {
      return res.status(404).json({ message: "Order not found" });
    }
    const terminalMsg = getOrderTerminalGuardMessage(order);
    if (terminalMsg) {
      return res.status(400).json({ message: terminalMsg });
    }
    if (order.deliveryRiderId && !isRiderAssignedToOrder(order, req.riderId)) {
      return res.status(403).json({ message: "Not authorized for this order" });
    }
    if (order.deliveryRiderStatus === "en_route_delivery" && order.orderStatus === "in_transit" && !order.otp) {
      return res.status(200).json({ message: "OTP verified successfully", order: sanitizeOrderForRider(order) });
    }
    if (!order.otp || !otp || String(order.otp) !== String(otp).trim()) {
      return res.status(400).json({ message: "Invalid pickup OTP. Please verify the 4-digit code with the store." });
    }
    console.log(order, "order");

    order.deliveryRiderStatus = "en_route_delivery";
    order.orderStatus = "in_transit";
    order.customerDeliveryStatus = "on_the_way";
    order.otp = null; // Clear OTP after use
    await order.save();
    emitOrderUpdate(req.io, orderId, order);

    // 📱 Rider notification: "OTP verified, head to customer"
    notifyOrderEvent("rider", "otp_verified", {
      riderId: req.riderId,
      orderId: order._id,
    });

    // 📱 Customer notification: "Rider on the way" (selective milestone — replaces rider_assigned)
    notifyOrderEvent("customer", "rider_arriving", {
      userId: order.userId,
      orderId: order._id,
    });

    res.status(200).json({ message: "OTP verified successfully" });
  } catch (error) {
    console.error("Error in verifyOtp:", error);
    res.status(500).json({ message: "❌ " + error.message });
  }
}

export const reachedCustomerLocation = async (req, res) => {
  try {
    const { orderId, latitude, longitude } = req.body;
    console.log(req.body, "req.bodyhhhhhh");

    console.log(orderId, latitude, longitude, "orderId,latitude,longitude");

    const order = await findAnyOrderById(orderId);
    if (!order) {
      return res.status(404).json({ message: "Order not found" });
    }
    const terminalMsg = getOrderTerminalGuardMessage(order);
    if (terminalMsg) {
      return res.status(400).json({ message: terminalMsg });
    }

    if (!isRiderAssignedToOrder(order, req.riderId)) {
      return res.status(403).json({ message: "Not authorized for this order" });
    }
    if (order.deliveryRiderStatus === "at_delivery" && order.orderStatus === "in_transit") {
      return res.status(200).json({ message: "Rider confirmed at customer location", order: sanitizeOrderForRider(order) });
    }
    const validPreDelivery =
      order.orderStatus === "in_transit" ||
      ["picked_up", "en_route_delivery", "at_delivery"].includes(order.deliveryRiderStatus);
    if (!validPreDelivery) {
      return res.status(400).json({ message: "Please verify Store Pickup OTP before arriving at customer location." });
    }

    // Use real delivery location from order instead of hardcoded coords
    if (latitude != null && longitude != null && order.deliveryLocation?.coordinates?.length === 2) {
      const [custLng, custLat] = order.deliveryLocation.coordinates;
      const distance = getDistance(latitude, longitude, custLat, custLng);
      // Soft check — log but don't block (GPS can be inaccurate)
      if (distance > 500) {
        console.warn(`Rider ${distance.toFixed(0)}m from customer — may not be at location`);
      }
    }

    order.deliveryRiderStatus = "at_delivery";
    order.orderStatus = "in_transit";
    order.otp = Math.floor(1000 + Math.random() * 9000); // OTP for handover
    await order.save();
    emitOrderUpdate(req.io, orderId, order);

    // 📱 Customer notification: "Rider at your location"
    notifyOrderEvent("customer", "rider_reached_location", {
      userId: order.userId,
      orderId: order._id,
    });

    res.status(200).json({ message: "Rider confirmed at customer location" });
  } catch (error) {
    console.error("Error in reachedCustomerLocation:", error);
    res.status(500).json({ message: "❌ " + error.message });
  }
}

export const handOutProducts = async (req, res) => {
  const { orderId, otp } = req.body;
  try {
    const cleanOrderId = normalizeOrderId(orderId);
    const order = await findAnyOrderById(cleanOrderId);
    if (!order) return res.status(404).json({ message: "Order not found" });

    const terminalMsg = getOrderTerminalGuardMessage(order);
    if (terminalMsg) {
      return res.status(400).json({ message: terminalMsg });
    }
    if (order.deliveryRiderId && !isRiderAssignedToOrder(order, req.riderId)) {
      return res.status(403).json({ message: "Not authorized for this order" });
    }

    if (order.orderStatus === "try_phase" && order.trialPhaseStart) {
      return res.status(200).json({
        message: "Trial period already started",
        order: sanitizeOrderForRider(order),
      });
    }

    const validForHandover =
      order.orderStatus === "in_transit" &&
      ["picked_up", "en_route_delivery", "at_delivery"].includes(order.deliveryRiderStatus);
    if (!validForHandover) {
      return res.status(400).json({ message: "Cannot hand over package before confirming pickup and arrival at customer location." });
    }

    if (!order.otp || !otp || String(order.otp) !== String(otp).trim()) {
      return res.status(400).json({ message: "Invalid customer handover OTP. Please check the 4-digit code with the customer." });
    }

    // Update order status and set trial phase details
    order.orderStatus = "try_phase";
    order.deliveryRiderStatus = "try_phase";
    order.customerDeliveryStatus = "try_your_fits";
    order.trialPhaseStart = new Date(); // Set start time to current time
    order.trialPhaseEnd = null; // Reset end time
    order.trialPhaseDuration = 10; // 10-minute free trial window
    // Clear Handover OTP; Trial Completion OTP will be generated only after customer confirms Keep/Return
    order.otp = null;
    await order.save();

    // Emit orderUpdate event
    emitOrderUpdate(req.io, cleanOrderId, order);

    // Emit trialPhaseStart event to the orderId room and customer user room
    const trialPayload = {
      orderId: cleanOrderId,
      trialPhaseStart: order.trialPhaseStart.toISOString(),
      trialPhaseDuration: order.trialPhaseDuration,
    };

    req.io.to(cleanOrderId).emit('trialPhaseStart', trialPayload);
    if (orderId && String(orderId) !== cleanOrderId) {
      req.io.to(String(orderId)).emit('trialPhaseStart', trialPayload);
    }
    const userId = order.userId?._id ? order.userId._id.toString() : order.userId?.toString();
    if (userId) {
      const cleanUserId = String(userId).replace(/^["']|["']$/g, '').trim();
      req.io.to(`user:${cleanUserId}`).emit('trialPhaseStart', trialPayload);
      req.io.to(cleanUserId).emit('trialPhaseStart', trialPayload);
    }

    return res.status(200).json({
      message: "Order status updated",
      order: sanitizeOrderForRider(order),
    });
  } catch (error) {
    console.error("Error updating order status:", error);
    return res.status(500).json({ message: "Error updating order status" });
  }
};
export const endTrialPhase = async (req, res) => {
  const { orderId, otp } = req.body;
  try {
    const cleanOrderId = normalizeOrderId(orderId);
    const order = await findAnyOrderById(cleanOrderId);
    if (!order) return res.status(404).json({ message: "Order not found" });

    const terminalMsg = getOrderTerminalGuardMessage(order, { allowCompleted: true });
    if (terminalMsg) {
      return res.status(400).json({ message: terminalMsg });
    }
    if (order.deliveryRiderId && !isRiderAssignedToOrder(order, req.riderId)) {
      return res.status(403).json({ message: "Not authorized for this order" });
    }

    if (order.orderStatus === "completed" || hasTrialEnded(order)) {
      return res.status(200).json({
        message: "Trial phase already ended. Order state refreshed.",
        trialAlreadyEnded: true,
        trialPhaseDurationMinutes: order.trialPhaseDuration || 0,
        overtimePenalty: order.overtimePenalty || 0,
        finalBilling: order.finalBilling,
        order: sanitizeOrderForRider(order),
      });
    }

    const validStatuses = ["try_phase", "selection_made", "return_in_progress"];
    const validRiderStatuses = ["try_phase", "returning"];
    if (
      !order.trialPhaseStart &&
      !validStatuses.includes(order.orderStatus) &&
      !validRiderStatuses.includes(order.deliveryRiderStatus)
    ) {
      return res.status(400).json({
        message: "Please verify Customer Handover OTP to start the trial before ending it."
      });
    }

    if (!hasCustomerMadeSelection(order)) {
      return res.status(400).json({
        message: "Waiting for customer to select Keep/Return items before concluding the trial."
      });
    }

    if (!order.otp || !otp || String(order.otp) !== String(otp).trim()) {
      return res.status(400).json({ message: "Invalid OTP. Please enter the valid OTP from customer." });
    }

    // Record end time and compute actual duration
    const now = new Date();
    order.trialPhaseEnd = now;

    const startTime = order.trialPhaseStart ? new Date(order.trialPhaseStart) : now;
    const durationMs = now - startTime;
    const durationMinutes = Math.max(0, Math.floor(durationMs / (1000 * 60)));

    order.trialPhaseDuration = durationMinutes;

    const { billing } = await recalculateOrderBilling({ order, trialEndFallback: now });
    const overtimePenalty = billing.overtimePenalty;
    const hasSelectionMade = hasCustomerMadeSelection(order);

    // If orderStatus was already selection_made or returning, preserve it;
    // only mark customerDeliveryStatus as awaiting_payment once customer has selected items.
    if (order.orderStatus === "try_phase") {
      order.deliveryRiderStatus = "try_phase";
      order.customerDeliveryStatus = hasSelectionMade ? "awaiting_payment" : "try_your_fits";
    }

    // Clear OTP after successful verification so it cannot be reused
    order.otp = null;

    await order.save();

    const io = req.io || getIO();
    emitOrderUpdate(io, cleanOrderId, order);

    const trialEndedPayload = {
      orderId: cleanOrderId,
      trialPhaseEnd: order.trialPhaseEnd.toISOString(),
      trialPhaseDuration: durationMinutes,
      overtimePenalty,
      finalBilling: order.finalBilling,
      totalPayable: order.finalBilling?.totalPayable ?? 0,
      customerDeliveryStatus: order.customerDeliveryStatus,
    };

    // Emit trialPhaseEnded event to all relevant rooms (order + user)
    if (io) {
      io.to(cleanOrderId).emit('trialPhaseEnded', trialEndedPayload);
      if (orderId && orderId !== cleanOrderId) {
        io.to(orderId).emit('trialPhaseEnded', trialEndedPayload);
      }
      if (order._id && String(order._id) !== cleanOrderId) {
        io.to(String(order._id)).emit('trialPhaseEnded', trialEndedPayload);
      }
      const userId = order.userId?._id ? order.userId._id.toString() : order.userId?.toString();
      if (userId) {
        const cleanUserId = String(userId).replace(/^["']|["']$/g, '').trim();
        io.to(`user:${cleanUserId}`).emit('trialPhaseEnded', trialEndedPayload);
        io.to(cleanUserId).emit('trialPhaseEnded', trialEndedPayload);
      }
    }

    return res.status(200).json({
      message: "Trial phase ended successfully. Amount calculated.",
      trialPhaseDurationMinutes: durationMinutes,
      overtimePenalty,
      finalBilling: order.finalBilling,
      order: sanitizeOrderForRider(order),
    });
  } catch (error) {
    console.error("Error ending trial phase:", error);
    return res.status(500).json({ message: "Error ending trial phase" });
  }
};

export const verifyOtpOnReturn = async (req, res) => {
  try {
    const { orderId, otp } = req.body;
    const cleanOrderId = orderId ? String(orderId).replace(/^["']|["']$/g, '').trim() : '';

    const order = await findAnyOrderById(cleanOrderId);
    if (!order) return res.status(404).json({ message: "Order not found" });
    const terminalMsg = getOrderTerminalGuardMessage(order);
    if (terminalMsg) {
      return res.status(400).json({ message: terminalMsg });
    }
    if (!isRiderAssignedToOrder(order, req.riderId)) {
      return res.status(403).json({ message: "Not authorized for this order" });
    }
    if (order.paymentStatus !== "paid") {
      return res.status(400).json({ message: "Customer payment must be completed before starting return." });
    }
    if (!order.otp || !otp || String(order.otp) !== String(otp).trim()) {
      return res.status(400).json({ message: "Invalid OTP" });
    }

    order.deliveryRiderStatus = "returning";
    order.orderStatus = "return_in_progress";
    order.customerDeliveryStatus = "completed";
    order.otp = null; // Clear OTP after use

    await order.save();
    emitOrderUpdate(req.io, cleanOrderId, order);

    // 📱 Rider notification: "Return verified, you're done!"
    notifyOrderEvent("rider", "return_complete", {
      riderId: req.riderId,
      orderId: order._id,
    });

    // 📱 Customer notification: "Order fully complete"
    notifyOrderEvent("customer", "delivery_complete", {
      userId: order.userId,
      orderId: order._id,
    });

    res.status(200).json({ message: "Return OTP verified. Order complete.", order });
  } catch (error) {
    console.error("Error in verifyOtpOnReturn:", error);
    res.status(500).json({ message: "❌ " + error.message });
  }
};

export const reachedReturnMerchant = async (req, res) => {
  try {
    const { orderId, latitude, longitude } = req.body; // Fixed: was 'latitue'

    if (!orderId) {
      return res.status(400).json({ message: "orderId is required" });
    }

    const order = await findAnyOrderById(orderId);
    if (!order) {
      return res.status(404).json({ message: "Order not found" });
    }
    const terminalMsg = getOrderTerminalGuardMessage(order);
    if (terminalMsg) {
      return res.status(400).json({ message: terminalMsg });
    }
    if (!isRiderAssignedToOrder(order, req.riderId)) {
      return res.status(403).json({ message: "Not authorized for this order" });
    }

    const recoverySettled = ["paid_online", "paid_via_qr", "paid_cash", "absorbed"].includes(
      order.deliveryFeeRecovery?.status
    );
    if (order.paymentStatus !== "paid" && !recoverySettled) {
      return res.status(400).json({ message: "Customer payment must be settled before returning to merchant." });
    }
    const hasReturnedItems = (order.items || []).some(
      (i) => i.status !== "out_of_stock" && i.tryStatus === "returned"
    );
    if (!hasReturnedItems) {
      return res.status(400).json({ message: "No returned items found on this order." });
    }
    if (!order.photoVerified && !(Array.isArray(order.returnPhotos) && order.returnPhotos.length > 0)) {
      return res.status(400).json({ message: "Please upload return verification photos before heading back to the merchant." });
    }

    // Generate a return OTP for merchant to verify the return handover (preserve existing if already generated)
    if (!order.otp) {
      order.otp = Math.floor(1000 + Math.random() * 9000);
    }

    // Geo-check: only if coordinates are provided and merchant coords exist
    if (latitude != null && longitude != null && order.pickupLocation?.coordinates?.length === 2) {
      const [merchantLng, merchantLat] = order.pickupLocation.coordinates;
      const distance = getDistance(latitude, longitude, merchantLat, merchantLng);
      if (distance > 500) {
        return res.status(400).json({
          message: `Rider is ${Math.round(distance)}m from merchant — must be within 500m`,
          distanceMeters: Math.round(distance),
        });
      }
    }

    // Correct statuses for return arrival at merchant
    order.deliveryRiderStatus = "at_merchant_return";
    order.orderStatus = "return_in_progress";
    await order.save();

    emitOrderUpdate(req.io, orderId, order);
    // Clone the order and hide the OTP from the rider's HTTP response
    const safeOrder = order.toObject();
    delete safeOrder.otp;

    res.status(200).json({
      message: "Rider confirmed at merchant location for return",
      order: safeOrder,
    });
  } catch (error) {
    console.error("Error in reachedReturnMerchant:", error);
    res.status(500).json({ message: "❌ " + error.message });
  }
};

export const verifyMerchantReturnOtp= async (req, res) => {
  try {
    const { orderId, otp } = req.body;

    const order = await findAnyOrderById(orderId);
    if (!order) return res.status(404).json({ message: "Order not found" });

    const terminalMsg = getOrderTerminalGuardMessage(order, { allowCompleted: true });
    if (terminalMsg) {
      return res.status(400).json({ message: terminalMsg });
    }
    if (order.deliveryRiderId && !isRiderAssignedToOrder(order, req.riderId)) {
      return res.status(403).json({ message: "Not authorized for this order" });
    }
    if (order.orderStatus === "completed" || order.deliveryRiderStatus === "completed") {
      return res.status(200).json({
        message: "Return OTP verified. Order complete.",
        order: sanitizeOrderForRider(order),
      });
    }
    if (order.deliveryRiderStatus !== "at_merchant_return") {
      return res.status(400).json({ message: "Please confirm arrival at the merchant store first." });
    }
    if (!order.otp || !otp || String(order.otp) !== String(otp).trim()) {
      return res.status(400).json({ message: "Invalid return OTP. Please verify the 4-digit code with the merchant." });
    }

    order.deliveryRiderStatus = "completed";
    order.orderStatus = "completed";
    order.otp = null; // Clear OTP after use

    // Safety net: ensure order is settled before emitting & returning so rider receives settlementBreakdown/waitingTimeCharge
    if (order.settlementStatus !== "settled") {
      try {
        const { settleOrder } = await import("../../helperFns/orderSettlement.js");
        await settleOrder(order);
      } catch (settleErr) {
        console.error("Settlement error in verifyMerchantReturnOtp (non-fatal):", settleErr);
      }
    }

    await order.save();
    emitOrderUpdate(req.io, orderId, order);

    // ✅ Release reserved inventory in ProductFlat for returned items
    const returnedItems = (order.items || []).filter(item => item.tryStatus === 'returned');
    for (const item of returnedItems) {
      if (item.variantId) {
        try {
          await ProductFlat.updateOne(
            { _id: item.variantId },
            { $inc: { reservedStock: -(item.quantity || 1) } }
          );
        } catch (stockErr) {
          console.error(`Error releasing reserved stock for return item ${item.variantId}:`, stockErr);
        }
      }
    }

    // ✅ Free the rider in DB
    if (order.deliveryRiderId) {
      const deliveryRiderModel = (await import("../../models/deliveryRider.model.js")).default;
      await deliveryRiderModel.findByIdAndUpdate(order.deliveryRiderId, {
        currentOrderId: null,
        isBusy: false,
        isAvailable: true,
      });

      // ✅ Free rider from redis meta
      try {
        const { setRiderMeta, getRiderMeta } = await import("../../helperFns/deliveryRiderFns.js");
        const meta = await getRiderMeta(order.deliveryRiderId.toString());
        await setRiderMeta(order.deliveryRiderId.toString(), meta?.zoneId || 'global', {
          isBusy: "false",
          assignedOrderId: "",
        });
      } catch (redisErr) {
        console.error("Redis meta cleanup error (non-fatal):", redisErr);
      }

      // Associate this order with the rider's active online session
      try {
        await addOrderToSession(order.deliveryRiderId.toString(), order._id.toString());
      } catch (sessionErr) {
        console.error("Session order association error (non-fatal):", sessionErr);
      }
    }

    // (Settlement already ensured above)

    // 📱 Rider notification: "Return verified, you're done!"
    notifyOrderEvent("rider", "return_complete", {
      riderId: req.riderId,
      orderId: order._id,
    });

    // 📱 Customer notification: "Order fully complete"
    notifyOrderEvent("customer", "delivery_complete", {
      userId: order.userId,
      orderId: order._id,
    });

    res.status(200).json({
      message: "Return OTP verified. Order complete.",
      order: sanitizeOrderForRider(order),
    });
  } catch (error) {
    console.error("Error in verifyOtpOnReturn:", error);
    res.status(500).json({ message: "❌ " + error.message });
  }
};

export const updateRiderLocation = async (req, res) => {
  try {
    const { lat, lng, orderId: bodyOrderId } = req.body;
    const riderId = req.riderId;

    if (!riderId || lat == null || lng == null) {
      return res.status(400).json({ message: "riderId, lat, and lng are required" });
    }

    const currentMeta = await getRiderMeta(riderId.toString());
    const zoneId = await inferZone(lat, lng);

    let assignedOrderId = normalizeOrderId(currentMeta?.assignedOrderId || bodyOrderId || "");
    let assignedOrderUserId = null;

    if (!assignedOrderId) {
      const rider = await deliveryRiderModel.findById(riderId).select("currentOrderId").lean();
      if (rider?.currentOrderId) {
        assignedOrderId = rider.currentOrderId.toString();
      }
    }

    if (assignedOrderId) {
      try {
        const activeOrder = await Order.findById(assignedOrderId)
          .select("orderStatus deliveryRiderStatus userId deliveryRiderId")
          .lean();
        const isTerminal =
          !activeOrder ||
          ["completed", "cancelled", "rejected"].includes(activeOrder.orderStatus) ||
          ["completed", "cancelled"].includes(activeOrder.deliveryRiderStatus);
        if (isTerminal) {
          assignedOrderId = "";
        } else {
          assignedOrderUserId = activeOrder.userId?._id
            ? activeOrder.userId._id.toString()
            : activeOrder.userId?.toString() || null;
        }
      } catch {
        assignedOrderId = "";
      }
    }

    const newMeta = {
      isOnline: true,
      isBusy: !!assignedOrderId,
      socketId: currentMeta?.socketId || "",
      lastSeenAt: Date.now(),
      zoneId,
      assignedOrderId,
    };

    await setRiderMeta(riderId.toString(), zoneId, newMeta);

    // Put rider in Redis geo set if they are online and not busy
    if (!newMeta.isBusy && !newMeta.assignedOrderId) {
      await geoAdd(zoneId, lng, lat, riderId.toString());
    }

    await setHeartbeat(riderId.toString(), zoneId, 120);

    // Update online session heartbeat
    await heartbeatSession(riderId.toString());

    // Emit live updates to any socket rooms (order room + customer user room)
    if (req.io) {
      if (!newMeta.isBusy && !newMeta.assignedOrderId) {
        req.io.emit(`riderAvailable:${zoneId}`, { zoneId, riderId: riderId.toString() });
      }

      if (assignedOrderId) {
        const locPayload = {
          orderId: assignedOrderId,
          riderId: riderId.toString(),
          lat,
          lng,
          ts: Date.now(),
        };
        req.io.to(assignedOrderId).emit("riderLocationUpdate", locPayload);
        if (assignedOrderUserId) {
          const cleanUserId = normalizeOrderId(assignedOrderUserId);
          req.io.to(`user:${cleanUserId}`).emit("riderLocationUpdate", locPayload);
          req.io.to(cleanUserId).emit("riderLocationUpdate", locPayload);
        }
      }
    }

    // Update location in MongoDB model for backup
    await deliveryRiderModel.findByIdAndUpdate(riderId, {
      location: {
        type: "Point",
        coordinates: [lng, lat],
        updatedAt: new Date()
      }
    });

    return res.status(200).json({ success: true, message: "Location updated successfully", zoneId });
  } catch (error) {
    console.error("Error in updateRiderLocation REST controller:", error);
    return res.status(500).json({ message: "Internal server error", error: error.message });
  }
};

export const getActiveOrder = async (req, res) => {
  try {
    const riderId = req.riderId;
    const rider = await deliveryRiderModel.findById(riderId);
    if (!rider) {
      return res.status(404).json({ message: "Rider not found" });
    }

    const terminalStatuses = ["completed", "cancelled", "rejected", "returned"];
    let order = null;
    let hadStaleCurrentOrder = false;

    if (rider.currentOrderId) {
      const candidate = await findAnyOrderPopulated(rider.currentOrderId);
      if (candidate && !terminalStatuses.includes(candidate.orderStatus) && candidate.deliveryRiderStatus !== "cancelled") {
        order = candidate;
      } else {
        hadStaleCurrentOrder = true;
      }
    }

    // Fallback: search for any active order assigned to this rider
    if (!order) {
      order = await Order.findOne({
        deliveryRiderId: riderId,
        orderStatus: { $nin: terminalStatuses },
        deliveryRiderStatus: { $ne: "cancelled" },
      })
        .populate("merchantId")
        .populate("warehouseId", "name code address phone manager")
        .populate('userId', 'name phoneNumber');
    }

    // Self-heal stale rider.currentOrderId & Redis meta when no active order exists
    if (!order && (hadStaleCurrentOrder || rider.currentOrderId)) {
      await deliveryRiderModel.findByIdAndUpdate(riderId, {
        currentOrderId: null,
        isBusy: false,
        isAvailable: true,
      });
      try {
        const meta = await getRiderMeta(riderId.toString());
        await setRiderMeta(riderId.toString(), meta?.zoneId || 'global', {
          isBusy: "false",
          assignedOrderId: "",
        });
      } catch (redisErr) {
        console.error("Redis meta self-heal error in getActiveOrder:", redisErr);
      }
    } else if (order && (!rider.currentOrderId || rider.currentOrderId.toString() !== order._id.toString())) {
      await deliveryRiderModel.findByIdAndUpdate(riderId, {
        currentOrderId: order._id,
        isBusy: true,
      });
    }

    return res.status(200).json({ success: true, order: sanitizeOrderForRider(order) });
  } catch (error) {
    console.error("Error in getActiveOrder:", error);
    return res.status(500).json({ message: "Error fetching active order" });
  }
};

/**
 * Fetch current status of a specific order assigned to this rider (including terminal states
 * like completed/cancelled) so post-handover payment checks never mistake completion for cancellation.
 */
export const getOrderStatusForRider = async (req, res) => {
  try {
    const cleanId = normalizeOrderId(req.params.orderId);
    if (!cleanId) {
      return res.status(400).json({ success: false, message: "orderId is required" });
    }
    const order = await findAnyOrderPopulated(cleanId);
    if (!order) {
      return res.status(404).json({ success: false, message: "Order not found" });
    }
    if (!isRiderAssignedToOrder(order, req.riderId)) {
      return res.status(403).json({ success: false, message: "Not authorized for this order" });
    }
    return res.status(200).json({ success: true, order: sanitizeOrderForRider(order) });
  } catch (error) {
    console.error("Error in getOrderStatusForRider:", error);
    return res.status(500).json({ success: false, message: "Error fetching order status" });
  }
};

/**
 * Rider confirms they collected the delivery fee directly from customer via QR.
 * This triggers settlement with riderPaidDirectly flag, so FlashFits doesn't double-pay.
 */
export const confirmQrCollection = async (req, res) => {
  try {
    const { orderId } = req.params;
    const riderId = req.riderId;

    const order = await findAnyOrderById(orderId);
    if (!order) return res.status(404).json({ message: "Order not found" });

    // Validate rider is assigned to this order
    if (order.deliveryRiderId?.toString() !== riderId) {
      return res.status(403).json({ message: "You are not assigned to this order" });
    }

    // Validate delivery fee recovery is pending
    if (!order.deliveryFeeRecovery?.required || order.deliveryFeeRecovery?.status !== 'pending') {
      return res.status(400).json({ message: "No pending delivery fee recovery for this order" });
    }

    // Mark as collected via QR
    order.deliveryFeeRecovery.status = 'paid_via_qr';
    order.deliveryFeeRecovery.collectedByRider = true;
    order.deliveryFeeRecovery.paidAt = new Date();

    // Complete the order flow
    order.orderStatus = "selection_made";
    order.customerDeliveryStatus = "completed";
    order.deliveryRiderStatus = "returning";

    // Settle the order — settlement will see collectedByRider=true and skip rider payout
    try {
      const { settleOrder } = await import("../../helperFns/orderSettlement.js");
      await settleOrder(order);
    } catch (settleErr) {
      console.error("Settlement error (QR collection, non-fatal):", settleErr.message);
      order.settlementStatus = 'failed';
    }

    await order.save();

    // Emit real-time update to customer app
    const io = getIO();
    emitOrderUpdate(io, orderId, order);

    // Notify customer
    try {
      await notifyOrderEvent('customer', 'delivery_fee_collected', {
        userId: order.userId,
        orderId: order._id,
        amount: order.deliveryFeeRecovery?.amount,
      });
    } catch (e) {
      console.error("Notification error (non-fatal):", e);
    }

    return res.status(200).json({
      success: true,
      message: `Delivery fee ₹${order.deliveryFeeRecovery.amount} marked as collected via QR.`,
      order,
    });
  } catch (error) {
    console.error("Error in confirmQrCollection:", error);
    return res.status(500).json({ message: "Server error" });
  }
};

/**
 * Rider reports that the customer refused to pay the delivery fee.
 * Admin will be notified. FlashFits absorbs the cost + customer gets a penalty.
 */
export const reportDeliveryFeeRefusal = async (req, res) => {
  try {
    const { orderId } = req.params;
    const riderId = req.riderId;

    const order = await findAnyOrderById(orderId);
    if (!order) return res.status(404).json({ message: "Order not found" });

    // Validate rider is assigned to this order
    if (order.deliveryRiderId?.toString() !== riderId) {
      return res.status(403).json({ message: "You are not assigned to this order" });
    }

    if (!order.deliveryFeeRecovery?.required || order.deliveryFeeRecovery?.status !== 'pending') {
      return res.status(400).json({ message: "No pending delivery fee recovery for this order" });
    }

    // FlashFits absorbs the cost
    order.deliveryFeeRecovery.status = 'absorbed';
    order.orderStatus = "selection_made";
    order.customerDeliveryStatus = "completed";
    order.deliveryRiderStatus = "returning";

    // Settle normally — FlashFits pays rider since customer didn't pay
    try {
      const { settleOrder } = await import("../../helperFns/orderSettlement.js");
      await settleOrder(order);
    } catch (settleErr) {
      console.error("Settlement error (fee refusal, non-fatal):", settleErr.message);
      order.settlementStatus = 'failed';
    }

    await order.save();

    // Increment customer's penalty counter
    try {
      const User = (await import("../../models/user.model.js")).default;
      await User.findByIdAndUpdate(order.userId, { $inc: { deliveryFeePenalties: 1 } });
    } catch (e) {
      console.error("Error incrementing penalty (non-fatal):", e);
    }

    // Emit real-time update
    const ioReport = getIO();
    emitOrderUpdate(ioReport, orderId, order);

    // Notify admin
    try {
      const { notifyAdmin } = await import("../../helperFns/notificationHelper.js");
      await notifyAdmin({
        type: 'warning',
        title: '⚠️ Delivery Fee Refusal',
        body: `Customer refused to pay ₹${order.deliveryFeeRecovery.amount} delivery fee for order #${order._id.toString().slice(-5).toUpperCase()}. Cost absorbed by FlashFits. Customer penalty incremented.`,
        data: { orderId: order._id.toString() },
      });
    } catch (e) {
      console.error("Admin notification error (non-fatal):", e);
    }

    return res.status(200).json({
      success: true,
      message: "Delivery fee refusal reported. Admin will be notified.",
      order,
    });
  } catch (error) {
    console.error("Error in reportDeliveryFeeRefusal:", error);
    return res.status(500).json({ message: "Server error" });
  }
};

/**
 * Rider confirms cash collected from customer for kept items / delivery fee / overtime.
 */
export const confirmCashCollection = async (req, res) => {
  try {
    const rawOrderId = req.params.orderId || req.body.orderId;
    const cleanOrderId = rawOrderId ? String(rawOrderId).replace(/^["']|["']$/g, '').trim() : '';
    const riderId = req.riderId;

    const order = await findAnyOrderById(cleanOrderId);
    if (!order) return res.status(404).json({ message: "Order not found" });

    const terminalMsg = getOrderTerminalGuardMessage(order, { allowCompleted: true });
    if (terminalMsg) {
      return res.status(400).json({ message: terminalMsg });
    }

    // Validate rider is assigned to this order
    if (!isRiderAssignedToOrder(order, riderId)) {
      return res.status(403).json({ message: "You are not assigned to this order" });
    }

    if (!order.trialPhaseEnd && !hasTrialEnded(order)) {
      return res.status(400).json({ message: "Please verify the Customer Trial Completion OTP before confirming payment." });
    }
    if (!hasCustomerMadeSelection(order) && !(order.deliveryFeeRecovery?.required && order.deliveryFeeRecovery?.status === "pending")) {
      return res.status(400).json({ message: "Customer must select Keep/Return items before confirming payment." });
    }

    // Idempotent guard: never double-deduct stock or overwrite online payment if already paid
    if (order.paymentStatus === "paid") {
      const existingReturns = (order.items || []).some((i) => i.status !== "out_of_stock" && i.tryStatus === "returned");
      return res.status(200).json({
        success: true,
        message: "Order payment is already recorded.",
        order: sanitizeOrderForRider(order),
        hasReturns: existingReturns,
      });
    }

    // Mark payment status as paid
    order.paymentStatus = "paid";
    order.paymentMethod = "cod";
    order.otp = null;
    if (!order.trialPhaseEnd && order.trialPhaseStart) {
      order.trialPhaseEnd = new Date();
    }
    if (!order.razorpayPaymentId) {
      order.razorpayPaymentId = `cod_cash_${Date.now()}`;
    }

    if (order.deliveryFeeRecovery?.required) {
      order.deliveryFeeRecovery.status = "paid_cash";
      order.deliveryFeeRecovery.collectedByRider = true;
      order.deliveryFeeRecovery.paidAt = new Date();
    }

    const returnedItems = (order.items || []).filter((i) => i.status !== 'out_of_stock' && i.tryStatus === "returned");
    const hasReturns = returnedItems.length > 0;
    const allItemsAccepted = !hasReturns;

    order.orderStatus = hasReturns ? "return_in_progress" : "completed";
    order.customerDeliveryStatus = "completed";
    order.deliveryRiderStatus = hasReturns ? "returning" : "completed";

    // Deduct stock for accepted items if customer kept items
    const acceptedItems = (order.items || []).filter(
      item => item.status !== 'out_of_stock' && (item.tryStatus === "accepted" || item.tryStatus === "not-triable")
    );
    for (const item of acceptedItems) {
      try {
        let targetDoc = null;
        if (item.variantId) {
          targetDoc = await ProductFlat.findById(item.variantId);
        }
        if (!targetDoc && item.productId) {
          const docs = await ProductFlat.find({ styleGroupId: item.productId, size: item.size });
          targetDoc = docs.find(d => generateColorVariantId(item.productId.toString(), d.color?.name) === item.variantId?.toString()) || docs[0];
        }
        if (targetDoc) {
          await ProductFlat.updateOne(
            { _id: targetDoc._id },
            { $inc: { stock: -item.quantity, reservedStock: -item.quantity } }
          );
        }
      } catch (stockErr) {
        console.error("Stock deduction error in confirmCashCollection (non-fatal):", stockErr);
      }
    }

    // Free rider if no return trip is required
    if (allItemsAccepted && order.deliveryRiderId) {
      try {
        await deliveryRiderModel.findByIdAndUpdate(order.deliveryRiderId, {
          currentOrderId: null,
          isBusy: false,
          isAvailable: true,
        });
        const meta = await getRiderMeta(order.deliveryRiderId.toString());
        await setRiderMeta(order.deliveryRiderId.toString(), meta?.zoneId || 'global', {
          isBusy: "false",
          assignedOrderId: "",
        });
      } catch (riderCleanupErr) {
        console.error("Rider free cleanup error in confirmCashCollection (non-fatal):", riderCleanupErr);
      }
    }

    // Run settlement
    try {
      const { settleOrder } = await import("../../helperFns/orderSettlement.js");
      await settleOrder(order);
    } catch (settleErr) {
      console.error("Settlement error (cash collection, non-fatal):", settleErr.message);
    }

    await order.save();

    // Record offer usage idempotently for any offers applied to this order
    if (order.userId && order.appliedOffers && order.appliedOffers.length > 0) {
      const orderModelName = order.constructor?.modelName || "Order";
      for (const offer of order.appliedOffers) {
        if (offer.offerId) {
          recordOfferUsage(
            order.userId,
            offer.offerId,
            order._id,
            orderModelName,
            offer.discountApplied || 0
          ).catch((err) =>
            console.error("Offer usage recording error in confirmCashCollection (non-fatal):", err.message)
          );
        }
      }
    }

    const io = req.io || getIO();
    emitOrderUpdate(io, cleanOrderId, order);

    const cashCollectedPayload = {
      orderId: cleanOrderId,
      amountCollected: order.finalBilling?.totalPayable ?? order.totalAmount ?? 0,
      hasReturns,
      paymentStatus: 'paid',
      orderStatus: order.orderStatus,
      customerDeliveryStatus: order.customerDeliveryStatus,
    };

    if (io) {
      io.to(cleanOrderId).emit('cashCollected', cashCollectedPayload);
      if (rawOrderId && rawOrderId !== cleanOrderId) {
        io.to(rawOrderId).emit('cashCollected', cashCollectedPayload);
      }
      if (order._id && String(order._id) !== cleanOrderId) {
        io.to(String(order._id)).emit('cashCollected', cashCollectedPayload);
      }
      const userId = order.userId?._id ? order.userId._id.toString() : order.userId?.toString();
      if (userId) {
        const cleanUserId = String(userId).replace(/^["']|["']$/g, '').trim();
        io.to(`user:${cleanUserId}`).emit('cashCollected', cashCollectedPayload);
        io.to(cleanUserId).emit('cashCollected', cashCollectedPayload);
      }
    }

    notifyOrderEvent("customer", "payment_confirmed", {
      userId: order.userId,
      orderId: order._id,
    });

    if (allItemsAccepted) {
      notifyOrderEvent("customer", "delivery_complete", {
        userId: order.userId,
        orderId: order._id,
      });
    } else if (order.deliveryRiderId) {
      notifyOrderEvent("rider", "return_started", {
        riderId: order.deliveryRiderId,
        orderId: order._id,
      });
    }

    return res.status(200).json({
      success: true,
      message: "Cash collection confirmed. Order marked as paid.",
      order: sanitizeOrderForRider(order),
      hasReturns,
    });
  } catch (error) {
    console.error("Error in confirmCashCollection:", error);
    return res.status(500).json({ message: "Server error", error: error.message });
  }
};

/**
 * Upload return evidence photos (single-item or batch multi-item) to Cloudinary.
 */
export const uploadReturnPhotos = async (req, res) => {
  try {
    const cleanOrderId = normalizeOrderId(req.body?.orderId);
    if (!cleanOrderId) {
      return res.status(400).json({ message: "orderId is required" });
    }

    const order = await findAnyOrderById(cleanOrderId);
    if (!order) return res.status(404).json({ message: "Order not found" });

    const terminalMsg = getOrderTerminalGuardMessage(order);
    if (terminalMsg) {
      return res.status(400).json({ message: terminalMsg });
    }
    if (!isRiderAssignedToOrder(order, req.riderId)) {
      return res.status(403).json({ message: "Not authorized for this order" });
    }

    if (!req.files || req.files.length === 0) {
      return res.status(400).json({ message: "No photos uploaded. Please capture or select at least one photo." });
    }

    const photoMeta = normalizeReturnPhotoMeta(req.body, req.files.length);
    const uploadedPhotos = [];

    for (let i = 0; i < req.files.length; i++) {
      const file = req.files[i];
      const meta = photoMeta[i] || { itemId: null, caption: "general" };
      const result = await uploadToCloudinary(file.buffer, {
        folder: `flashfits/returns/${cleanOrderId}`,
        resource_type: "image",
      });

      const photo = {
        url: result.secure_url,
        public_id: result.public_id,
        itemId: meta.itemId,
        caption: meta.caption,
        uploadedAt: new Date(),
      };

      if (!order.returnPhotos) {
        order.returnPhotos = [];
      }
      order.returnPhotos.push(photo);
      uploadedPhotos.push(photo);
    }

    order.photoVerified = true;
    await order.save();

    const io = req.io || getIO();
    if (io) {
      emitOrderUpdate(io, cleanOrderId, order);
      const photoPayload = {
        orderId: cleanOrderId,
        photoVerified: true,
        returnPhotos: order.returnPhotos,
      };
      io.to(cleanOrderId).emit("photoVerified", photoPayload);
      if (order.deliveryRiderId) {
        io.to(`rider:${order.deliveryRiderId.toString()}`).emit("photoVerified", photoPayload);
      }
      const userId = order.userId?._id ? order.userId._id.toString() : order.userId?.toString();
      if (userId) {
        const cleanUserId = String(userId).replace(/^["']|["']$/g, '').trim();
        io.to(`user:${cleanUserId}`).emit("photoVerified", photoPayload);
        io.to(cleanUserId).emit("photoVerified", photoPayload);
      }
    }

    return res.status(200).json({
      success: true,
      message: `${uploadedPhotos.length} photo(s) uploaded for return evidence.`,
      photos: uploadedPhotos,
      order: sanitizeOrderForRider(order),
    });
  } catch (err) {
    console.error("Return photo upload error:", err);
    return res.status(500).json({ message: err?.message || "Photo upload failed. Please try again." });
  }
};

export const reportShopClosed = async (req, res) => {
  try {
    const cleanOrderId = normalizeOrderId(req.params.orderId || req.body?.orderId);
    const riderId = req.riderId;
    const note = String(req.body?.note || '').trim();
    const lat = Number(req.body?.latitude);
    const lng = Number(req.body?.longitude);

    if (!cleanOrderId) {
      return res.status(400).json({ message: 'Valid orderId is required' });
    }

    const order = await findAnyOrderById(cleanOrderId);
    if (!order) {
      return res.status(404).json({ message: 'Order not found' });
    }
    if (!isRiderAssignedToOrder(order, riderId)) {
      return res.status(403).json({ message: 'You are not assigned to this order' });
    }

    // 1. Block after packed: store already packed this order, so it cannot be auto-cancelled as closed
    if (order.orderStatus === 'packed') {
      return res.status(400).json({
        message: 'This order was already marked Packed by the store. Please contact Support if pickup fails.',
      });
    }

    const allowedStatuses = ['placed', 'accepted', 'en_route_pickup', 'at_pickup'];
    if (!allowedStatuses.includes(order.orderStatus)) {
      return res.status(400).json({
        message: `Cannot report shop closed when order is "${order.orderStatus}"`,
      });
    }

    // 2. Geofence / Arrival Guard: verify rider is within 250m of shop pickupLocation
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
      return res.status(400).json({ message: 'Current GPS location (latitude, longitude) is required.' });
    }
    let distanceMeters = null;
    const shopCoords = order.pickupLocation?.coordinates;
    if (Array.isArray(shopCoords) && shopCoords.length >= 2) {
      const [shopLng, shopLat] = shopCoords;
      distanceMeters = Math.round(haversineDistance(lat, lng, Number(shopLat), Number(shopLng)) * 1000);
      if (distanceMeters > 250) {
        return res.status(403).json({
          message: `You must be at the store (within 250m) to report it closed. Current distance: ${distanceMeters}m.`,
        });
      }
    }

    // 3. Mandatory Closed-Shutter Photo Evidence
    if (!req.file) {
      return res.status(400).json({
        message: 'A live photo of the closed storefront is required to submit this report.',
      });
    }
    const uploadResult = await uploadToCloudinary(req.file.buffer, 'shop-closed-evidence');

    order.orderStatus = 'cancelled';
    order.cancellationReason = note ? `Shop physically closed (${note})` : 'Shop physically closed at pickup';
    order.cancelledBy = 'rider';
    order.cancelledAt = new Date();
    order.shopClosedEvidence = {
      url: uploadResult.secure_url,
      public_id: uploadResult.public_id,
      reportedAt: new Date(),
      distanceMeters,
      riderId,
    };
    await order.save();

    // Release reserved stock on ProductFlat
    if (Array.isArray(order.items)) {
      for (const item of order.items) {
        if (item.variantId) {
          await ProductFlat.updateOne(
            { _id: item.variantId, reservedStock: { $gt: 0 } },
            { $inc: { reservedStock: -(item.quantity || 1) } }
          ).catch(() => {});
        }
      }
    }

    // Mark store offline so no further orders are routed while closed
    if (order.merchantId) {
      await Merchant.updateOne({ _id: order.merchantId }, { $set: { isOnline: false } }).catch(() => {});
    }

    // Free rider for next orders
    await deliveryRiderModel.updateOne(
      { _id: riderId },
      { $set: { currentOrderId: null, isAvailable: true, isBusy: false } }
    ).catch(() => {});

    const io = getIO();
    if (io) {
      emitOrderUpdate(io, cleanOrderId, order);
      if (order.merchantId) {
        io.to(`merchant_${order.merchantId}`).emit('onlineStatusUpdated', {
          merchantId: String(order.merchantId),
          isOnline: false,
        });
        notifyMerchant(io, order.merchantId, 'store_closed_reported', {
          orderId: cleanOrderId,
          message: `Rider reported your store closed for Order #${cleanOrderId.slice(-6).toUpperCase()}. Your store was switched Offline.`,
          photoUrl: uploadResult.secure_url,
        });
      }
    }

    // 4. Notify Merchant immediately via Push Notification
    if (order.merchantId) {
      sendPushNotifications(
        null,
        null,
        'Store Marked Offline (Closed Report)',
        `A rider reported your store closed for Order #${cleanOrderId.slice(-6).toUpperCase()}. If this was a mistake, toggle Online in Merchant App.`,
        { type: 'STORE_CLOSED_REPORTED', orderId: cleanOrderId, photoUrl: uploadResult.secure_url },
        order.merchantId
      ).catch(() => {});
    }

    // 5. Notify Customer
    await notifyOrderEvent(order, 'ORDER_CANCELLED', {
      title: 'Store Closed — Order Cancelled',
      body: `Our rider found the store closed for Order #${cleanOrderId.slice(-6).toUpperCase()}. Any online payment will be refunded automatically.`,
    }).catch(() => {});

    // 6. Audit Log for Admin oversight
    await logAuditEvent({
      action: 'SHOP_CLOSED_REPORT',
      message: `Rider reported shop closed for Order #${cleanOrderId.slice(-6).toUpperCase()} (${distanceMeters ?? '?'}m away)`,
      orderId: cleanOrderId,
      merchantId: order.merchantId,
      riderId,
      metadata: { distanceMeters, photoUrl: uploadResult.secure_url, note },
    }).catch(() => {});

    return res.status(200).json({
      success: true,
      message: 'Shop closed reported with photo evidence. Customer & merchant notified.',
      photoUrl: uploadResult.secure_url,
    });
  } catch (err) {
    console.error('reportShopClosed error:', err);
    return res.status(500).json({ message: err?.message || 'Failed to report closed shop' });
  }
};
