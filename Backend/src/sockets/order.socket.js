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

  // Project relevant fields for real-time synchronization
  const payload = {
    _id: order._id,
    orderStatus: order.orderStatus,
    deliveryRiderStatus: order.deliveryRiderStatus,
    customerDeliveryStatus: order.customerDeliveryStatus,
    paymentStatus: order.paymentStatus,
    paymentMethod: order.paymentMethod,
    otp: order.otp,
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

  // Always emit to brand / store merchant room(s)
  const merchantRoomIds = new Set();
  const primaryMerchantId = order.merchantId?._id ? order.merchantId._id.toString() : order.merchantId?.toString();
  if (primaryMerchantId) merchantRoomIds.add(primaryMerchantId);
  for (const invId of order.involvedMerchantIds || []) {
    const idStr = invId?._id ? invId._id.toString() : invId?.toString();
    if (idStr) merchantRoomIds.add(idStr);
  }
  for (const mId of merchantRoomIds) {
    io.to(`merchant:${mId}`).emit("orderUpdate", payload);
  }

  // Always emit to warehouse room if warehouse-fulfilled order
  const warehouseId = order.warehouseId?._id ? order.warehouseId._id.toString() : order.warehouseId?.toString();
  const isWarehouseOrder = Boolean(
    order.fulfillmentSource === 'warehouse' ||
    order.fulfillmentType === 'warehouse' ||
    order.source === 'warehouse' ||
    warehouseId
  );
  if (warehouseId && isWarehouseOrder) {
    io.to(`warehouse:${warehouseId}`).emit("orderUpdate", payload);
    io.to(`warehouse:${warehouseId}`).emit("warehouseOrderUpdate", payload);
  }

  // Always emit to user room so customer app receives real-time status transitions
  const userId = order.userId?._id ? order.userId._id.toString() : order.userId?.toString();
  if (userId) {
    const cleanUserId = String(userId).replace(/^["']|["']$/g, '').trim();
    io.to(`user:${cleanUserId}`).emit("orderUpdate", payload);
    if (cleanUserId) {
      io.to(cleanUserId).emit("orderUpdate", payload);
    }
  }

  // Emit to all matching order rooms (clean ID, raw ID, DB ID)
  io.to(cleanId).emit("orderUpdate", payload);
  if (rawId !== cleanId) {
    io.to(rawId).emit("orderUpdate", payload);
  }
  if (dbId !== cleanId && dbId !== rawId) {
    io.to(dbId).emit("orderUpdate", payload);
  }

  // Always emit to assigned rider room so rider stays synced even if order room join lagged
  const riderId = order.deliveryRiderId?._id ? order.deliveryRiderId._id.toString() : order.deliveryRiderId?.toString();
  if (riderId) {
    const cleanRiderId = String(riderId).replace(/^["']|["']$/g, '').trim();
    io.to(`rider:${cleanRiderId}`).emit("orderUpdate", payload);
    io.to(`riderSocket:${cleanRiderId}`).emit("orderUpdate", payload);
  }

  // Always emit to admin room
  io.to("admin:orders").emit("orderUpdate", payload);
  io.to("admin").emit("orderUpdate", payload);

  console.log(`[Socket] Emitted orderUpdate for order ${cleanId} (status: ${order.orderStatus}, riderStatus: ${order.deliveryRiderStatus})`);
};

