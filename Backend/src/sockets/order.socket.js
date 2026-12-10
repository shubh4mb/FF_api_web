import { isCustomerOtpStage, isMerchantOtpStage } from "../helperFns/riderOrderFlowHelper.js";

export const registerOrderSockets = (io, socket) => {
  socket.on("joinOrderRoom", (orderId) => {
    if (!orderId) return;
    const cleanId = String(orderId).replace(/^["']|["']$/g, '').trim();
    socket.join(cleanId);
    socket.join(String(orderId));
    console.log(`[Socket] Socket ${socket.id} joined order rooms: '${cleanId}' and '${orderId}'`);
  });

  socket.on("leaveOrderRoom", (orderId) => {
    if (!orderId) return;
    const cleanId = String(orderId).replace(/^["']|["']$/g, '').trim();
    socket.leave(cleanId);
    socket.leave(String(orderId));
  });

  socket.on("disconnect", () => {
    // cleanup handled by socket.io automatically
  });
};

export const emitOrderUpdate = async (io, orderId, order) => {
  if (!io || !order) return;

  const rawId = orderId ? String(orderId) : String(order._id);
  const cleanId = rawId.replace(/^["']|["']$/g, '').trim();
  const dbId = order._id ? String(order._id) : cleanId;

  // Base payload for shared rooms and rider rooms NEVER includes `otp`
  // so store/merchant OTPs never leak to customers or riders, and shared room
  // emissions never overwrite customer-specific OTP payloads.
  const basePayload = {
    _id: order._id,
    orderStatus: order.orderStatus,
    deliveryRiderStatus: order.deliveryRiderStatus,
    customerDeliveryStatus: order.customerDeliveryStatus,
    paymentStatus: order.paymentStatus,
    paymentMethod: order.paymentMethod,
    items: order.items,
    totalAmount: order.totalAmount,
    finalBilling: order.finalBilling,
    appliedOffers: order.appliedOffers,
    overtimePenalty: order.overtimePenalty,
    waitingTimeCharge: order.waitingTimeCharge,
    originalDeliveryCharge: order.originalDeliveryCharge,
    originalReturnCharge: order.originalReturnCharge,
    deliveryFeeRecovery: order.deliveryFeeRecovery,
    deliveryRiderDetails: order.deliveryRiderDetails,
    merchantDetails: order.merchantDetails,
    deliveryCharge: order.deliveryCharge,
    merchantId: order.merchantId,
    userId: order.userId,
    deliveryRiderId: order.deliveryRiderId,
    deliveryLocation: order.deliveryLocation,
    pickupLocation: order.pickupLocation,
    trialPhaseStart: order.trialPhaseStart,
    trialPhaseEnd: order.trialPhaseEnd,
    trialPhaseDuration: order.trialPhaseDuration,
    photoVerified: order.photoVerified || false,
    returnPhotos: order.returnPhotos || [],
    warehouseId: order.warehouseId,
    warehouseDetails: order.warehouseDetails,
    fulfillmentSource: order.fulfillmentSource || (order.warehouseId ? 'warehouse' : 'merchant'),
    involvedMerchantIds: order.involvedMerchantIds,
    fulfillmentType: order.fulfillmentType,
    settlementStatus: order.settlementStatus,
    packingPhotos: order.packingPhotos,
    reason: order.reason,
    cancelledBy: order.cancelledBy || null,
    cancelledAt: order.cancelledAt || null,
    cancellationRequest: order.cancellationRequest,
    cancellationRequestReason: order.cancellationRequestReason,
    hasUnavailableItems: order.hasUnavailableItems || false,
    customerCancellationAllowed: order.customerCancellationAllowed || false,
    unavailableItemsCount: order.unavailableItemsCount || 0,
  };

  const warehouseId = order.warehouseId?._id ? order.warehouseId._id.toString() : order.warehouseId?.toString();
  const isWarehouseOrder = Boolean(
    order.fulfillmentSource === 'warehouse' ||
    order.fulfillmentType === 'warehouse' ||
    order.source === 'warehouse' ||
    warehouseId
  );

  const merchantOtpPayload = isMerchantOtpStage(order)
    ? { ...basePayload, otp: order.otp }
    : { ...basePayload, otp: null };

  // Always emit to brand / store merchant room(s)
  const merchantRoomIds = new Set();
  const primaryMerchantId = order.merchantId?._id ? order.merchantId._id.toString() : order.merchantId?.toString();
  if (primaryMerchantId) merchantRoomIds.add(primaryMerchantId);
  for (const invId of order.involvedMerchantIds || []) {
    const idStr = invId?._id ? invId._id.toString() : invId?.toString();
    if (idStr) merchantRoomIds.add(idStr);
  }
  for (const mId of merchantRoomIds) {
    // Brand merchants on warehouse orders are read-only and must not receive pickup/return OTPs
    io.to(`merchant:${mId}`).emit("orderUpdate", isWarehouseOrder ? basePayload : merchantOtpPayload);
  }

  // Always emit to warehouse room if warehouse-fulfilled order
  if (warehouseId && isWarehouseOrder) {
    io.to(`warehouse:${warehouseId}`).emit("orderUpdate", merchantOtpPayload);
    io.to(`warehouse:${warehouseId}`).emit("warehouseOrderUpdate", merchantOtpPayload);
  }

  // Always emit to user room with ONLY customer-visible OTP stages
  const customerPayload = {
    ...basePayload,
    otp: isCustomerOtpStage(order) ? order.otp : null,
  };
  const userId = order.userId?._id ? order.userId._id.toString() : order.userId?.toString();
  if (userId) {
    const cleanUserId = String(userId).replace(/^["']|["']$/g, '').trim();
    io.to(`user:${cleanUserId}`).emit("orderUpdate", customerPayload);
    if (cleanUserId) {
      io.to(cleanUserId).emit("orderUpdate", customerPayload);
    }
  }

  // Emit sanitized basePayload (no `otp` key) to shared order rooms
  io.to(cleanId).emit("orderUpdate", basePayload);
  if (rawId !== cleanId) {
    io.to(rawId).emit("orderUpdate", basePayload);
  }
  if (dbId !== cleanId && dbId !== rawId) {
    io.to(dbId).emit("orderUpdate", basePayload);
  }

  // Always emit to assigned rider room (no `otp` key)
  const riderId = order.deliveryRiderId?._id ? order.deliveryRiderId._id.toString() : order.deliveryRiderId?.toString();
  if (riderId) {
    const cleanRiderId = String(riderId).replace(/^["']|["']$/g, '').trim();
    io.to(`rider:${cleanRiderId}`).emit("orderUpdate", basePayload);
    io.to(`riderSocket:${cleanRiderId}`).emit("orderUpdate", basePayload);
  }

  // Always emit to admin room
  const adminPayload = { ...basePayload, otp: order.otp ?? null };
  io.to("admin:orders").emit("orderUpdate", adminPayload);
  io.to("admin").emit("orderUpdate", adminPayload);

  console.log(`[Socket] Emitted orderUpdate for order ${cleanId} (status: ${order.orderStatus}, riderStatus: ${order.deliveryRiderStatus})`);
};

