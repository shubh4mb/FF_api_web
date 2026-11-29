/**
 * Domain rules separating commercial brand ownership (merchantId / involvedMerchantIds)
 * from operational fulfillment (fulfillmentSource === 'warehouse' + warehouseId).
 *
 * Pure helper (no DB/Redis side effects) so controllers and unit tests share one truth.
 */

export const isWarehouseFulfilledOrder = (order, isLegacyWarehouseOrder = false) =>
  Boolean(isLegacyWarehouseOrder || order?.fulfillmentSource === 'warehouse' || order?.warehouseId);

/**
 * Checks whether a given merchant account may mutate (accept/reject/pack/mark OOS/cancel)
 * the given order. Warehouse-fulfilled orders can ONLY be operated on by the assigned
 * warehouse operator account (`accountType === 'warehouse'`). Brand merchants are read-only.
 */
export const checkMerchantOrderAccess = (order, merchant, isLegacyWarehouseOrder = false) => {
  if (!merchant) {
    return { allowed: false, status: 404, error: 'Merchant not found' };
  }
  if (!order) {
    return { allowed: false, status: 404, error: 'Order not found' };
  }

  const isWarehouseOrder = isWarehouseFulfilledOrder(order, isLegacyWarehouseOrder);
  const orderWhId = order.warehouseId?._id?.toString() || order.warehouseId?.toString();
  const orderMId = order.merchantId?._id?.toString() || order.merchantId?.toString();

  if (isWarehouseOrder) {
    if (merchant.accountType !== 'warehouse' || !merchant.warehouseId) {
      return {
        allowed: false,
        status: 403,
        isWarehouseOrder,
        error: 'Forbidden: This order is fulfilled by a FlashFits Warehouse. Brand merchants have read-only access.',
      };
    }
    if (!orderWhId || orderWhId !== merchant.warehouseId.toString()) {
      return {
        allowed: false,
        status: 403,
        isWarehouseOrder,
        error: 'Forbidden: You do not own this order',
      };
    }
    return { allowed: true, isWarehouseOrder };
  }

  if (orderMId !== merchant._id?.toString()) {
    return {
      allowed: false,
      status: 403,
      isWarehouseOrder: false,
      error: 'Forbidden: You do not own this order',
    };
  }

  return { allowed: true, isWarehouseOrder: false };
};

/**
 * Builds the Mongo filter for actionable "placed" orders awaiting acceptance.
 * Brand merchants only see shop-fulfilled orders (`fulfillmentSource !== 'warehouse'`).
 */
export const buildPlacedOrdersFilter = (merchant, merchantId) => {
  if (merchant?.accountType === 'warehouse' && merchant.warehouseId) {
    return {
      warehouseId: merchant.warehouseId,
      fulfillmentSource: 'warehouse',
      orderStatus: 'placed',
    };
  }
  return {
    $or: [{ merchantId }, { involvedMerchantIds: merchantId }],
    fulfillmentSource: { $ne: 'warehouse' },
    orderStatus: 'placed',
  };
};

/**
 * Enriches an order object for merchant/warehouse list views (`getAllOrder`):
 * - sets `canOperate` (false + strips pickup `otp` when a brand views a warehouse-fulfilled order)
 * - calculates `actualPurchasedAmount` scoped to this brand's items in multi-brand orders
 */
export const enrichOrderForMerchantView = (rawOrder, merchantId, isWarehouseAccount = false) => {
  const order = { ...rawOrder };

  if ((order.customerDeliveryStatus === 'cancelled' || order.cancelledBy) && order.orderStatus !== 'cancelled') {
    order.orderStatus = 'cancelled';
  }

  const isWhFulfilled = isWarehouseFulfilledOrder(order);
  const canOperate = isWarehouseAccount ? true : !isWhFulfilled;
  order.canOperate = canOperate;
  if (!canOperate) {
    delete order.otp;
  }

  const mIdStr = merchantId?.toString();
  const isMultiBrand = !isWarehouseAccount && Array.isArray(order.involvedMerchantIds) && order.involvedMerchantIds.length > 1;
  const relevantItems = isMultiBrand
    ? (order.items || []).filter((i) => !i.merchantId || i.merchantId.toString() === mIdStr)
    : (order.items || []);

  const isDecisionMade = ['completed', 'delivered', 'return_in_progress', 'selection_made', 'cancelled'].includes(order.orderStatus);
  const acceptedItems = relevantItems.filter(
    (item) => item.tryStatus === 'accepted' || item.tryStatus === 'keep' || item.tryStatus === 'not-triable'
  );
  const acceptedTotal = acceptedItems.reduce((sum, item) => sum + (Number(item.price || 0) * (Number(item.quantity) || 1)), 0);
  const itemsTotal = relevantItems
    .filter((item) => item.status !== 'out_of_stock')
    .reduce((sum, item) => sum + (Number(item.price || 0) * (Number(item.quantity) || 1)), 0);

  if (isDecisionMade) {
    order.actualPurchasedAmount = (!isMultiBrand && order.finalBilling?.baseAmount !== undefined && order.finalBilling?.baseAmount !== null)
      ? order.finalBilling.baseAmount
      : acceptedTotal;
  } else {
    order.actualPurchasedAmount = isMultiBrand ? itemsTotal : (order.totalAmount || acceptedTotal);
  }

  return order;
};
