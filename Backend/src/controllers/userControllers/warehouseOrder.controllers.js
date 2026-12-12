import Order from '../../models/order.model.js';
import CourierOrder from '../../models/courierOrder.model.js';
import ProductFlat from '../../models/productFlat.model.js';
import Warehouse from '../../models/warehouse.model.js';
import Cart from '../../models/cart.model.js';
import CourierCart from '../../models/courierCart.model.js';
import Address from '../../models/address.model.js';
import AppConfig from '../../models/appConfig.model.js';
import { calculateDeliveryCharge } from '../../helperFns/deliveryChargeFns.js';
import { isWithinTBRadius } from '../../helperFns/geoHelpers.js';
import razorpay from '../../config/RazorPay.js';
import crypto from 'crypto';
import mongoose from 'mongoose';
import Merchant from '../../models/merchant.model.js';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { ApiError } from '../../utils/ApiError.js';
import { getIO } from '../../config/socket.js';
import { notifyWarehouse } from '../../sockets/warehouseOrder.socket.js';
import { isBackendInTestMode } from '../../helperFns/testModeHelper.js';
import { LIVE_WAREHOUSE_QUERY } from '../../helperFns/nearbyStoreHelper.js';
import { sendOrderAlertToWhatsApp } from '../../services/whatsapp.service.js';
import { sendOrderAlertToTelegram } from '../../services/telegramBot.service.js';
import {
  findBestOffers,
  recordOfferUsage,
  clearConsumedCartOffersAfterOrder,
} from '../../services/offerEngine.js';
import { sanitizeOrderForCustomer } from '../../helperFns/riderOrderFlowHelper.js';


/**
 * Helper: resolve the effective commission rate for a warehouse order.
 * Priority chain: product.commissionRate → warehouse.commissionRate → appConfig.defaultWarehouseCommissionRate
 */
const resolveCommissionRate = async (product, warehouse, config) => {
  if (product?.commissionRate !== null && product?.commissionRate !== undefined) {
    return product.commissionRate;
  }
  if (warehouse?.commissionRate !== null && warehouse?.commissionRate !== undefined) {
    return warehouse.commissionRate;
  }
  if (product?.subCategoryId) {
    const Category = (await import('../../models/category.model.js')).default;
    const cat = await Category.findById(product.subCategoryId).select('commissionPercentage');
    if (cat && typeof cat.commissionPercentage === 'number' && cat.commissionPercentage > 0) return cat.commissionPercentage;
  }
  if (product?.categoryId) {
    const Category = (await import('../../models/category.model.js')).default;
    const cat = await Category.findById(product.categoryId).select('commissionPercentage');
    if (cat && typeof cat.commissionPercentage === 'number' && cat.commissionPercentage > 0) return cat.commissionPercentage;
  }
  return config?.defaultWarehouseCommissionRate ?? 4;
};

/**
 * POST /user/warehouse/orders/create
 * Place a warehouse T&B order.
 * 
 * Checkout flow:
 * 1. Filter cart for warehouse items (source === 'warehouse')
 * 2. Validate stock
 * 3. Calculate delivery from warehouse coords → user address
 * 4. Calculate commission + merchant payout
 * 5. Create Razorpay order (upfront delivery fee)
 * 6. Create WarehouseOrder in DB
 * 7. Reserve stock
 */
export const createWarehouseTBOrder = asyncHandler(async (req, res) => {
  const userId = req.user.userId;
  const { addressId, deliveryTip = 0, warehouseId, paymentMethod = 'online' } = req.body;

  if (!addressId || !warehouseId) {
    throw new ApiError(400, 'addressId and warehouseId are required');
  }

  // ── 1. Cart ──
  const cart = await Cart.findOne({ userId }).lean();
  if (!cart || !cart.items.length) {
    throw new ApiError(400, 'Your cart is empty');
  }

  const warehouseItems = cart.items.filter(
    (i) => i.source === 'warehouse' && i.warehouseId?.toString() === warehouseId
  );

  if (!warehouseItems.length) {
    throw new ApiError(400, 'No warehouse items found for this warehouse in your cart');
  }

  // ── 2. Validate warehouse ──
  const warehouse = await Warehouse.findOne({ _id: warehouseId, ...LIVE_WAREHOUSE_QUERY });
  if (!warehouse) throw new ApiError(404, 'Warehouse not found or currently offline');
  if (!warehouse.supportsTryAndBuy) {
    throw new ApiError(400, 'This warehouse does not support Try & Buy');
  }

  // ── 3. Validate address ──
  const deliveryAddress = await Address.findOne({ _id: addressId, user: userId });
  if (!deliveryAddress) throw new ApiError(404, 'Delivery address not found');

  const userCoords = deliveryAddress.location.coordinates;
  const warehouseCoords = warehouse.address.location.coordinates;

  // ── 4. Config + delivery charge ──
  const config = await AppConfig.getConfig();
  const inTestMode = await isBackendInTestMode();

  // ── Validate Global Order Placement (Maintenance Mode) ──
  if (!inTestMode && config.isOrderPlacementEnabled === false) {
    return res.status(403).json({
      success: false,
      isMaintenance: true,
      message: config.maintenanceMessage || "Live ordering is currently paused for maintenance. Please check back soon!"
    });
  }
  const { roadDistanceKm, deliveryCharge, returnCharge, estimatedTime } =
    await calculateDeliveryCharge({
      userCoords,
      merchantCoords: warehouseCoords, // reuse the same helper — warehouse is the pickup point
      deliveryPerKmRate: config.deliveryPerKmRate,
      returnPerKmRate: config.returnPerKmRate,
      waitingCharge: config.waitingCharge,
    });

  if (!inTestMode && roadDistanceKm > config.tryAndBuyRadius) {
    return res.status(400).json({
      success: false,
      serviceable: false,
      message: `Try & Buy from warehouse is not available. The warehouse is ${roadDistanceKm.toFixed(1)} km away (limit: ${config.tryAndBuyRadius} km).`,
    });
  }

  // ── 5. Validate stock + build unified order items (preserving per-item brand merchantId) ──
  let totalAmount = 0;
  const orderItems = [];
  const involvedMerchantSet = new Set();
  const brandTotals = {};
  const enrichedOfferItems = [];

  for (const cartItem of warehouseItems) {
    let whProduct = await ProductFlat.findOne({
      _id: cartItem.variantId,
      size: cartItem.size,
      $or: [
        { source: 'warehouse' },
        { warehouseId: { $exists: true, $ne: null } }
      ],
      isActive: { $ne: false },
      isDeleted: { $ne: true },
    });

    if (!whProduct) {
      const targetStyleGroupId = cartItem.warehouseProductId || cartItem.productId;
      const fallbackQuery = {
        size: cartItem.size,
        $or: [
          { source: 'warehouse' },
          { warehouseId: { $exists: true, $ne: null } }
        ],
        isActive: { $ne: false },
        isDeleted: { $ne: true },
      };
      if (targetStyleGroupId) {
        fallbackQuery.styleGroupId = targetStyleGroupId;
      } else {
        const baseWh = await ProductFlat.findById(cartItem.variantId).select('styleGroupId').lean();
        if (baseWh?.styleGroupId) {
          fallbackQuery.styleGroupId = baseWh.styleGroupId;
        }
      }
      whProduct = await ProductFlat.findOne(fallbackQuery);
    }

    if (!whProduct) {
      whProduct = await ProductFlat.findOne({
        _id: cartItem.variantId,
        $or: [
          { source: 'warehouse' },
          { warehouseId: { $exists: true, $ne: null } }
        ],
        isActive: { $ne: false },
        isDeleted: { $ne: true },
      });
    }

    if (!whProduct) continue;

    cartItem.variantId = whProduct._id;

    const available = whProduct.stock - (whProduct.reservedStock || 0);
    if (available < cartItem.quantity) {
      throw new ApiError(
        400,
        available > 0
          ? `Only ${available} unit(s) available for "${whProduct.name}" (Size: ${cartItem.size}). Another customer may have reserved the rest.`
          : `Sorry, "${whProduct.name}" (Size: ${cartItem.size}) just went out of stock because another customer placed an order. Please remove it from your bag to proceed.`
      );
    }

    const itemMerchantId = whProduct.merchantId || whProduct.sourceMerchantId || null;
    if (itemMerchantId) {
      const mStr = itemMerchantId.toString();
      involvedMerchantSet.add(mStr);
      brandTotals[mStr] = (brandTotals[mStr] || 0) + (whProduct.price * cartItem.quantity);
    }

    enrichedOfferItems.push({
      productId: whProduct,
      variantId: cartItem.variantId,
      price: whProduct.price,
      quantity: cartItem.quantity,
      merchantId: itemMerchantId,
    });

    for (let i = 0; i < cartItem.quantity; i++) {
      totalAmount += whProduct.price;
      orderItems.push({
        productId: whProduct._id,
        warehouseProductId: whProduct.styleGroupId || whProduct._id,
        variantId: cartItem.variantId,
        merchantId: itemMerchantId,
        name: whProduct.name,
        quantity: 1,
        price: whProduct.price,
        size: cartItem.size,
        image: cartItem.image?.url || (typeof cartItem.image === 'string' ? cartItem.image : '') || whProduct.images?.[0]?.url || '',
        tryStatus: whProduct.isTriable ? 'pending' : 'not-triable',
      });
    }
  }

  if (!orderItems.length) throw new ApiError(400, 'No valid items to order');

  // ── 6. Commission & Brand Merchant Attribution ──
  const firstProduct = await ProductFlat.findById(warehouseItems[0].variantId);
  const commissionRate = await resolveCommissionRate(firstProduct, warehouse, config);
  const commissionAmount = Math.round((totalAmount * commissionRate) / 100);
  const merchantPayout = totalAmount - commissionAmount;

  const involvedMerchantIds = Array.from(involvedMerchantSet).map(id => new mongoose.Types.ObjectId(id));
  const primaryMerchantId = firstProduct?.merchantId || firstProduct?.sourceMerchantId || involvedMerchantIds[0] || warehouse._id;
  const primaryMerchant = await Merchant.findById(primaryMerchantId).lean();

  // ── 6b. Evaluate Offers & Coupons ──
  let appliedOffers = [];
  let totalDiscount = 0;
  let freeDelivery = false;
  let freeReturn = false;

  try {
    const merchantTotals = { flashmart: totalAmount, ...brandTotals };
    const offerResult = await findBestOffers(
      userId,
      {
        items: enrichedOfferItems,
        subtotal: totalAmount,
        merchantTotals,
        totalDeliveryCharge: deliveryCharge,
        totalReturnCharge: returnCharge,
      },
      cart.couponCode || null,
      cart.selectedOffers || [],
      'try_and_buy'
    );
    totalDiscount = offerResult.totalDiscount || 0;
    freeDelivery = Boolean(offerResult.freeDelivery);
    freeReturn = Boolean(offerResult.freeReturn || offerResult.freeDelivery);
    appliedOffers = (offerResult.appliedOffers || []).map(o => ({
      offerId: o._id,
      title: o.title,
      description: o.description,
      couponCode: o.couponCode || null,
      type: o.type,
      requiresCoupon: Boolean(o.requiresCoupon),
      autoApply: Boolean(o.autoApply),
      scope: o.scope || 'admin',
      discountType: o.discountType,
      discountValue: o.discountValue,
      discountApplied: o.discountAmount || 0,
      freeDelivery: Boolean(o.freeDelivery),
      freeReturn: Boolean(o.freeReturn || o.freeDelivery),
      freeWaiting: Boolean(o.freeWaiting || o.freeDelivery),
      conditions: {
        minCartValue: o.conditions?.minCartValue || 0,
        minOrderValue: o.conditions?.minOrderValue || 0,
      },
      merchantId: o.merchantId || null,
      merchantName: o.scope === 'merchant' ? (primaryMerchant?.shopName || null) : null,
    }));
  } catch (offerErr) {
    console.error('[Warehouse TB] Offer engine error (non-blocking):', offerErr.message);
  }

  const effectiveDeliveryCharge = freeDelivery ? 0 : deliveryCharge;
  const effectiveReturnCharge = freeReturn ? 0 : returnCharge;

  // ── 7. Payment ──
  const serviceGST = 0;
  const tipAmount = Math.max(0, Number(deliveryTip) || 0);
  // In Try & Buy, upfront delivery fee is ₹0 (all settled post-trial)
  const finalPayable = Math.max(0, Math.round(totalAmount - totalDiscount + effectiveDeliveryCharge + effectiveReturnCharge + tipAmount + serviceGST));

  const razorpayOrderId = `free_${Date.now()}`;
  const paymentStatus = 'delivery_fee_paid';
  const orderStatus = 'placed';

  // ── 8. Create Unified Order (fulfillmentSource = 'warehouse') ──
  const pendingOrder = new Order({
    userId,
    merchantId: primaryMerchantId,
    involvedMerchantIds,
    merchantDetails: {
      name: primaryMerchant?.shopName || warehouse.name || 'FlashFits Hub',
      phone: primaryMerchant?.phoneNumber || null,
    },
    fulfillmentSource: 'warehouse',
    warehouseId: warehouse._id,
    warehouseDetails: { name: warehouse.name, code: warehouse.code },
    items: orderItems,
    totalAmount,
    commissionRate,
    commissionAmount,
    merchantPayout,
    couponCode: cart.couponCode || null,
    appliedOffers,
    finalBilling: {
      baseAmount: totalAmount,
      deliveryTip: tipAmount,
      serviceGST,
      discount: totalDiscount,
      deliveryCharge: effectiveDeliveryCharge,
      totalPayable: finalPayable,
    },
    deliveryCharge: effectiveDeliveryCharge,
    originalDeliveryCharge: deliveryCharge,
    returnCharge: effectiveReturnCharge,
    originalReturnCharge: returnCharge,
    deliveryDistance: roadDistanceKm,
    estimatedTime,
    deliveryLocation: {
      name: deliveryAddress.name,
      phone: deliveryAddress.phone,
      addressLine1: deliveryAddress.addressLine1,
      addressLine2: deliveryAddress.addressLine2,
      landmark: deliveryAddress.landmark,
      area: deliveryAddress.area,
      city: deliveryAddress.city,
      state: deliveryAddress.state,
      pincode: deliveryAddress.pincode,
      country: deliveryAddress.country,
      addressType: deliveryAddress.addressType,
      deliveryInstructions: deliveryAddress.deliveryInstructions,
      coordinates: userCoords,
    },
    // Pickup = warehouse address (operational hub), NOT brand merchant address!
    pickupLocation: { coordinates: warehouseCoords },
    razorpayOrderId,
    paymentStatus,
    orderStatus,
    paymentMethod,
  });

  await pendingOrder.save();

  // Record offer usage idempotently
  for (const offer of appliedOffers) {
    if (offer.offerId) {
      try {
        await recordOfferUsage(userId, offer.offerId, pendingOrder._id, 'Order', offer.discountApplied || 0);
      } catch (err) {
        console.error('[Warehouse TB] Offer usage error (non-blocking):', err.message);
      }
    }
  }

  // ── 9. Reserve stock ──
  for (const cartItem of warehouseItems) {
    await ProductFlat.updateOne(
      {
        _id: cartItem.variantId,
      },
      {
        $inc: { reservedStock: cartItem.quantity },
      }
    );
  }

  // ── 10. Clear ordered warehouse items from cart ──
  await Cart.updateOne(
    { userId },
    {
      $pull: {
        items: {
          $or: [
            { source: 'warehouse', warehouseId: warehouse._id },
            { _id: { $in: warehouseItems.map(i => i._id).filter(Boolean) } }
          ]
        }
      }
    }
  );
  try {
    await clearConsumedCartOffersAfterOrder({ CartModel: Cart, userId });
  } catch (cartCleanupErr) {
    console.error('[Warehouse TB] Cart offer cleanup error (non-blocking):', cartCleanupErr.message);
  }

  // ── Notify Warehouse via socket ──
  try {
    const io = getIO();
    notifyWarehouse(io, warehouse._id, pendingOrder.toObject ? pendingOrder.toObject() : pendingOrder);
  } catch (err) {
    console.error("Failed to notify warehouse via socket:", err);
  }

  // 📱 WhatsApp Admin Alert
  sendOrderAlertToWhatsApp({ orderDoc: pendingOrder, orderType: 'warehouse' }).catch((err) =>
    console.error('[WhatsApp Alert] Warehouse TB error:', err.message)
  );
  sendOrderAlertToTelegram({ orderDoc: pendingOrder, orderType: 'warehouse' }).catch((err) =>
    console.error('[Telegram Alert] Warehouse TB error:', err.message)
  );


  return res.status(201).json({
    success: true,
    orderId: pendingOrder._id,
    razorpayOrderId,
    amount: 0,
    key_id: process.env.RAZORPAY_KEY_ID,
    totalAmount,
    totalDeliveryFee: 0,
    upfrontPayable: 0,
    finalPayable,
    deliveryCharge,
    returnCharge,
    deliveryTip: Number(deliveryTip || 0),
    commissionRate,
    contact: deliveryAddress.phone,
    name: deliveryAddress.name,
    email: req.user.email || "customer@example.com",
    isFreeOrder: true,
  });
});

/**
 * POST /user/warehouse/orders/courier/create
 * Place a warehouse Courier order (no rider — ships via courier partner).
 */
export const createWarehouseCourierOrder = asyncHandler(async (req, res) => {
  const userId = req.user.userId;
  const { addressId, warehouseId, paymentMethod = 'online' } = req.body;

  if (!addressId || !warehouseId) {
    throw new ApiError(400, 'addressId and warehouseId are required');
  }

  const cart = await CourierCart.findOne({ userId }).lean();
  if (!cart || !cart.items.length) throw new ApiError(400, 'Your courier cart is empty');

  const warehouseItems = cart.items.filter(
    (i) => i.source === 'warehouse' && i.warehouseId?.toString() === warehouseId
  );

  if (!warehouseItems.length) {
    throw new ApiError(400, 'No warehouse items in your courier cart for this warehouse');
  }

  const warehouse = await Warehouse.findOne({ _id: warehouseId, ...LIVE_WAREHOUSE_QUERY });
  if (!warehouse) throw new ApiError(404, 'Warehouse not found or currently offline');
  if (!warehouse.supportsCourier) throw new ApiError(400, 'This warehouse does not support courier delivery');

  const deliveryAddress = await Address.findOne({ _id: addressId, user: userId });
  if (!deliveryAddress) throw new ApiError(404, 'Delivery address not found');

  const config = await AppConfig.getConfig();

  // Standard courier delivery charge (flat for now)
  const deliveryCharge = 40;

  // Build items + total (preserving per-item brand merchantId)
  let totalAmount = 0;
  const orderItems = [];
  const involvedMerchantSet = new Set();
  const brandTotals = {};
  const enrichedOfferItems = [];

  for (const cartItem of warehouseItems) {
    let whProduct = await ProductFlat.findOne({
      _id: cartItem.variantId,
      size: cartItem.size,
      $or: [
        { source: 'warehouse' },
        { warehouseId: { $exists: true, $ne: null } }
      ],
      isActive: { $ne: false },
      isDeleted: { $ne: true },
    });

    if (!whProduct) {
      const targetStyleGroupId = cartItem.warehouseProductId || cartItem.productId;
      const fallbackQuery = {
        size: cartItem.size,
        $or: [
          { source: 'warehouse' },
          { warehouseId: { $exists: true, $ne: null } }
        ],
        isActive: { $ne: false },
        isDeleted: { $ne: true },
      };
      if (targetStyleGroupId) {
        fallbackQuery.styleGroupId = targetStyleGroupId;
      } else {
        const baseWh = await ProductFlat.findById(cartItem.variantId).select('styleGroupId').lean();
        if (baseWh?.styleGroupId) {
          fallbackQuery.styleGroupId = baseWh.styleGroupId;
        }
      }
      whProduct = await ProductFlat.findOne(fallbackQuery);
    }

    if (!whProduct) {
      whProduct = await ProductFlat.findOne({
        _id: cartItem.variantId,
        $or: [
          { source: 'warehouse' },
          { warehouseId: { $exists: true, $ne: null } }
        ],
        isActive: { $ne: false },
        isDeleted: { $ne: true },
      });
    }

    if (!whProduct) continue;

    cartItem.variantId = whProduct._id;

    const available = whProduct.stock - (whProduct.reservedStock || 0);
    if (available < cartItem.quantity) {
      throw new ApiError(400, `Insufficient stock for ${whProduct.name} (${cartItem.size}). Available: ${available}`);
    }

    const itemMerchantId = whProduct.merchantId || whProduct.sourceMerchantId || null;
    if (itemMerchantId) {
      const mStr = itemMerchantId.toString();
      involvedMerchantSet.add(mStr);
      brandTotals[mStr] = (brandTotals[mStr] || 0) + (whProduct.price * cartItem.quantity);
    }

    enrichedOfferItems.push({
      productId: whProduct,
      variantId: cartItem.variantId,
      price: whProduct.price,
      quantity: cartItem.quantity,
      merchantId: itemMerchantId,
    });

    totalAmount += whProduct.price * cartItem.quantity;
    orderItems.push({
      productId: whProduct._id,
      warehouseProductId: whProduct.styleGroupId || whProduct._id,
      variantId: cartItem.variantId,
      merchantId: itemMerchantId,
      name: whProduct.name,
      quantity: cartItem.quantity,
      price: whProduct.price,
      size: cartItem.size,
      image: cartItem.image?.url || (typeof cartItem.image === 'string' ? cartItem.image : '') || whProduct.images?.[0]?.url || '',
    });
  }

  if (!orderItems.length) throw new ApiError(400, 'No valid items');

  const firstProduct = await ProductFlat.findById(warehouseItems[0].variantId);
  const commissionRate = await resolveCommissionRate(firstProduct, warehouse, config);
  const commissionAmount = Math.round((totalAmount * commissionRate) / 100);
  const merchantPayout = totalAmount - commissionAmount;

  const involvedMerchantIds = Array.from(involvedMerchantSet).map(id => new mongoose.Types.ObjectId(id));
  const sourceMerchantId = firstProduct?.merchantId || firstProduct?.sourceMerchantId || involvedMerchantIds[0] || warehouse._id;
  const sourceMerchant = await Merchant.findById(sourceMerchantId).lean();

  let appliedOffers = [];
  let totalDiscount = 0;
  let freeDelivery = false;
  try {
    const merchantTotals = { flashmart: totalAmount, ...brandTotals };
    const offerResult = await findBestOffers(
      userId,
      {
        items: enrichedOfferItems,
        subtotal: totalAmount,
        merchantTotals,
        totalDeliveryCharge: deliveryCharge,
        totalReturnCharge: 0,
      },
      cart.couponCode || null,
      cart.selectedOffers || [],
      'courier'
    );
    totalDiscount = offerResult.totalDiscount || 0;
    freeDelivery = Boolean(offerResult.freeDelivery);
    appliedOffers = (offerResult.appliedOffers || []).map(o => ({
      offerId: o._id,
      title: o.title,
      couponCode: o.couponCode || null,
      scope: o.scope || 'admin',
      discountType: o.discountType,
      discountValue: o.discountValue,
      discountApplied: o.discountAmount || 0,
      freeDelivery: Boolean(o.freeDelivery),
    }));
  } catch (offerErr) {
    console.error('[Warehouse Courier] Offer engine error (non-blocking):', offerErr.message);
  }

  const effectiveDeliveryCharge = freeDelivery ? 0 : deliveryCharge;
  const totalPayable = Math.max(0, Math.round(totalAmount - totalDiscount + effectiveDeliveryCharge));

  // Create Razorpay order
  let razorpayOrderId = `free_courier_${Date.now()}`;
  let paymentStatus = 'paid';

  if (paymentMethod === 'online' && totalPayable > 0) {
    const razorpayOrder = await razorpay.orders.create({
      amount: totalPayable * 100,
      currency: 'INR',
      receipt: `wh_courier_${Date.now()}`,
      payment_capture: 1,
    });
    razorpayOrderId = razorpayOrder.id;
    paymentStatus = 'pending';
  }

  const order = new CourierOrder({
    userId,
    merchantId: sourceMerchantId,
    involvedMerchantIds,
    merchantDetails: {
      name: sourceMerchant?.shopName || warehouse.name || 'FlashFits Hub',
      phone: sourceMerchant?.phoneNumber || null,
    },
    fulfillmentSource: 'warehouse',
    warehouseId: warehouse._id,
    warehouseDetails: { name: warehouse.name, code: warehouse.code },
    items: orderItems,
    totalAmount,
    discount: totalDiscount,
    deliveryCharge: effectiveDeliveryCharge,
    totalPayable,
    couponCode: cart.couponCode || null,
    appliedOffers,
    commissionRate,
    commissionAmount,
    merchantPayout,
    deliveryLocation: {
      name: deliveryAddress.name,
      phone: deliveryAddress.phone,
      addressLine1: deliveryAddress.addressLine1,
      addressLine2: deliveryAddress.addressLine2,
      landmark: deliveryAddress.landmark,
      area: deliveryAddress.area,
      city: deliveryAddress.city,
      state: deliveryAddress.state,
      pincode: deliveryAddress.pincode,
      country: deliveryAddress.country,
      coordinates: deliveryAddress.location.coordinates,
    },
    orderStatus: paymentStatus === 'paid' ? 'placed' : 'pending',
    paymentStatus,
    paymentMethod,
    razorpayOrderId,
  });

  await order.save();

  // Reserve stock
  for (const cartItem of warehouseItems) {
    await ProductFlat.updateOne(
      { _id: cartItem.variantId },
      { $inc: { reservedStock: cartItem.quantity } }
    );
  }

  // Record offer usage & clear courier cart once payment is already finalized (COD or ₹0 order)
  if (paymentStatus === 'paid') {
    for (const offer of appliedOffers) {
      if (offer.offerId) {
        try {
          await recordOfferUsage(userId, offer.offerId, order._id, 'CourierOrder', offer.discountApplied || 0);
        } catch (err) {
          console.error('[Warehouse Courier] Offer usage error (non-blocking):', err.message);
        }
      }
    }

    await CourierCart.updateOne(
      { userId },
      {
        $pull: {
          items: {
            $or: [
              { source: 'warehouse', warehouseId: warehouse._id },
              { _id: { $in: warehouseItems.map(i => i._id).filter(Boolean) } }
            ]
          }
        }
      }
    );
    try {
      await clearConsumedCartOffersAfterOrder({ CartModel: CourierCart, userId });
    } catch (cartCleanupErr) {
      console.error('[Warehouse Courier] Cart offer cleanup error (non-blocking):', cartCleanupErr.message);
    }
  }

  if (order.orderStatus === 'placed') {
    try {
      const io = getIO();
      notifyWarehouse(io, warehouse._id, order.toObject ? order.toObject() : order);
    } catch (err) {
      console.error("Failed to notify warehouse via socket:", err);
    }

    // 📱 WhatsApp Admin Alert
    sendOrderAlertToWhatsApp({ orderDoc: order, orderType: 'warehouse_courier' }).catch((err) =>
      console.error('[WhatsApp Alert] Warehouse courier error:', err.message)
    );
    sendOrderAlertToTelegram({ orderDoc: order, orderType: 'warehouse_courier' }).catch((err) =>
      console.error('[Telegram Alert] Warehouse courier error:', err.message)
    );
  }


  return res.status(201).json({
    success: true,
    orderId: order._id,
    razorpayOrderId,
    totalAmount,
    deliveryCharge: effectiveDeliveryCharge,
    totalPayable,
    commissionRate,
  });
});

/**
 * POST /user/warehouse/orders/verify-payment
 * Verify Razorpay payment and mark warehouse order as placed.
 */
export const verifyWarehousePayment = asyncHandler(async (req, res) => {
  const { razorpayOrderId, razorpayPaymentId, razorpaySignature, orderId } = req.body;

  let order = await Order.findById(orderId);
  let orderModelName = 'Order';
  let isCourier = false;
  if (!order) {
    order = await CourierOrder.findById(orderId);
    if (order) {
      orderModelName = 'CourierOrder';
      isCourier = true;
    }
  }
  if (!order) throw new ApiError(404, 'Order not found');

  // Verify signature
  const generatedSignature = crypto
    .createHmac('sha256', process.env.RAZORPAY_KEY_SECRET)
    .update(`${razorpayOrderId}|${razorpayPaymentId}`)
    .digest('hex');

  if (generatedSignature !== razorpaySignature) {
    order.paymentStatus = 'failed';
    await order.save();
    throw new ApiError(400, 'Payment verification failed');
  }

  order.razorpayPaymentId = razorpayPaymentId;
  order.paymentStatus = isCourier ? 'paid' : 'delivery_fee_paid';
  order.orderStatus = 'placed';
  await order.save();

  // Record offer usage & clean up cart now that payment succeeded
  for (const offer of (order.appliedOffers || [])) {
    if (offer.offerId) {
      try {
        await recordOfferUsage(order.userId, offer.offerId, order._id, orderModelName, offer.discountApplied || 0);
      } catch (err) {
        console.error('[Warehouse Verify] Offer usage error (non-blocking):', err.message);
      }
    }
  }

  if (isCourier) {
    try {
      await CourierCart.updateOne(
        { userId: order.userId },
        { $pull: { items: { source: 'warehouse', warehouseId: order.warehouseId } } }
      );
      await clearConsumedCartOffersAfterOrder({ CartModel: CourierCart, userId: order.userId });
    } catch (cartErr) {
      console.error('[Warehouse Verify] CourierCart cleanup error (non-blocking):', cartErr.message);
    }
  }

  // Auto-record Inflow in Unified Transaction Ledger
  try {
    const { recordTransaction } = await import('../../helperFns/transactionHelper.js');
    const paymentAmount = isCourier
      ? (order.totalPayable ?? order.finalBilling?.totalPayable ?? order.totalAmount ?? 0)
      : (order.deliveryCharge || 0);

    if (paymentAmount > 0) {
      await recordTransaction({
        amount: paymentAmount,
        type: 'credit',
        category: 'customer_payment',
        source: 'system_razorpay',
        status: 'completed',
        paymentMethod: 'razorpay',
        referenceNumber: razorpayPaymentId || null,
        recipientType: 'user',
        recipientId: order.userId,
        recipientDetails: {
          name: order.deliveryLocation?.name || '',
          phone: order.deliveryLocation?.phone || '',
        },
        orderId: order._id,
        orderModel: orderModelName,
        notes: `Customer payment collected for Warehouse Order #${order._id.toString().slice(-6).toUpperCase()} (${isCourier ? 'courier' : 'try_and_buy'})`,
      });
    }
  } catch (txnLedgerErr) {
    console.warn('Could not log warehouse order payment to transaction ledger:', txnLedgerErr.message);
  }

  try {
    const io = getIO();
    notifyWarehouse(io, order.warehouseId, order.toObject ? order.toObject() : order);
  } catch (err) {
    console.error("Failed to notify warehouse via socket:", err);
  }

  // 📱 WhatsApp Admin Alert
  sendOrderAlertToWhatsApp({
    orderDoc: order,
    orderType: isCourier ? 'warehouse_courier' : 'warehouse',
  }).catch((err) =>
    console.error('[WhatsApp Alert] Warehouse payment verify error:', err.message)
  );
  sendOrderAlertToTelegram({
    orderDoc: order,
    orderType: isCourier ? 'warehouse_courier' : 'warehouse',
  }).catch((err) =>
    console.error('[Telegram Alert] Warehouse payment verify error:', err.message)
  );


  return res.status(200).json({ success: true, orderId: order._id, orderStatus: order.orderStatus });
});

/**
 * GET /user/warehouse/orders/my-orders
 * Get the authenticated user's warehouse orders.
 */
export const getMyWarehouseOrders = asyncHandler(async (req, res) => {
  const userId = req.user.userId;
  const { fulfillmentType, page = 1, limit = 10 } = req.query;

  const filter = { userId, fulfillmentSource: 'warehouse' };
  const skip = (Number(page) - 1) * Number(limit);

  const [tbOrders, courierOrders] = await Promise.all([
    fulfillmentType === 'courier'
      ? []
      : Order.find(filter)
          .populate('warehouseId', 'name code')
          .populate('merchantId', 'shopName logo')
          .sort({ createdAt: -1 })
          .lean(),
    fulfillmentType === 'try_and_buy'
      ? []
      : CourierOrder.find(filter)
          .populate('warehouseId', 'name code')
          .populate('merchantId', 'shopName logo')
          .sort({ createdAt: -1 })
          .lean(),
  ]);

  const combined = [
    ...tbOrders.map(o => ({ ...o, fulfillmentType: 'try_and_buy', isWarehouseOrder: true })),
    ...courierOrders.map(o => ({ ...o, fulfillmentType: 'courier', isWarehouseOrder: true })),
  ]
    .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt))
    .slice(skip, skip + Number(limit));

  return res.status(200).json({ orders: combined, page: Number(page), limit: Number(limit) });
});

/**
 * GET /user/warehouse/orders/:orderId
 * Get detail of a single warehouse order for the authenticated user.
 */
export const getWarehouseOrderDetail = asyncHandler(async (req, res) => {
  const filter = { _id: req.params.orderId, userId: req.user.userId };
  let order = await Order.findOne(filter)
    .populate('warehouseId', 'name code address')
    .populate('merchantId', 'shopName logo')
    .populate('deliveryRiderId', 'name phone')
    .lean();

  if (!order) {
    order = await CourierOrder.findOne(filter)
      .populate('warehouseId', 'name code address')
      .populate('merchantId', 'shopName logo')
      .lean();
  }

  if (!order) throw new ApiError(404, 'Order not found');

  return res.status(200).json({ order: sanitizeOrderForCustomer(order) });
});
