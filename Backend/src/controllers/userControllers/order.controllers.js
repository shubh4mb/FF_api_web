import Order from "../../models/order.model.js";
import Cart from '../../models/cart.model.js';
import CourierOrder from "../../models/courierOrder.model.js";
import DeliveryRider from '../../models/deliveryRider.model.js';
import ProductFlat from "../../models/productFlat.model.js";
import { generateColorVariantId } from "../../utils/variantAdapter.js";
import Merchant from '../../models/merchant.model.js';
import { emitOrderUpdate } from "../../sockets/order.socket.js";
import { notifyMerchant } from "../../sockets/merchant.socket.js";
import { notifyWarehouse } from "../../sockets/warehouseOrder.socket.js";
import Address from "../../models/address.model.js";
import { getIO } from "../../config/socket.js";
import { calculateDeliveryCharge } from "../../helperFns/deliveryChargeFns.js";
import { isWithinTBRadius } from "../../helperFns/geoHelpers.js";
import razorpay from '../../config/RazorPay.js';
import crypto from 'crypto';
import { calculateFinalBilling } from "../../helperFns/calculateFinalBilling.js";
import { enqueueOrder } from "../../helperFns/orderFns.js";
import { notifyOrderEvent } from "../../helperFns/notificationHelper.js";
import { isBackendInTestMode } from "../../helperFns/testModeHelper.js";
import mongoose from 'mongoose';
import { findBestOffers, recordOfferUsage, validateOfferEligibility, getApplicableAmount, calculateDiscount } from '../../services/offerEngine.js';
import Offer from '../../models/offer.model.js';
import OfferUsage from '../../models/offerUsage.model.js';
import Zone from "../../models/zone.model.js";
import { inferZone } from "../../utils/zoneInfer.js";
import { logAuditEvent } from "../../utils/auditLogger.js";
import AppConfig from "../../models/appConfig.model.js";
import { generateReceiptPDF } from "../../utils/pdfGenerator.js";
import { sendMerchantPaymentReceiptEmail } from "../../services/mail.service.js";
import { createWarehouseTBOrder } from "./warehouseOrder.controllers.js";
import { cancelAndCleanupOrder } from "../../helperFns/orderCancellationHelper.js";
import { sendOrderAlertToWhatsApp } from "../../services/whatsapp.service.js";


export const createRazorpayOrder = async (req, res) => {
  try {
    const userId = req.user.userId;
    const { addressId, deliveryTip = 0, merchantId: requestedMerchantId, paymentMethod = 'online' } = req.body;

    if (!requestedMerchantId) {
      return res.status(400).json({ message: "merchantId is required for multi-cart checkout" });
    }

    if (requestedMerchantId === 'flashmart') {
      const cartDoc = await Cart.findOne({ userId });
      const whItem = cartDoc?.items?.find(i => i.source === 'warehouse');
      if (whItem && whItem.warehouseId) {
        req.body.warehouseId = whItem.warehouseId.toString();
        return createWarehouseTBOrder(req, res);
      }
    }

    // === VALIDATE CART ===
    let cart;
    const cartDoc = await Cart.findOne({ userId }).populate("items.merchantId");
    if (cartDoc) {
      cart = cartDoc.toObject();
      for (const item of cart.items) {
        if (!item.productId) continue;
        const styleGroupId = item.productId.toString();
        const siblings = await ProductFlat.find({ styleGroupId, size: item.size, isDeleted: { $ne: true } }).lean();
        if (siblings.length > 0) {
          const matched = siblings.find(
            (v) => generateColorVariantId(styleGroupId, v.color?.name) === item.variantId?.toString()
          ) || siblings[0];

          item.productId = matched;
          item.variantId = matched._id;
        } else {
          item.productId = null;
        }
      }
    }

    if (!cart || cart.items.length === 0) {
      return res.status(400).json({ message: "Your cart is empty" });
    }

    // === FILTER ITEMS FOR REQUESTED MERCHANT ===
    const merchantItems = cart.items.filter(item => {
      const itemMid = item.merchantId?._id?.toString() || item.merchantId?.toString();
      return itemMid === requestedMerchantId;
    });

    if (merchantItems.length === 0) {
      return res.status(400).json({ message: "No items found for this merchant in your cart" });
    }

    const totalMerchantItemsQuantity = merchantItems.reduce((acc, item) => acc + item.quantity, 0);
    if (totalMerchantItemsQuantity > 6) {
      return res.status(400).json({ message: "You can only checkout a maximum of 6 Try & Buy items per merchant." });
    }

    // === VALIDATE REAL-TIME STOCK FOR ALL ORDER ITEMS ===
    for (const item of merchantItems) {
      if (!item.productId) {
        return res.status(400).json({ 
          code: 'OUT_OF_STOCK',
          message: "One or more items in your cart are no longer available." 
        });
      }
      const availableStock = Math.max(0, (item.productId.stock || 0) - (item.productId.reservedStock || 0));
      if (availableStock < item.quantity) {
        const itemName = item.productId.name || "Item";
        return res.status(400).json({
          code: 'OUT_OF_STOCK',
          itemName,
          size: item.size,
          availableStock,
          message: availableStock > 0
            ? `Only ${availableStock} left in stock for "${itemName}" (Size: ${item.size}). Another customer may have reserved the rest.`
            : `Sorry, "${itemName}" (Size: ${item.size}) just went out of stock because another customer placed an order. Please remove it from your bag to proceed.`
        });
      }
    }

    // === VALIDATE ADDRESS ===
    const deliveryAddress = await Address.findOne({ _id: addressId, user: userId });
    if (!deliveryAddress) {
      return res.status(404).json({ message: "Delivery address not found" });
    }

    const userCoords = deliveryAddress.location.coordinates;

    // === FETCH MERCHANT ===
    const merchantId = requestedMerchantId;
    const merchant = await Merchant.findById(merchantId);
    if (!merchant) {
      return res.status(404).json({ message: "Merchant not found" });
    }

    // === FETCH APP CONFIG & TEST MODE ===
    const AppConfig = (await import("../../models/appConfig.model.js")).default;
    const config = await AppConfig.getConfig();
    const inTestMode = await isBackendInTestMode();

    // === VALIDATE MERCHANT STATUS ===
    if (!inTestMode && merchant.isOnline === false) {
      return res.status(400).json({ 
        success: false, 
        message: "This merchant is currently offline and not accepting orders. Please try again later." 
      });
    }

    const merchantCoords = merchant.address.location.coordinates;

    // === VALIDATE GLOBAL ORDER PLACEMENT (MAINTENANCE MODE) ===
    if (!inTestMode && config.isOrderPlacementEnabled === false) {
      return res.status(403).json({
        success: false,
        isMaintenance: true,
        message: config.maintenanceMessage || "Live ordering is currently paused for maintenance. Please check back soon!"
      });
    }

    // === DELIVERY CHARGE USING HELPER ===
    let { roadDistanceKm, deliveryCharge, returnCharge, estimatedTime } = await calculateDeliveryCharge({
      userCoords,
      merchantCoords,
      deliveryPerKmRate: config.deliveryPerKmRate,
      returnPerKmRate: config.returnPerKmRate,
      waitingCharge: config.waitingCharge
    });

    // === TRY & BUY RADIUS VALIDATION ===
    if (!inTestMode && roadDistanceKm > config.tryAndBuyRadius) {
      return res.status(400).json({
        success: false,
        serviceable: false,
        message: `Try & Buy is not available for this location. The merchant is beyond the ${config.tryAndBuyRadius} km road distance.`,
      });
    }
    // === ENFORCE ZONED PENDING ORDERS LIMIT ===
    const zoneId = await inferZone(merchantCoords[1], merchantCoords[0]);
    const zoneDoc = await Zone.findOne({ zoneName: { $regex: new RegExp("^" + zoneId + "$", "i") } });
    const maxPendingOrders = zoneDoc?.maxPendingOrders ?? 5;

    const PendingOrder = (await import("../../models/pendingOrders.model.js")).default;
    const currentPendingCount = await PendingOrder.countDocuments({
      zoneName: zoneId,
      status: { $in: ["queued", "assigned"] }
    });

    if (currentPendingCount >= maxPendingOrders) {
      return res.status(400).json({
        success: false,
        message: "High traffic in this zone. All our delivery partners are currently busy. Please try placing your order after some time."
      });
    }

    const baseDeliveryCharge = deliveryCharge;
    const baseReturnCharge = returnCharge;

    // === CALCULATE TOTAL ===
    let totalAmount = 0;
    const orderItems = [];

    for (const item of merchantItems) {
      const product = item.productId;
      if (!product) continue;

      let price = 0;
      let stock = 0;
      let name = '';
      let isTriable = false;
      let pId = null;

      price = product.price || 0;
      stock = product.stock || 0;
      name = product.name;
      isTriable = product.isTriable;
      pId = product.styleGroupId || product._id;

      if (stock < item.quantity) {
        return res.status(400).json({ message: `Insufficient stock for ${name} (Size: ${item.size}). Available: ${stock}, Requested: ${item.quantity}` });
      }

      for (let i = 0; i < item.quantity; i++) {
        totalAmount += price;

        orderItems.push({
          productId: pId,
          variantId: item.variantId,
          name,
          quantity: 1, // 🔥 ALWAYS 1
          price,
          size: item.size,
          image: item.image?.url || "",
          tryStatus: isTriable ? "pending" : "not-triable",
        });
      }
    }


    // === COMPUTE BEST OFFERS ===
    let appliedOffers = [];
    let offerDiscount = 0;
    try {
      const merchantTotals = {};
      merchantTotals[merchantId.toString()] = totalAmount;

      const bestOffers = await findBestOffers(
        userId,
        { items: orderItems, subtotal: totalAmount, merchantTotals },
        req.body.couponCode || cart.couponCode || null,
        [],
        'try_and_buy'
      );

      if (bestOffers.appliedOffers && bestOffers.appliedOffers.length > 0) {
        for (const offer of bestOffers.appliedOffers) {
          appliedOffers.push({
            offerId: offer._id,
            title: offer.title,
            description: offer.description || '',
            couponCode: offer.couponCode || null,
            scope: offer.scope,
            discountType: offer.discountType,
            discountValue: offer.discountValue,
            discountApplied: offer.discountAmount,
            freeDelivery: offer.freeDelivery || false,
            freeReturn: offer.freeReturn || offer.freeDelivery || false,
            freeWaiting: offer.freeWaiting || offer.freeDelivery || false,
            conditions: offer.conditions || {},
            merchantName: merchant.shopName || null,
          });
          offerDiscount += offer.discountAmount;
        }
      }

      if (bestOffers.freeDelivery) {
        deliveryCharge = 0;
      }
      if (bestOffers.freeReturn || bestOffers.freeDelivery) {
        returnCharge = 0;
      }
    } catch (offerErr) {
      console.error('Offer engine error (non-blocking):', offerErr.message);
    }

    // === SERVICE GST (18% on delivery + tip) ===
    const serviceGST = 0;

    // === FINAL PAYABLE ===
    // In Try & Buy, upfront delivery fee is ₹0 (all fees & kept items are settled post-trial at doorstep)
    const upfrontPayable = 0;
    const finalPayable = Math.round(totalAmount - offerDiscount + deliveryCharge + returnCharge + deliveryTip + serviceGST);

    const razorpayOrderId = `free_${Date.now()}`;
    const paymentStatus = "delivery_fee_paid";
    const orderStatus = "placed";

    const activeCouponCode = req.body.couponCode || cart.couponCode || appliedOffers.find(o => o.couponCode)?.couponCode || null;

    // === SAVE ORDER IN DB ===
    const pendingOrder = new Order({
      userId,
      merchantId,
      merchantDetails: {
        name: merchant.shopName,
        phone: merchant.phoneNumber,
      },
      items: orderItems,
      totalAmount,
      finalBilling: {
        deliveryTip,
        serviceGST,
      },
      deliveryCharge,
      originalDeliveryCharge: baseDeliveryCharge, 
      originalReturnCharge: baseReturnCharge,     
      totalPayable: finalPayable,
      deliveryDistance: roadDistanceKm,
      returnCharge,
      estimatedTime,
      couponCode: activeCouponCode,
      appliedOffers,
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
        coordinates: deliveryAddress.location.coordinates,
      },
      pickupLocation: {
        coordinates: merchant.address.location.coordinates,
      },
      razorpayOrderId: razorpayOrderId,
      paymentStatus: paymentStatus,
      orderStatus: paymentStatus === "delivery_fee_paid" ? "placed" : "pending",
      paymentMethod: paymentMethod,
    });

  await pendingOrder.save();

  // Reserve stock in ProductFlat for ordered merchant items
  for (const item of merchantItems) {
    if (item.variantId) {
      try {
        await ProductFlat.updateOne(
          { _id: item.variantId },
          { $inc: { reservedStock: item.quantity || 1 } }
        );
      } catch (stockErr) {
        console.error(`Error reserving stock for variant ${item.variantId}:`, stockErr);
      }
    }
  }

  // === RECORD OFFER USAGE ===
  if (paymentStatus === "delivery_fee_paid") {
    // Free order means placed directly
    try {
      for (const offer of appliedOffers) {
        await recordOfferUsage(
          userId,
          offer.offerId,
          pendingOrder._id,
          'Order',
          offer.discountApplied
        );
      }
    } catch (usageErr) {
      console.error('Offer usage recording error (non-blocking):', usageErr.message);
    }
    
    // Clear only this merchant's items from cart (not the whole cart)
    const merchantItemIds = merchantItems.map(i => i._id);
    const updatedCartDoc = await Cart.findOneAndUpdate(
      { userId },
      { $pull: { items: { _id: { $in: merchantItemIds } } } },
      { new: true }
    );
    if (updatedCartDoc && updatedCartDoc.items.length === 0) {
      updatedCartDoc.couponCode = null;
      updatedCartDoc.selectedOffers = [];
      await updatedCartDoc.save();
    }

    // Notify Merchant
    try {
      const io = getIO();
      notifyMerchant(io, pendingOrder.merchantId, pendingOrder.toObject());
      notifyOrderEvent("customer", "order_placed", {
        userId: pendingOrder.userId,
        orderId: pendingOrder._id,
      });
    } catch (socketErr) {
      console.error("Socket notify error (free):", socketErr);
    }

    // 📱 WhatsApp Admin Alert
    sendOrderAlertToWhatsApp({ orderDoc: pendingOrder, orderType: 'try_and_buy' }).catch((err) =>
      console.error('[WhatsApp Alert] Error on free order:', err.message)
    );
  }


  // Log audit event
  await logAuditEvent({
    action: "ORDER_PLACED",
    message: `Free order #${pendingOrder._id.toString().slice(-5).toUpperCase()} placed directly. No upfront fee required.`,
    status: "success",
    orderId: pendingOrder._id,
    userId,
    merchantId,
    details: {
      totalAmount,
      finalPayable,
    },
    req,
  });

  // === RESPONSE ===
  return res.status(200).json({
    success: true,
    razorpayOrderId: razorpayOrderId,
    amount: 0,
    key_id: process.env.RAZORPAY_KEY_ID,
    orderId: pendingOrder._id,
    totalAmount,
    totalDeliveryFee: 0,
    upfrontPayable: 0,
    finalPayable,
    deliveryCharge,
    returnCharge,
    deliveryTip,
    serviceGST,
    deliveryDistance: roadDistanceKm,
    estimatedTime,
    contact: deliveryAddress.phone,
    name: deliveryAddress.name,
    email: req.user.email || "customer@example.com",
    isFreeOrder: true
  });

} catch (error) {
  console.error("Create Razorpay Order Error:", error);
  return res.status(500).json({ message: "Server error", error: error.message });
}
};



// 2. Verify Payment & Confirm Order
export const verifyPayment = async (req, res) => {
  const session = await mongoose.startSession();
  session.startTransaction();

  try {
    const {
      razorpay_order_id,
      razorpay_payment_id,
      razorpay_signature,
      orderId, // internal pending order ID
    } = req.body;

    /* =======================
       STEP 1: VERIFY SIGNATURE
    ======================== */
    const sign = `${razorpay_order_id}|${razorpay_payment_id}`;
    const expectedSign = crypto
      .createHmac("sha256", process.env.RAZORPAY_KEY_SECRET)
      .update(sign)
      .digest("hex");

    if (expectedSign !== razorpay_signature) {
      await logAuditEvent({
        action: "PAYMENT_FAILED",
        message: `Upfront payment signature verification failed for Razorpay Order ID: ${razorpay_order_id}`,
        status: "failure",
        details: { razorpay_order_id, razorpay_payment_id, razorpay_signature },
        req,
      });
      return res.status(400).json({
        success: false,
        message: "Invalid payment signature",
      });
    }

    /* =======================
       STEP 2: FETCH ORDER
    ======================== */
    const order = await Order.findById(orderId).session(session);
    const isWarehouseOrder = Boolean(
      order?.fulfillmentSource === 'warehouse' ||
      order?.warehouseId
    );

    if (!order || order.razorpayOrderId !== razorpay_order_id) {
      return res.status(404).json({
        success: false,
        message: "Order not found",
      });
    }

    if (order.paymentStatus === "paid" || order.paymentStatus === "delivery_fee_paid") {
      return res.status(200).json({
        success: true,
        message: "Payment already verified",
        orderId: order._id,
      });
    }

    /* =======================
       STEP 3: UPDATE ORDER — mark as placed (NOT yet confirmed_purchase)
       Stock is only deducted after the trial when the customer confirms kept items
    ======================== */
    order.razorpayPaymentId = razorpay_payment_id;
    order.paymentStatus = "delivery_fee_paid";
    order.orderStatus = "placed";
    await order.save({ session });

    await logAuditEvent({
      action: "PAYMENT_SUCCESS",
      message: `Upfront payment verified successfully for order #${order._id.toString().slice(-5).toUpperCase()}. Razorpay Payment ID: ${razorpay_payment_id}`,
      status: "success",
      orderId: order._id,
      userId: order.userId,
      merchantId: order.merchantId || order.sourceMerchantId || order.warehouseId,
      details: {
        razorpay_order_id,
        razorpay_payment_id,
        orderStatus: order.orderStatus,
        paymentStatus: order.paymentStatus,
        isWarehouseOrder,
      },
      req,
    });

    /* =======================
       STEP 4: REMOVE ONLY THIS ORDER'S MERCHANT / WAREHOUSE ITEMS FROM CART
    ======================== */
    const orderMerchantId = order.merchantId?.toString();
    const orderWarehouseId = order.warehouseId?.toString();
    const userCart = await Cart.findOne({ userId: order.userId }).session(session);
    if (userCart) {
      const matchesOrder = (i) => isWarehouseOrder
        ? (i.source === 'warehouse' && (!orderWarehouseId || !i.warehouseId || i.warehouseId.toString() === orderWarehouseId))
        : (i.source !== 'warehouse' && i.merchantId?.toString() === orderMerchantId);
      const itemIdsToRemove = userCart.items.filter(matchesOrder).map(i => i._id);
      if (itemIdsToRemove.length > 0) {
        const remainingItems = userCart.items.filter(i => !matchesOrder(i));
        if (remainingItems.length === 0) {
          await Cart.updateOne(
            { userId: order.userId },
            { $pull: { items: { _id: { $in: itemIdsToRemove } } }, $set: { couponCode: null, selectedOffers: [] } },
            { session }
          );
        } else {
          await Cart.updateOne(
            { userId: order.userId },
            { $pull: { items: { _id: { $in: itemIdsToRemove } } } },
            { session }
          );
        }
      }
    }

    /* =======================
       STEP 5: COMMIT TRANSACTION
    ======================== */
    await session.commitTransaction();
    session.endSession();

    /* =======================
       STEP 6: NOTIFY MERCHANT / WAREHOUSE + CONFIRM PLACED
    ======================== */
    try {
      const io = getIO();
      const plainOrder = order.toObject ? order.toObject() : order;
      if (isWarehouseOrder) {
        notifyWarehouse(io, order.warehouseId, plainOrder);
      } else {
        notifyMerchant(io, order.merchantId, plainOrder);
      }
    } catch (socketErr) {
      console.error("Socket notify error:", socketErr);
    }

    // 📱 Customer notification: "Order Placed" (selective milestone #1)
    notifyOrderEvent("customer", "order_placed", {
      userId: order.userId,
      orderId: order._id,
    });

    // 📱 WhatsApp Admin Alert
    sendOrderAlertToWhatsApp({ orderDoc: order, orderType: isWarehouseOrder ? 'warehouse' : 'try_and_buy' }).catch((err) =>
      console.error('[WhatsApp Alert] Error on payment verification:', err.message)
    );


    return res.status(200).json({
      success: true,
      message: "Payment verified. Order placed — awaiting acceptance.",
      orderId: order._id,
    });

  } catch (error) {
    await session.abortTransaction();
    session.endSession();
    console.error("Verify Payment Error:", error);
    return res.status(500).json({
      success: false,
      message: "Payment verification failed",
    });
  }
};

// 3. Webhook Handler (Highly Recommended)
// Updated secure webhook
// Keep your existing webhook, just add condition for final payment
export const razorpayWebhook = async (req, res) => {
  const secret = process.env.RAZORPAY_WEBHOOK_SECRET;
  const signature = req.headers["x-razorpay-signature"];

  if (!signature) {
    return res.status(400).json({ message: "Signature missing" });
  }

  const shasum = crypto.createHmac("sha256", secret);
  // Use the raw body string to prevent formatting mismatch
  const bodyToVerify = req.rawBody || JSON.stringify(req.body);
  shasum.update(bodyToVerify);
  const digest = shasum.digest("hex");

  if (digest !== signature) {
    console.error("[Webhook] Invalid signature");
    await logAuditEvent({
      action: "WEBHOOK_FAILED",
      message: "Razorpay Webhook signature verification failed",
      status: "failure",
      details: { headers: req.headers, body: req.body },
      req,
    });
    return res.status(400).json({ message: "Invalid signature" });
  }

  const event = req.body.event;
  const payload = req.body.payload;
  const payment = payload.payment?.entity;

  console.log(`[Webhook] Received event: ${event} for order: ${payment?.order_id}`);

  if (event === "payment.captured" && payment) {
    const rzpOrderId = payment.order_id;

    // 1. Check if it's a Try & Buy Order
    const order = await Order.findOne({ razorpayOrderId: rzpOrderId });
    if (order) {
      if (order.paymentStatus === "paid" || order.paymentStatus === "delivery_fee_paid" && !order.finalBilling?.totalPayable) {
        console.log(`[Webhook] Order ${order._id} already processed.`);
        return res.status(200).json({ status: "ok" });
      }

      order.razorpayPaymentId = payment.id;
      
      // Determine if this is Upfront or Final payment
      let isFinal = false;
      if (order.finalBilling?.totalPayable > 0) {
        // This is the Final Payment
        isFinal = true;
        order.paymentStatus = "paid";
        order.orderStatus = "selection_made";
        order.customerDeliveryStatus = "completed";
        
        // Run settlement
        import("../../helperFns/orderSettlement.js").then(({ settleOrder }) => {
          settleOrder(order).catch(err => console.error("[Webhook] Settlement failed", err));
        });
      } else {
        // This is the Upfront Payment
        order.paymentStatus = "delivery_fee_paid";
        order.orderStatus = "placed";
        const isWh = order.fulfillmentSource === 'warehouse' || Boolean(order.warehouseId);
        sendOrderAlertToWhatsApp({ orderDoc: order, orderType: isWh ? 'warehouse' : 'try_and_buy' }).catch((err) =>
          console.error('[WhatsApp Alert] Webhook error:', err.message)
        );
      }

      await order.save();
      
      await logAuditEvent({
        action: "PAYMENT_SUCCESS",
        message: `Payment captured via Webhook for order #${order._id.toString().slice(-5).toUpperCase()} (${isFinal ? 'Final' : 'Upfront'} Payment). Razorpay Payment ID: ${payment.id}`,
        status: "success",
        orderId: order._id,
        userId: order.userId,
        merchantId: order.merchantId,
        details: {
          webhookEvent: event,
          paymentId: payment.id,
          isFinalPayment: isFinal,
          totalPayable: isFinal ? order.finalBilling?.totalPayable : order.totalPayable,
        },
        req,
      });

      console.log(`[Webhook] Order ${order._id} updated successfully.`);
      return res.status(200).json({ status: "ok" });
    }

    // 2. Check if it's a Courier Order
    const courierOrder = await CourierOrder.findOne({ razorpayOrderId: rzpOrderId });
    if (courierOrder) {
      if (courierOrder.paymentStatus === 'paid') {
        return res.status(200).json({ status: "ok" });
      }

      courierOrder.paymentStatus = 'paid';
      courierOrder.razorpayPaymentId = payment.id;
      courierOrder.orderStatus = 'confirmed';
      await courierOrder.save();

      sendOrderAlertToWhatsApp({ orderDoc: courierOrder, orderType: 'courier' }).catch((err) =>
        console.error('[WhatsApp Alert] Courier webhook error:', err.message)
      );

      
      await logAuditEvent({
        action: "COURIER_PAYMENT_SUCCESS",
        message: `Courier order payment captured via Webhook for order #${courierOrder._id.toString().slice(-5).toUpperCase()}. Razorpay Payment ID: ${payment.id}`,
        status: "success",
        courierOrderId: courierOrder._id,
        userId: courierOrder.userId,
        merchantId: courierOrder.merchantId,
        details: {
          webhookEvent: event,
          paymentId: payment.id,
          totalPayable: courierOrder.totalPayable,
        },
        req,
      });

      console.log(`[Webhook] CourierOrder ${courierOrder._id} updated successfully.`);
      return res.status(200).json({ status: "ok" });
    }

    // 3. Check if it's a Merchant Registration Fee
    const merchant = await Merchant.findOne({ razorpayOrderId: rzpOrderId });
    if (merchant) {
      if (merchant.isRegistrationFeePaid) {
        return res.status(200).json({ status: "ok" });
      }

      merchant.isRegistrationFeePaid = true;
      merchant.status = 'active';
      merchant.isActive = true;
      await merchant.save();
      
      await logAuditEvent({
        action: "MERCHANT_REGISTRATION_PAYMENT_SUCCESS",
        message: `Merchant registration fee payment captured via Webhook for merchant: ${merchant.shopName}. Razorpay Payment ID: ${payment.id}`,
        status: "success",
        merchantId: merchant._id,
        details: {
          webhookEvent: event,
          paymentId: payment.id,
        },
        req,
      });

      console.log(`[Webhook] Merchant ${merchant._id} activated via webhook.`);
      
      // Send Receipt
      try {
        const config = await AppConfig.getConfig();
        const feeAmount = config.merchantRegistrationFee;
        const pdfBuffer = await generateReceiptPDF({
          shopName: merchant.shopName,
          merchantEmail: merchant.email,
          amount: feeAmount,
          paymentId: payment.id,
          date: new Date()
        });
        await sendMerchantPaymentReceiptEmail(merchant.email, merchant.shopName, pdfBuffer);
        console.log(`[Webhook] Receipt sent successfully to merchant ${merchant.email}`);
      } catch (receiptError) {
        console.error(`[Webhook] Failed to send receipt to merchant ${merchant.email}:`, receiptError);
      }

      return res.status(200).json({ status: "ok" });
    }

    console.warn(`[Webhook] No record found for Razorpay Order ID: ${rzpOrderId}`);
  }

  res.status(200).json({ status: "ok" });
};

export const orderRequestForDeliveryBoy = async (req, res) => {
  try {
    const { orderId } = req.params;
    const { action, deliveryBoyId } = req.body; // action: 'accept' | 'reject'

    const order = await Order.findById(orderId);
    if (!order) {
      return res.status(404).json({ message: "Order not found" });
    }

    // if (order.deliveryBoy && order.deliveryBoy.toString() !== deliveryBoyId) {
    //   return res.status(400).json({ message: "This order is already assigned to another delivery boy" });
    // }

    if (action === "accept") {
      // Assign delivery boy
      order.deliveryRiderId = deliveryBoyId;
      order.deliveryRiderStatus = "assigned";

      // Update delivery boy’s availability
      await DeliveryRider.findByIdAndUpdate(deliveryBoyId, { status: "busy" });

      await order.save();

      await logAuditEvent({
        action: "ORDER_ASSIGNED",
        message: `Order #${order._id.toString().slice(-5).toUpperCase()} accepted by rider.`,
        status: "success",
        orderId: order._id,
        deliveryRiderId: deliveryBoyId,
        merchantId: order.merchantId,
        req,
      });

      return res.status(200).json({
        message: "Order accepted and assigned to delivery boy",
        order,
      });
    }

    if (action === "reject") {
      order.deliveryRiderStatus = "rejected";
      await order.save();

      await logAuditEvent({
        action: "ORDER_REJECTED",
        message: `Order #${order._id.toString().slice(-5).toUpperCase()} rejected by rider.`,
        status: "info",
        orderId: order._id,
        deliveryRiderId: deliveryBoyId,
        merchantId: order.merchantId,
        req,
      });

      return res.status(200).json({
        message: "Order rejected by delivery boy",
        order,
      });
    }

    return res.status(400).json({ message: "Invalid action" });
  } catch (error) {
    console.error(error);
    res.status(500).json({ message: "Server error" });
  }
};

export const orderPacked = async (req, res) => {
  const { orderId } = req.params;

  const order = await Order.findById(orderId);
  if (!order) return res.status(404).json({ message: "Order not found" });

  if (['cancelled', 'rejected'].includes(order.orderStatus) || order.customerDeliveryStatus === 'cancelled') {
    return res.status(400).json({ message: "Cannot mark packed: this order has already been cancelled" });
  }

  if (order.orderStatus !== 'accepted') {
    return res.status(400).json({ message: `Cannot pack order in '${order.orderStatus}' state. Order must be in 'accepted' state.` });
  }

  order.orderStatus = "packed"
  await order.save();

  await logAuditEvent({
    action: "ORDER_STATUS_CHANGED",
    message: `Order #${order._id.toString().slice(-5).toUpperCase()} marked as packed by merchant.`,
    status: "success",
    orderId: order._id,
    merchantId: order.merchantId,
    req,
  });

  return res.status(200).json({ message: "Order packed" });
};

export const reachedPickupLocation = async (req, res) => {
  const { orderId } = req.params;

  const order = await Order.findById(orderId);
  if (!order) return res.status(404).json({ message: "Order not found" });

  order.deliveryBoyStatus = "at_pickup";
  await order.save();

  await logAuditEvent({
    action: "ORDER_STATUS_CHANGED",
    message: `Rider reached pickup location for order #${order._id.toString().slice(-5).toUpperCase()}.`,
    status: "success",
    orderId: order._id,
    deliveryRiderId: order.deliveryRiderId,
    merchantId: order.merchantId,
    req,
  });

  return res.status(200).json({ message: "Delivery boy reached pickup location" });
};

export const orderPickedUp = async (req, res) => {
  const { orderId } = req.params;

  const order = await Order.findById(orderId);
  if (!order) return res.status(404).json({ message: "Order not found" });

  order.deliveryBoyStatus = "picked_up";
  order.orderStatus = "in_transit";
  await order.save();

  await logAuditEvent({
    action: "ORDER_STATUS_CHANGED",
    message: `Order #${order._id.toString().slice(-5).toUpperCase()} picked up by rider. In transit to customer.`,
    status: "success",
    orderId: order._id,
    deliveryRiderId: order.deliveryRiderId,
    merchantId: order.merchantId,
    req,
  });

  return res.status(200).json({ message: "Order picked up" });
};

export const reachedDeliveryLocation = async (req, res) => {
  const { orderId } = req.params;

  const order = await Order.findById(orderId);
  if (!order) return res.status(404).json({ message: "Order not found" });

  order.deliveryBoyStatus = "at_delivery";
  order.orderStatus = "in_transit";
  await order.save();

  await logAuditEvent({
    action: "ORDER_STATUS_CHANGED",
    message: `Rider reached customer delivery location for order #${order._id.toString().slice(-5).toUpperCase()}.`,
    status: "success",
    orderId: order._id,
    deliveryRiderId: order.deliveryRiderId,
    merchantId: order.merchantId,
    req,
  });

  return res.status(200).json({ message: "Delivery boy reached delivery location" });
};

export const handoverOrder = async (req, res) => {
  const { orderId } = req.params;

  const order = await Order.findById(orderId);
  if (!order) return res.status(404).json({ message: "Order not found" });

  order.deliveryBoyStatus = "try_phase";
  order.orderStatus = "try_phase";
  await order.save();

  await logAuditEvent({
    action: "ORDER_STATUS_CHANGED",
    message: `Order #${order._id.toString().slice(-5).toUpperCase()} handed over to customer. Trial phase started.`,
    status: "success",
    orderId: order._id,
    deliveryRiderId: order.deliveryRiderId,
    merchantId: order.merchantId,
    req,
  });

  return res.status(200).json({ message: "Order handover" });
};


export const getOrderForMerchant = async (req, res) => {
  const orders = await Order.find({ merchantId: req.merchant.merchantId })
    .select('orderStatus items totalAmount deliveryRiderStatus createdAt deliveryRiderDetails')
    .sort({ createdAt: -1 })
    .lean();
  return res.status(200).json({ orders });
};

export const getOrderForDeliveryBoy = async (req, res) => {
  const { deliveryBoyId } = req.params;
  const orders = await Order.find({ deliveryBoyId })
    .select('orderStatus items totalAmount deliveryRiderStatus deliveryLocation pickupLocation createdAt deliveryDistance')
    .sort({ createdAt: -1 })
    .lean();
  return res.status(200).json({ orders });
};

export const getOrderForUser = async (req, res) => {
  const { userId } = req.params;
  const orders = await Order.find({ userId })
    .select('orderStatus items totalAmount customerDeliveryStatus createdAt merchantDetails deliveryCharge')
    .sort({ createdAt: -1 })
    .lean();
  return res.status(200).json({ orders });
};

export const getAllOrders = async (req, res) => {
  try {
    const userId = req.user.userId;
    const orders = await Order.find({ userId })
      .populate('merchantId', 'shopName logo')
      .populate('warehouseId', 'name code')
      .select('orderStatus paymentStatus refundAmount refundDetails items totalAmount customerDeliveryStatus createdAt merchantId involvedMerchantIds merchantDetails warehouseId warehouseDetails fulfillmentSource deliveryCharge finalBilling deliveryRiderStatus deliveryMode isCourier')
      .sort({ createdAt: -1 })
      .lean();

    const formattedOrders = (orders || []).map((o) => {
      const isWh = o.fulfillmentSource === 'warehouse' || Boolean(o.warehouseId);
      const brandName = o.merchantDetails?.name || o.merchantId?.shopName;
      const hubName = o.warehouseDetails?.name || o.warehouseId?.name || 'FlashFits Warehouse';
      return {
        ...o,
        isWarehouseOrder: isWh,
        deliveryMode: o.deliveryMode || (o.isCourier ? 'courier' : 'try_and_buy'),
        merchantDetails: isWh
          ? {
              name: brandName || hubName,
              phone: o.merchantDetails?.phone || o.warehouseDetails?.phone,
            }
          : (o.merchantDetails?.name ? o.merchantDetails : { name: brandName || 'Store' }),
        warehouseDetails: isWh ? (o.warehouseDetails?.name ? o.warehouseDetails : { name: hubName }) : o.warehouseDetails,
      };
    });

    return res.status(200).json({ orders: formattedOrders });
  } catch (error) {
    console.error("Error in getAllOrders:", error);
    return res.status(500).json({ message: 'Failed to fetch orders' });
  }
};

const buildAcceptedMerchantTotals = (order, acceptedItems, acceptedSubtotal) => {
  const merchantTotals = {};
  const fallbackMidStr = order.merchantId?._id
    ? order.merchantId._id.toString()
    : (order.merchantId?.toString() || order.sourceMerchantId?.toString() || order.warehouseId?.toString() || 'flashmart');
  for (const item of acceptedItems) {
    const itMid = item.merchantId?._id
      ? item.merchantId._id.toString()
      : (item.merchantId?.toString() || fallbackMidStr);
    merchantTotals[itMid] = (merchantTotals[itMid] || 0) + (Number(item.price || 0) * (Number(item.quantity) || 1));
  }
  if (acceptedSubtotal > 0 && acceptedItems.every(i => !i.merchantId)) {
    merchantTotals[fallbackMidStr] = acceptedSubtotal;
  }
  return merchantTotals;
};

export const initiateReturn = async (req, res) => {
  const session = await mongoose.startSession();
  session.startTransaction();

  try {

    let { orderId } = req.params;

    orderId = orderId.replace(/^["']|["']$/g, '').trim();

    const { items, couponCode, removeCoupon } = req.body; // Expected payload: array of { itemId, tryStatus: "keep"|"return", returnReason }, optional couponCode

    if (!items || !Array.isArray(items) || items.length === 0) {
      await session.abortTransaction();
      session.endSession();
      return res.status(400).json({ message: "Items array with tryStatus is required" });
    }

    const order = await Order.findById(orderId).populate('items.productId').session(session);
    if (!order) {
      await session.abortTransaction();
      session.endSession();
      return res.status(404).json({ message: "Order not found" });
    }

    // Validate that all itemIds exist in the order
    const orderItemIds = order.items.map(item => item._id.toString());
    const invalidItem = items.find(
      item => !orderItemIds.includes(item.itemId.toString())
    );
    if (invalidItem) {
      await session.abortTransaction();
      session.endSession();
      return res.status(400).json({ message: `Item with id ${invalidItem.itemId} not found in order` });
    }

    let keptItemsCount = 0;
    let returnedItemsCount = 0;
    let baseAmount = 0;

    // Process each item from payload
    for (const payloadItem of items) {
      const orderItem = order.items.id(payloadItem.itemId);

      if (!orderItem || orderItem.status === 'out_of_stock') continue;

      if (payloadItem.tryStatus === "keep" || payloadItem.tryStatus === "accepted") {
        orderItem.tryStatus = "accepted"; // User decided to keep
        orderItem.returnReason = null;
        keptItemsCount++;
        baseAmount += orderItem.price * orderItem.quantity;
      } else if (payloadItem.tryStatus === "return" || payloadItem.tryStatus === "returned") {
        orderItem.tryStatus = "returned";
        orderItem.returnReason = (payloadItem.returnReason && payloadItem.returnReason.trim()) ? payloadItem.returnReason.trim() : null; // optional reason
        returnedItemsCount++;
      }
    }

    // === If couponCode is provided in payload, attach/update it on order ===
    if (removeCoupon === true) {
      if (order.appliedOffers) {
        order.appliedOffers = order.appliedOffers.filter(o => !o.couponCode || o.autoApply || o.requiresCoupon === false);
      }
      order.couponCode = null;
    } else if (couponCode && typeof couponCode === 'string' && couponCode.trim()) {
      const normalizedCoupon = couponCode.trim().toUpperCase();
      const couponOffer = await Offer.findOne({
        couponCode: normalizedCoupon,
        isActive: true,
      }).session(session).lean();

      if (couponOffer) {
        if (!order.appliedOffers) order.appliedOffers = [];
        const couponOfferIdStr = couponOffer._id.toString();
        const alreadyOnOrder = order.appliedOffers.some(
          o => o.offerId?.toString() === couponOfferIdStr
        );
        if (!alreadyOnOrder && couponOffer.maxUsagePerUser) {
          const priorUsages = await OfferUsage.countDocuments({
            userId,
            offerId: couponOffer._id,
            orderId: { $ne: order._id },
          });
          if (priorUsages >= couponOffer.maxUsagePerUser) {
            await session.abortTransaction();
            session.endSession();
            return res.status(400).json({
              success: false,
              message: 'You have already used this offer',
            });
          }
        }
        order.appliedOffers = order.appliedOffers.filter(
          o => !o.couponCode && !o.requiresCoupon && o.offerId?.toString() !== couponOfferIdStr
        );
        order.appliedOffers.push({
          offerId: couponOffer._id,
          couponCode: couponOffer.couponCode,
          requiresCoupon: Boolean(couponOffer.requiresCoupon),
          title: couponOffer.title,
          scope: couponOffer.scope || 'admin',
          discountType: couponOffer.discountType,
          discountValue: couponOffer.discountValue,
          discountApplied: 0,
          freeDelivery: Boolean(couponOffer.freeDelivery || couponOffer.type === 'FREE_DELIVERY'),
          freeReturn: Boolean(couponOffer.freeReturn || couponOffer.freeDelivery || couponOffer.type === 'FREE_DELIVERY'),
          freeWaiting: Boolean(couponOffer.freeWaiting || couponOffer.freeDelivery || couponOffer.type === 'FREE_DELIVERY'),
        });
        order.couponCode = couponOffer.couponCode;
      }
    }

    // === Recalculate billing with offers for kept items ===
    let recalculatedDiscount = 0;
    const acceptedItems = order.items.filter(
      item => item.status !== 'out_of_stock' && (item.tryStatus === "accepted" || item.tryStatus === "keep" || item.tryStatus === "not-triable")
    );
    const acceptedSubtotal = Math.round(baseAmount);

    if (order.appliedOffers && order.appliedOffers.length > 0) {
      const seenOfferIds = new Set();
      order.appliedOffers = order.appliedOffers.filter(o => {
        const idStr = o.offerId?.toString();
        if (!idStr) return true;
        if (seenOfferIds.has(idStr)) return false;
        seenOfferIds.add(idStr);
        return true;
      });

      const merchantTotals = buildAcceptedMerchantTotals(order, acceptedItems, acceptedSubtotal);

      const cartContext = {
        items: acceptedItems,
        subtotal: acceptedSubtotal,
        merchantTotals,
      };

      for (let i = 0; i < order.appliedOffers.length; i++) {
        const appliedOffer = order.appliedOffers[i];
        try {
          const offerDoc = await Offer.findById(appliedOffer.offerId).session(session).lean();
          if (offerDoc) {
            let isStillValid = true;
            if (offerDoc.conditions?.minCartValue > 0 && acceptedSubtotal < offerDoc.conditions.minCartValue) {
              isStillValid = false;
            }
            if (offerDoc.conditions?.minOrderValue > 0 && acceptedSubtotal < offerDoc.conditions.minOrderValue) {
              isStillValid = false;
            }

            if (isStillValid) {
              order.appliedOffers[i].freeDelivery = Boolean(offerDoc.freeDelivery || offerDoc.type === 'FREE_DELIVERY');
              order.appliedOffers[i].freeReturn = Boolean(offerDoc.freeReturn || offerDoc.freeDelivery || offerDoc.type === 'FREE_DELIVERY');
              order.appliedOffers[i].freeWaiting = Boolean(offerDoc.freeWaiting || offerDoc.freeDelivery || offerDoc.type === 'FREE_DELIVERY');

              if (acceptedSubtotal > 0) {
                const applicableAmount = getApplicableAmount(offerDoc, cartContext);
                if (applicableAmount > 0) {
                  const discount = calculateDiscount(offerDoc, applicableAmount);
                  recalculatedDiscount += discount;
                  order.appliedOffers[i].discountApplied = discount;
                } else {
                  order.appliedOffers[i].discountApplied = 0;
                }
              } else {
                order.appliedOffers[i].discountApplied = 0;
              }
            } else {
              order.appliedOffers[i].discountApplied = 0;
            }
          }
        } catch (e) {
          console.error('Failed to recalculate offer in initiateReturn:', e);
        }
      }
    }

    recalculatedDiscount = Math.min(recalculatedDiscount, acceptedSubtotal);

    const hasFreeDeliveryOffer = Boolean(order.appliedOffers?.some(o => o.freeDelivery || o.type === 'FREE_DELIVERY'));
    const isInherentlyFreeDelivery = order.deliveryCharge === 0 || order.originalDeliveryCharge === 0;
    const hasFreeDelivery = hasFreeDeliveryOffer || isInherentlyFreeDelivery;

    const hasFreeReturnOffer = Boolean(hasFreeDeliveryOffer || order.appliedOffers?.some(o => o.freeReturn || o.freeDelivery || o.type === 'FREE_DELIVERY'));
    const isInherentlyFreeReturn = order.returnCharge === 0 || order.originalReturnCharge === 0;
    const hasFreeReturn = hasFreeReturnOffer || isInherentlyFreeReturn;

    const hasFreeWaiting = Boolean(hasFreeDeliveryOffer || order.appliedOffers?.some(o => o.freeWaiting || o.freeDelivery || o.type === 'FREE_DELIVERY'));

    const billing = calculateFinalBilling({
      orderItems: order.items,
      deliveryCharge: hasFreeDelivery ? 0 : (order.originalDeliveryCharge ?? order.deliveryCharge ?? 60),
      returnCharge: hasFreeReturn ? 0 : (order.originalReturnCharge ?? order.returnCharge ?? 40),
      deliveryTip: order.finalBilling?.deliveryTip || 0,
      trialPhaseStart: order.trialPhaseStart,
      trialPhaseEnd: order.trialPhaseEnd,
      discountToApply: recalculatedDiscount,
      freeWaiting: hasFreeWaiting,
      freeDelivery: hasFreeDelivery,
      freeReturn: hasFreeReturn,
    });

    order.finalBilling.baseAmount = billing.baseAmount;
    order.finalBilling.discount = recalculatedDiscount + billing.returnChargeDeduction;
    order.finalBilling.deliveryCharge = billing.deliveryCharge;
    order.finalBilling.totalPayable = billing.totalPayable;

    // Determine final order status
    if (returnedItemsCount === order.items.length) {
      order.orderStatus = "selection_made";
      order.customerDeliveryStatus = "completed";
      order.deliveryRiderStatus = "try_phase"; // Rider will pick up all returns
    } else if (keptItemsCount === order.items.length) {
      order.orderStatus = "selection_made";
      order.deliveryRiderStatus = "try_phase";
      order.customerDeliveryStatus = "awaiting_payment";
    } else {
      order.orderStatus = "selection_made";
      order.customerDeliveryStatus = "awaiting_payment";
    }

    // Note: trialPhaseEnd will be recorded when the delivery partner verifies the customer's OTP
    await order.save({ session });
    
    await logAuditEvent({
      action: "TRY_PHASE_COMPLETED",
      message: `Try phase completed for order #${order._id.toString().slice(-5).toUpperCase()}. Kept: ${keptItemsCount}, Returned: ${returnedItemsCount}`,
      status: "success",
      orderId: order._id,
      userId: order.userId,
      merchantId: order.merchantId,
      details: {
        keptItemsCount,
        returnedItemsCount,
        finalBilling: order.finalBilling,
      },
      req,
    });
    
    await session.commitTransaction();
    session.endSession();
    
    // Emit real-time update (assuming you have socket.io set up)
    const io = getIO();
    emitOrderUpdate(io, orderId, order);

    return res.status(200).json({
      message: "Try phase completed successfully",
      order,
      summary: {
        kept: keptItemsCount,
        returned: returnedItemsCount,
        finalAmount: order.finalBilling.totalPayable
      }
    });

  } catch (error) {
    console.error("Error in initiateReturn:", error);
    await session.abortTransaction();
    session.endSession();
    return res.status(500).json({ message: "Internal server error" });
  }
};

export const getOrderById = async (req, res) => {
  try {
    const { orderId } = req.params;
    const cleanOrderId = orderId.replace(/^"|"$/g, '').trim();

    let order = await Order.findById(cleanOrderId)
      .select('-deliveryTracking -razorpayPaymentId -razorpayOrderId')
      .populate('deliveryRiderId', 'name phone location')
      .populate('merchantId', 'shopName name address phone')
      .populate('involvedMerchantIds', 'shopName name')
      .populate('warehouseId', 'name code address phone')
      .populate('appliedOffers.offerId')
      .lean();

    if (order) {
      order.isWarehouseOrder = order.fulfillmentSource === 'warehouse' || Boolean(order.warehouseId);
      if (order.isWarehouseOrder && !order.warehouseDetails?.name && order.warehouseId && typeof order.warehouseId === 'object') {
        order.warehouseDetails = {
          name: order.warehouseId.name || 'FlashFits Warehouse',
          code: order.warehouseId.code,
          address: order.warehouseId.address,
          phone: order.warehouseId.phone,
        };
      }
    }

    if (!order) return res.status(404).json({ message: "Order not found" });

    // Ensure merchantDetails has name populated
    if (!order.merchantDetails?.name && order.merchantId) {
      order.merchantDetails = {
        name: order.merchantId.shopName || order.merchantId.name || 'Store',
        phone: order.merchantId.phone,
      };
    }
    if (order.isWarehouseOrder && !order.merchantDetails?.name && order.warehouseDetails?.name) {
      order.merchantDetails = {
        name: order.warehouseDetails.name,
        phone: order.warehouseDetails.phone,
      };
    }

    // Attach merchantName to appliedOffers if scope is merchant
    if (order.appliedOffers && Array.isArray(order.appliedOffers)) {
      const storeName = order.merchantDetails?.name || 'Store';
      order.appliedOffers = order.appliedOffers.map(ao => {
        const fullOffer = ao.offerId && typeof ao.offerId === 'object' ? ao.offerId : {};
        return {
          ...ao,
          merchantName: ao.merchantName || (ao.scope === 'merchant' ? storeName : 'FlashFits Platform'),
          description: ao.description || fullOffer.description || '',
          conditions: ao.conditions || fullOffer.conditions || {},
          discountType: ao.discountType || fullOffer.discountType,
          discountValue: ao.discountValue || fullOffer.discountValue,
          maxDiscount: ao.maxDiscount || fullOffer.maxDiscount,
          title: ao.title || fullOffer.title || 'Special Promotion',
        };
      });
    }

    // Include deliveryRiderDetails if deliveryRiderId is populated
    if (order.deliveryRiderId && typeof order.deliveryRiderId === 'object') {
      order.deliveryRiderDetails = {
        name: order.deliveryRiderId.name,
        phone: order.deliveryRiderId.phone,
        location: order.deliveryRiderId.location,
      };
    }

    return res.status(200).json({ order });
  } catch (error) {
    console.error("Error in getOrderById:", error);
    return res.status(500).json({ message: "Internal server error" });
  }
};

export const createFinalPaymentRazorpayOrder = async (req, res) => {
  try {
    const { orderId } = req.params;
    const userId = req.user.userId;
    const { items, couponCode, removeCoupon } = req.body;
    console.log(req.body);

    if (!items || !Array.isArray(items) || items.length === 0) {
      return res.status(400).json({ message: "Items array with tryStatus is required" });
    }

    const order = await Order.findOne({ _id: orderId, userId })
      .populate("items.productId")
      .populate("merchantId");

    if (!order) {
      return res.status(404).json({ message: "Order not found" });
    }

    // Guard: prevent duplicate Razorpay orders for already-paid orders
    if (order.paymentStatus === "paid") {
      return res.status(400).json({ message: "Payment already completed for this order" });
    }

    // === STEP 1: Update item tryStatus ===
    for (const payloadItem of items) {
      const orderItem = order.items.id(payloadItem.itemId);

      if (!orderItem || orderItem.status === 'out_of_stock') continue;

      if (payloadItem.tryStatus === "keep" || payloadItem.tryStatus === "accepted") {
        orderItem.tryStatus = "accepted";
        orderItem.returnReason = null;
      } else if (payloadItem.tryStatus === "return" || payloadItem.tryStatus === "returned") {
        orderItem.tryStatus = "returned";
        orderItem.returnReason = (payloadItem.returnReason && payloadItem.returnReason.trim()) ? payloadItem.returnReason.trim() : null;
      }
    }

    // If user chooses to keep nothing
    const acceptedItems = order.items.filter(
      item => item.status !== 'out_of_stock' && (item.tryStatus === "accepted" || item.tryStatus === "keep" || item.tryStatus === "not-triable")
    );

    if (acceptedItems.length === 0) {
      order.orderStatus = "selection_made";
      order.customerDeliveryStatus = 'awaiting_payment';
      order.deliveryRiderStatus = "try_phase";

      // Ensure valid OTP exists for the customer to share with the rider
      if (!order.otp) {
        order.otp = Math.floor(1000 + Math.random() * 9000);
      }

      await order.save();
      const io = getIO();
      emitOrderUpdate(io, orderId, order);
    }

    // === If a couponCode is submitted in final payment request, attach it to order ===
    if (removeCoupon === true) {
      if (order.appliedOffers) {
        order.appliedOffers = order.appliedOffers.filter(o => !o.couponCode || o.autoApply || o.requiresCoupon === false);
      }
      order.couponCode = null;
    } else if (couponCode && typeof couponCode === 'string' && couponCode.trim()) {
      const normalizedCoupon = couponCode.trim().toUpperCase();
      const couponOffer = await Offer.findOne({
        couponCode: normalizedCoupon,
        isActive: true,
      }).lean();

      if (couponOffer) {
        if (!order.appliedOffers) order.appliedOffers = [];
        const couponOfferIdStr = couponOffer._id.toString();
        const alreadyOnOrder = order.appliedOffers.some(
          o => o.offerId?.toString() === couponOfferIdStr
        );
        if (!alreadyOnOrder && couponOffer.maxUsagePerUser) {
          const priorUsages = await OfferUsage.countDocuments({
            userId,
            offerId: couponOffer._id,
            orderId: { $ne: order._id },
          });
          if (priorUsages >= couponOffer.maxUsagePerUser) {
            return res.status(400).json({
              success: false,
              message: 'You have already used this offer',
            });
          }
        }
        order.appliedOffers = order.appliedOffers.filter(
          o => !o.couponCode && !o.requiresCoupon && o.offerId?.toString() !== couponOfferIdStr
        );
        order.appliedOffers.push({
          offerId: couponOffer._id,
          couponCode: couponOffer.couponCode,
          requiresCoupon: Boolean(couponOffer.requiresCoupon),
          title: couponOffer.title,
          scope: couponOffer.scope || 'admin',
          discountType: couponOffer.discountType,
          discountValue: couponOffer.discountValue,
          discountApplied: 0,
          freeDelivery: Boolean(couponOffer.freeDelivery || couponOffer.type === 'FREE_DELIVERY'),
          freeReturn: Boolean(couponOffer.freeReturn || couponOffer.freeDelivery || couponOffer.type === 'FREE_DELIVERY'),
          freeWaiting: Boolean(couponOffer.freeWaiting || couponOffer.freeDelivery || couponOffer.type === 'FREE_DELIVERY'),
        });
        order.couponCode = couponOffer.couponCode;
      }
    }

    // === NEW: Recalculate Offers based strictly on kept items ===
    let recalculatedDiscount = 0;
    const acceptedSubtotal = acceptedItems.reduce((sum, item) => sum + (item.price * item.quantity), 0);
    
    if (order.appliedOffers && order.appliedOffers.length > 0) {
      const seenOfferIds = new Set();
      order.appliedOffers = order.appliedOffers.filter(o => {
        const idStr = o.offerId?.toString();
        if (!idStr) return true;
        if (seenOfferIds.has(idStr)) return false;
        seenOfferIds.add(idStr);
        return true;
      });

      const merchantTotals = buildAcceptedMerchantTotals(order, acceptedItems, acceptedSubtotal);
      
      const cartContext = {
        items: acceptedItems,
        subtotal: acceptedSubtotal,
        merchantTotals,
      };

      for (let i = 0; i < order.appliedOffers.length; i++) {
        const appliedOffer = order.appliedOffers[i];
        try {
          const offerDoc = await Offer.findById(appliedOffer.offerId).lean();
          if (offerDoc) {
            let isStillValid = true;
            
            // Check thresholds against accepted items subtotal
            if (offerDoc.conditions?.minCartValue > 0 && acceptedSubtotal < offerDoc.conditions.minCartValue) {
              isStillValid = false;
            }
            if (offerDoc.conditions?.minOrderValue > 0 && acceptedSubtotal < offerDoc.conditions.minOrderValue) {
              isStillValid = false;
            }

            if (isStillValid) {
              // Launch Mode: Free delivery, free return, and free waiting remain active when eligible,
              // even if 0 items are accepted/kept.
              order.appliedOffers[i].freeDelivery = Boolean(offerDoc.freeDelivery || offerDoc.type === 'FREE_DELIVERY');
              order.appliedOffers[i].freeReturn = Boolean(offerDoc.freeReturn || offerDoc.freeDelivery || offerDoc.type === 'FREE_DELIVERY');
              order.appliedOffers[i].freeWaiting = Boolean(offerDoc.freeWaiting || offerDoc.freeDelivery || offerDoc.type === 'FREE_DELIVERY');

              if (acceptedSubtotal > 0) {
                const applicableAmount = getApplicableAmount(offerDoc, cartContext);
                if (applicableAmount > 0) {
                  const discount = calculateDiscount(offerDoc, applicableAmount);
                  recalculatedDiscount += discount;
                  order.appliedOffers[i].discountApplied = discount; // Update DB record
                } else {
                   order.appliedOffers[i].discountApplied = 0;
                }
              } else {
                order.appliedOffers[i].discountApplied = 0;
              }
            } else {
              // Threshold not met anymore -> lose offer completely
              order.appliedOffers[i].discountApplied = 0;
              order.appliedOffers[i].freeDelivery = false;
              order.appliedOffers[i].freeReturn = false;
              order.appliedOffers[i].freeWaiting = false;
            }
          }
        } catch (e) {
          console.error('Failed to recalculate offer for final billing:', e);
        }
      }
    }

    // Ensure total recalculated discount never exceeds accepted items subtotal
    recalculatedDiscount = Math.min(recalculatedDiscount, acceptedSubtotal);

    // === STEP 2: Use Helper Function for Billing Calculation ===
    const effectiveTrialEnd = order.trialPhaseEnd || new Date();
    
    // Free delivery/return applies if an active offer grants it,
    // or if the order originally had 0 base delivery fee
    const hasFreeDeliveryOffer = Boolean(order.appliedOffers?.some(o => o.freeDelivery || o.type === 'FREE_DELIVERY'));
    const isInherentlyFreeDelivery = order.deliveryCharge === 0 || order.originalDeliveryCharge === 0;
    const hasFreeDelivery = hasFreeDeliveryOffer || isInherentlyFreeDelivery;

    const hasFreeReturnOffer = Boolean(hasFreeDeliveryOffer || order.appliedOffers?.some(o => o.freeReturn || o.freeDelivery || o.type === 'FREE_DELIVERY'));
    const isInherentlyFreeReturn = order.returnCharge === 0 || order.originalReturnCharge === 0;
    const hasFreeReturn = hasFreeReturnOffer || isInherentlyFreeReturn;

    const hasFreeWaiting = Boolean(hasFreeDeliveryOffer || order.appliedOffers?.some(o => o.freeWaiting || o.freeDelivery || o.type === 'FREE_DELIVERY'));

    const effectiveDeliveryCharge = hasFreeDelivery ? 0 : (order.originalDeliveryCharge ?? order.deliveryCharge ?? 60);
    const effectiveReturnCharge = hasFreeReturn ? 0 : (order.originalReturnCharge ?? order.returnCharge ?? 40);

    const billing = calculateFinalBilling({
      orderItems: order.items,
      deliveryCharge: effectiveDeliveryCharge,
      returnCharge: effectiveReturnCharge,
      deliveryTip: order.finalBilling?.deliveryTip || 0,
      trialPhaseStart: order.trialPhaseStart,
      trialPhaseEnd: effectiveTrialEnd,
      discountToApply: recalculatedDiscount,
      freeWaiting: hasFreeWaiting,
      freeDelivery: hasFreeDelivery,
      freeReturn: hasFreeReturn,
    });

    // If order has free waiting, overtime penalty is always 0
    const finalOvertimePenalty = hasFreeWaiting ? 0 : (order.overtimePenalty > 0 ? order.overtimePenalty : billing.overtimePenalty);

    console.log("Recalculated Final Billing Payload:", billing);

    // === STEP 3: Save billing into DB (Update, don't overwrite) ===
    order.finalBilling.baseAmount = billing.baseAmount;
    order.finalBilling.gst = billing.gst;
    order.finalBilling.discount = recalculatedDiscount + billing.returnChargeDeduction; 
    order.finalBilling.overtimePenalty = finalOvertimePenalty;
    order.finalBilling.deliveryCharge = billing.deliveryCharge;
    order.finalBilling.totalPayable = Math.max(
      0,
      (billing.baseAmount || 0) + finalOvertimePenalty + (billing.effectiveReturnCharge || 0) + (billing.deliveryCharge || 0) + (billing.deliveryTip || 0) - recalculatedDiscount
    ); 

    // Note: deliveryTip and serviceGST are already in order.finalBilling from step 1

    order.overtimePenalty = finalOvertimePenalty;
    await order.save();

    // If nothing is payable (e.g. ₹0 due), complete directly without Razorpay
    if (billing.totalPayable === 0) {
      order.paymentStatus = "paid";
      order.otp = null;
      if (!order.trialPhaseEnd && order.trialPhaseStart) {
        order.trialPhaseEnd = new Date();
      }
      if (!order.razorpayPaymentId) {
        order.razorpayPaymentId = `zero_due_${Date.now()}`;
      }
      order.orderStatus = acceptedItems.length > 0 ? "completed" : "return_in_progress";
      order.customerDeliveryStatus = "completed";
      order.deliveryRiderStatus = acceptedItems.length > 0 ? "completed" : "returning";

      // Deduct stock for accepted items if customer kept items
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
          console.error("Stock deduction error in 0 totalPayable (non-fatal):", stockErr);
        }
      }

      await order.save();

      // Record offer usage idempotently for any offers applied to this order
      if (order.appliedOffers && order.appliedOffers.length > 0) {
        const orderModelName = order.constructor?.modelName || 'Order';
        for (const offer of order.appliedOffers) {
          if (offer.offerId) {
            recordOfferUsage(userId, offer.offerId, order._id, orderModelName, offer.discountApplied || 0).catch(err =>
              console.error('Offer usage recording error in 0-due finalpayment (non-fatal):', err.message)
            );
          }
        }
      }
      if (acceptedItems.length > 0 && order.deliveryRiderId) {
        try {
          await DeliveryRider.findByIdAndUpdate(order.deliveryRiderId, {
            currentOrderId: null,
            isBusy: false,
            isAvailable: true,
          });
        } catch (e) {
          console.error("Rider free cleanup error (non-fatal):", e);
        }
      }

      // Settle wallets & weekly payouts for rider, merchant, admin
      try {
        const { settleOrder } = await import("../../helperFns/orderSettlement.js");
        settleOrder(order).catch(err => console.error("Settlement failed asynchronously (0 due):", err));
      } catch (settleImportErr) {
        console.error("Failed to import settleOrder (0 due):", settleImportErr);
      }

      const io = getIO();
      emitOrderUpdate(io, orderId, order);

      const cashCollectedPayload = {
        orderId: String(orderId),
        amountCollected: 0,
        hasReturns: acceptedItems.length === 0,
        paymentStatus: 'paid',
        orderStatus: order.orderStatus,
        customerDeliveryStatus: order.customerDeliveryStatus,
      };
      io.to(String(orderId)).emit('cashCollected', cashCollectedPayload);
      if (order._id && String(order._id) !== String(orderId)) {
        io.to(String(order._id)).emit('cashCollected', cashCollectedPayload);
      }

      return res.status(200).json({
        success: true,
        isDeliveryFree: true,
        totalPayable: 0,
        message: "No payment required. Order confirmed.",
        orderId: order._id,
        order,
        breakdown: billing,
      });
    }

    // === STEP 4: Create Razorpay Order ===
    const razorpayOrder = await razorpay.orders.create({
      amount: billing.totalPayable * 100,
      currency: "INR",
      receipt: `final_${orderId.slice(-8)}_${Date.now().toString().slice(-6)}`
    });

    // Store latest Razorpay orderId (final payment)
    order.razorpayOrderId = razorpayOrder.id;
    await order.save();

    await logAuditEvent({
      action: "PAYMENT_INITIATED",
      message: `Final payment of ₹${billing.totalPayable} initiated for order #${order._id.toString().slice(-5).toUpperCase()}`,
      status: "pending",
      orderId: order._id,
      userId,
      merchantId: order.merchantId,
      details: {
        razorpayOrderId: razorpayOrder.id,
        totalPayable: billing.totalPayable,
        breakdown: billing,
      },
      req,
    });

    return res.status(200).json({
      success: true,
      razorpayOrder,
      key_id: process.env.RAZORPAY_KEY_ID,
      amount: billing.totalPayable * 100,
      currency: "INR",
      orderId: order._id,
      contact: order.deliveryLocation.phone,
      name: order.deliveryLocation.name,
      email: req.user.email || "customer@example.com",
      breakdown: billing, // ⬅ clean!
    });

  } catch (error) {
    console.error("Create Final Payment Order Error:", error);
    return res.status(500).json({ message: "Server error", error: error.message });
  }
};

export const verifyFinalPayment = async (req, res) => {
  const session = await mongoose.startSession();
  session.startTransaction();

  try {
    let {
      razorpay_order_id,
      razorpay_payment_id,
      razorpay_signature,
      orderId,
    } = req.body;

    const userId = req.user.userId;

    // Clean orderId just in case it reaches here with quotes
    if (orderId && typeof orderId === 'string') {
      orderId = orderId.replace(/^["']|["']$/g, '').trim();
    }

    // Verify signature
    const sign = razorpay_order_id + "|" + razorpay_payment_id;
    const expectedSign = crypto
      .createHmac("sha256", process.env.RAZORPAY_KEY_SECRET)
      .update(sign)
      .digest("hex");

    if (expectedSign !== razorpay_signature) {
      await logAuditEvent({
        action: "PAYMENT_FAILED",
        message: `Final payment signature verification failed for Razorpay Order ID: ${razorpay_order_id}`,
        status: "failure",
        details: { razorpay_order_id, razorpay_payment_id, razorpay_signature },
        req,
      });
      return res.status(400).json({ success: false, message: "Invalid signature" });
    }

    const order = await Order.findOne({ _id: orderId, userId }).session(session);
    if (!order || order.razorpayOrderId !== razorpay_order_id) {
      await session.abortTransaction();
      session.endSession();
      return res.status(400).json({ message: "Invalid order" });
    }

    if (order.paymentStatus === "paid") {
      await session.abortTransaction();
      session.endSession();
      return res.status(200).json({
        success: true,
        message: "Payment already verified",
        orderId: order._id,
      });
    }

    // === Mark payment done ===
    order.razorpayPaymentId = razorpay_payment_id;
    order.paymentStatus = "paid";
    order.paymentMethod = "online";
    order.otp = null;
    if (!order.trialPhaseEnd && order.trialPhaseStart) {
      order.trialPhaseEnd = new Date();
    }

    const returnedItems = order.items.filter(item => item.status !== 'out_of_stock' && item.tryStatus === 'returned');
    const acceptedItems = order.items.filter(item =>
      item.status !== 'out_of_stock' && (item.tryStatus === 'accepted' || item.tryStatus === 'not-triable')
    );
    const allItemsAccepted = returnedItems.length === 0;

    if (allItemsAccepted) {
      order.orderStatus = "completed";
      order.customerDeliveryStatus = "completed";
      order.deliveryRiderStatus = "completed";
    } else {
      // Partial/full return — rider still needs to go back to merchant
      order.orderStatus = "return_in_progress";
      order.customerDeliveryStatus = "completed";
      order.deliveryRiderStatus = "returning";
    }

    // === Deduct stock ONLY for accepted/kept items ===
    const stockUpdateErrors = [];
    for (const item of acceptedItems) {
      let targetDoc = null;
      if (item.variantId) {
        targetDoc = await ProductFlat.findById(item.variantId);
      }
      if (!targetDoc && item.productId) {
        const docs = await ProductFlat.find({ styleGroupId: item.productId, size: item.size });
        targetDoc = docs.find(d => generateColorVariantId(item.productId.toString(), d.color?.name) === item.variantId?.toString()) || docs[0];
      }
      if (targetDoc) {
        const result = await ProductFlat.updateOne(
          { _id: targetDoc._id },
          { $inc: { stock: -item.quantity, reservedStock: -item.quantity } },
          { session }
        );
        if (result.modifiedCount === 0) {
          stockUpdateErrors.push(item.productId);
        }
      } else {
        stockUpdateErrors.push(item.productId);
      }
    }

    // === Free up the rider if all items accepted (no return trip needed) ===
    if (allItemsAccepted && order.deliveryRiderId) {
      await DeliveryRider.findByIdAndUpdate(order.deliveryRiderId, {
        currentOrderId: null,
        isBusy: false,
        isAvailable: true,
      }, { session });

      try {
        const { setRiderMeta, getRiderMeta } = await import("../../helperFns/deliveryRiderFns.js");
        const meta = await getRiderMeta(order.deliveryRiderId.toString());
        await setRiderMeta(order.deliveryRiderId.toString(), meta?.zoneId || 'global', {
          isBusy: "false",
          assignedOrderId: "",
        });
      } catch (redisErr) {
        console.error("Redis meta cleanup error in verifyFinalPayment (non-fatal):", redisErr);
      }
    }

    await order.save({ session });
    
    await logAuditEvent({
      action: "PAYMENT_SUCCESS",
      message: `Final payment of ₹${order.finalBilling.totalPayable} verified successfully for order #${order._id.toString().slice(-5).toUpperCase()}`,
      status: "success",
      orderId: order._id,
      userId,
      merchantId: order.merchantId,
      details: {
        razorpay_order_id,
        razorpay_payment_id,
        allItemsAccepted,
      },
      req,
    });
    
    await session.commitTransaction();
    session.endSession();

    // Record offer usage idempotently for any offers applied to this order
    if (order.appliedOffers && order.appliedOffers.length > 0) {
      const orderModelName = order.constructor?.modelName || 'Order';
      for (const offer of order.appliedOffers) {
        if (offer.offerId) {
          recordOfferUsage(userId, offer.offerId, order._id, orderModelName, offer.discountApplied || 0).catch(err =>
            console.error('Offer usage recording error in verifyFinalPayment (non-fatal):', err.message)
          );
        }
      }
    }

    // === SETTLE WALLETS FOR MERCHANT, RIDER, ADMIN ===
    // Import dynamically to avoid circular dependencies if any
    const { settleOrder } = await import("../../helperFns/orderSettlement.js");
    // Run settlement asynchronously without passing the session so it doesn't abort the main payment flow
    settleOrder(order).catch(err => {
      console.error("Settlement failed asynchronously:", err);
    });

    const io = getIO();
    emitOrderUpdate(io, orderId, order);

    // 📱 Customer notification: "Payment Confirmed" (selective milestone #3)
    notifyOrderEvent("customer", "payment_confirmed", {
      userId: order.userId,
      orderId: order._id,
    });

    if (allItemsAccepted) {
      // 📱 Customer notification: "Order Complete" (selective milestone #4 — final)
      notifyOrderEvent("customer", "delivery_complete", {
        userId: order.userId,
        orderId: order._id,
      });
    } else if (order.deliveryRiderId) {
      // 📱 Rider notification: "Head back to merchant with returns"
      notifyOrderEvent("rider", "return_started", {
        riderId: order.deliveryRiderId,
        orderId: order._id,
      });
    }

    return res.status(200).json({
      success: true,
      message: allItemsAccepted
        ? "Payment confirmed! Your order is complete."
        : "Payment confirmed. Rider will now return the remaining items.",
      orderId: order._id,
      hasReturnItems: !allItemsAccepted,
      stockWarnings: stockUpdateErrors.length > 0 ? stockUpdateErrors : undefined,
    });
  } catch (error) {
    console.error("Verify Final Payment Error:", error);
    await session.abortTransaction();
    session.endSession();
    return res.status(500).json({ 
      message: "Server error", 
      error: error.message,
      stack: process.env.NODE_ENV === 'development' ? error.stack : undefined 
    });
  }
};

export const verifyFinalPaymentCod = async (req, res) => {
  const session = await mongoose.startSession();
  session.startTransaction();

  try {
    const { orderId, items } = req.body;
    const userId = req.user.userId;

    let cleanOrderId = orderId;
    if (cleanOrderId && typeof cleanOrderId === 'string') {
      cleanOrderId = cleanOrderId.replace(/^["']|["']$/g, '').trim();
    }

    const order = await Order.findOne({ _id: cleanOrderId, userId }).session(session);
    if (!order) {
      await session.abortTransaction();
      session.endSession();
      return res.status(404).json({ message: "Order not found" });
    }

    if (order.paymentStatus === "paid") {
      await session.abortTransaction();
      session.endSession();
      return res.status(200).json({
        success: true,
        message: "Payment already verified",
        orderId: order._id,
      });
    }

    // === STEP 1: Update item tryStatus ===
    for (const payloadItem of items) {
      const orderItem = order.items.id(payloadItem.itemId);
      if (!orderItem || orderItem.status === 'out_of_stock') continue;

      if (payloadItem.tryStatus === "keep" || payloadItem.tryStatus === "accepted") {
        orderItem.tryStatus = "accepted";
        orderItem.returnReason = null;
      } else if (payloadItem.tryStatus === "return" || payloadItem.tryStatus === "returned") {
        orderItem.tryStatus = "returned";
        orderItem.returnReason = (payloadItem.returnReason && payloadItem.returnReason.trim()) ? payloadItem.returnReason.trim() : null;
      }
    }

    const acceptedItems = order.items.filter(
      item => item.status !== 'out_of_stock' && (item.tryStatus === "accepted" || item.tryStatus === "not-triable")
    );

    if (!order.trialPhaseEnd) {
      order.trialPhaseEnd = new Date();
    }

    // === Recalculate Offers ===
    let recalculatedDiscount = 0;
    const acceptedSubtotal = acceptedItems.reduce((sum, item) => sum + (item.price * item.quantity), 0);

    if (order.appliedOffers && order.appliedOffers.length > 0) {
      const seenOfferIds = new Set();
      order.appliedOffers = order.appliedOffers.filter(o => {
        const idStr = o.offerId?.toString();
        if (!idStr) return true;
        if (seenOfferIds.has(idStr)) return false;
        seenOfferIds.add(idStr);
        return true;
      });

      const merchantTotals = buildAcceptedMerchantTotals(order, acceptedItems, acceptedSubtotal);
      
      const cartContext = {
        items: acceptedItems,
        subtotal: acceptedSubtotal,
        merchantTotals,
      };

      for (let i = 0; i < order.appliedOffers.length; i++) {
        const appliedOffer = order.appliedOffers[i];
        try {
          const offerDoc = await Offer.findById(appliedOffer.offerId).lean();
          if (offerDoc) {
            let isStillValid = true;
            // Check thresholds against accepted items subtotal
            if (offerDoc.conditions?.minCartValue > 0 && acceptedSubtotal < offerDoc.conditions.minCartValue) {
              isStillValid = false;
            }
            if (offerDoc.conditions?.minOrderValue > 0 && acceptedSubtotal < offerDoc.conditions.minOrderValue) {
              isStillValid = false;
            }

            if (isStillValid) {
              // Launch Mode: Free delivery, free return, and free waiting remain active when eligible,
              // even if 0 items are accepted/kept.
              order.appliedOffers[i].freeDelivery = Boolean(offerDoc.freeDelivery || offerDoc.type === 'FREE_DELIVERY');
              order.appliedOffers[i].freeReturn = Boolean(offerDoc.freeReturn || offerDoc.freeDelivery || offerDoc.type === 'FREE_DELIVERY');
              order.appliedOffers[i].freeWaiting = Boolean(offerDoc.freeWaiting || offerDoc.freeDelivery || offerDoc.type === 'FREE_DELIVERY');

              if (acceptedSubtotal > 0) {
                const applicableAmount = getApplicableAmount(offerDoc, cartContext);
                if (applicableAmount > 0) {
                  const discount = calculateDiscount(offerDoc, applicableAmount);
                  recalculatedDiscount += discount;
                  order.appliedOffers[i].discountApplied = discount;
                } else {
                  order.appliedOffers[i].discountApplied = 0;
                }
              } else {
                order.appliedOffers[i].discountApplied = 0;
              }
            } else {
              // Threshold not met anymore -> lose offer completely
              order.appliedOffers[i].discountApplied = 0;
              order.appliedOffers[i].freeDelivery = false;
              order.appliedOffers[i].freeReturn = false;
              order.appliedOffers[i].freeWaiting = false;
            }
          }
        } catch (e) {
          console.error('Failed to recalculate offer for final billing (COD):', e);
        }
      }
    }

    // Ensure total recalculated discount never exceeds accepted items subtotal
    recalculatedDiscount = Math.min(recalculatedDiscount, acceptedSubtotal);

    // Free delivery/return applies if an active offer grants it,
    // or if the order originally had 0 base delivery fee
    const hasFreeDeliveryOffer = Boolean(order.appliedOffers?.some(o => o.freeDelivery || o.type === 'FREE_DELIVERY'));
    const isInherentlyFreeDelivery = order.deliveryCharge === 0 || order.originalDeliveryCharge === 0;
    const hasFreeDelivery = hasFreeDeliveryOffer || isInherentlyFreeDelivery;

    const hasFreeReturnOffer = Boolean(hasFreeDeliveryOffer || order.appliedOffers?.some(o => o.freeReturn || o.freeDelivery || o.type === 'FREE_DELIVERY'));
    const isInherentlyFreeReturn = order.returnCharge === 0 || order.originalReturnCharge === 0;
    const hasFreeReturn = hasFreeReturnOffer || isInherentlyFreeReturn;

    const hasFreeWaiting = Boolean(hasFreeDeliveryOffer || order.appliedOffers?.some(o => o.freeWaiting));

    const effectiveDeliveryCharge = hasFreeDelivery ? 0 : (order.originalDeliveryCharge ?? order.deliveryCharge ?? 60);
    const effectiveReturnCharge = hasFreeReturn ? 0 : (order.originalReturnCharge ?? order.returnCharge ?? 40);

    const billing = calculateFinalBilling({
      orderItems: order.items,
      deliveryCharge: effectiveDeliveryCharge,
      returnCharge: effectiveReturnCharge,
      deliveryTip: order.finalBilling?.deliveryTip || 0,
      trialPhaseStart: order.trialPhaseStart,
      trialPhaseEnd: order.trialPhaseEnd,
      discountToApply: recalculatedDiscount,
      freeWaiting: hasFreeWaiting,
      freeDelivery: hasFreeDelivery,
      freeReturn: hasFreeReturn,
    });

    // Enforce 1000 limit for kept items cash payment
    if (billing.totalPayable > 1000) {
      await logAuditEvent({
        action: "PAYMENT_FAILED",
        message: `COD payment rejected: billing total ₹${billing.totalPayable} exceeds ₹1000 limit for order #${order._id.toString().slice(-5).toUpperCase()}`,
        status: "failure",
        orderId: order._id,
        userId,
        merchantId: order.merchantId,
        details: { totalPayable: billing.totalPayable },
        req,
      });
      await session.abortTransaction();
      session.endSession();
      return res.status(400).json({
        success: false,
        message: "Liquid cash is not available for amounts greater than ₹1000. Only online payment is allowed."
      });
    }

    order.finalBilling.baseAmount = billing.baseAmount;
    order.finalBilling.gst = billing.gst;
    order.finalBilling.discount = recalculatedDiscount + billing.returnChargeDeduction;
    order.finalBilling.totalPayable = billing.totalPayable;
    order.overtimePenalty = billing.overtimePenalty;

    const returnedItems = order.items.filter(item => item.status !== 'out_of_stock' && item.tryStatus === 'returned');
    const allItemsAccepted = returnedItems.length === 0;

    // If total payable is 0 (fully free / discounted), complete immediately
    if (billing.totalPayable === 0) {
      order.paymentStatus = "paid";
      order.otp = null;
      if (!order.trialPhaseEnd && order.trialPhaseStart) {
        order.trialPhaseEnd = new Date();
      }
      order.razorpayPaymentId = `cod_free_${Date.now()}`;
      if (allItemsAccepted) {
        order.orderStatus = "completed";
        order.customerDeliveryStatus = "completed";
        order.deliveryRiderStatus = "completed";
      } else {
        order.orderStatus = "return_in_progress";
        order.customerDeliveryStatus = "completed";
        order.deliveryRiderStatus = "returning";
      }

      // Deduct stock for accepted items
      const stockUpdateErrors = [];
      for (const item of acceptedItems) {
        let targetDoc = null;
        if (item.variantId) {
          targetDoc = await ProductFlat.findById(item.variantId);
        }
        if (!targetDoc && item.productId) {
          const docs = await ProductFlat.find({ styleGroupId: item.productId, size: item.size });
          targetDoc = docs.find(d => generateColorVariantId(item.productId.toString(), d.color?.name) === item.variantId?.toString()) || docs[0];
        }
        if (targetDoc) {
          const result = await ProductFlat.updateOne(
            { _id: targetDoc._id },
            { $inc: { stock: -item.quantity, reservedStock: -item.quantity } },
            { session }
          );
          if (result.modifiedCount === 0) {
            stockUpdateErrors.push(item.productId);
          }
        } else {
          stockUpdateErrors.push(item.productId);
        }
      }

      // Free up rider if all accepted
      if (allItemsAccepted && order.deliveryRiderId) {
        await DeliveryRider.findByIdAndUpdate(order.deliveryRiderId, {
          currentOrderId: null,
          isBusy: false,
          isAvailable: true,
        }, { session });

        try {
          const { setRiderMeta, getRiderMeta } = await import("../../helperFns/deliveryRiderFns.js");
          const meta = await getRiderMeta(order.deliveryRiderId.toString());
          await setRiderMeta(order.deliveryRiderId.toString(), meta?.zoneId || 'global', {
            isBusy: "false",
            assignedOrderId: "",
          });
        } catch (redisErr) {
          console.error("Redis meta cleanup error in verifyFinalPaymentCod (non-fatal):", redisErr);
        }
      }

      await order.save({ session });
      await session.commitTransaction();
      session.endSession();

      const { settleOrder } = await import("../../helperFns/orderSettlement.js");
      settleOrder(order).catch(err => console.error("Settlement failed asynchronously (COD 0 due):", err));

      const io = getIO();
      emitOrderUpdate(io, order._id.toString(), order);

      const cashCollectedPayload = {
        orderId: order._id.toString(),
        amountCollected: 0,
        hasReturns: !allItemsAccepted,
        paymentStatus: 'paid',
        orderStatus: order.orderStatus,
        customerDeliveryStatus: order.customerDeliveryStatus,
      };
      io.to(order._id.toString()).emit('cashCollected', cashCollectedPayload);

      return res.status(200).json({
        success: true,
        message: "Order completed (₹0 due).",
        orderId: order._id,
        order,
        paymentStatus: "paid",
        hasReturnItems: !allItemsAccepted,
      });
    }

    // 2-WAY HANDSHAKE: When amount > 0, customer selects COD but paymentStatus remains pending
    // until rider explicitly confirms cash/UPI receipt on rider app.
    order.paymentMethod = "cod";
    order.paymentStatus = "pending";
    order.orderStatus = "selection_made";
    order.customerDeliveryStatus = "in_progress";
    order.deliveryRiderStatus = "collecting_cash";

    await order.save({ session });
    
    await logAuditEvent({
      action: "COD_SELECTION_SUBMITTED",
      message: `COD chosen for ₹${order.finalBilling.totalPayable}. Awaiting rider cash confirmation for order #${order._id.toString().slice(-5).toUpperCase()}`,
      status: "pending",
      orderId: order._id,
      userId,
      merchantId: order.merchantId,
      details: {
        paymentMethod: "COD",
        totalPayable: order.finalBilling.totalPayable,
        allItemsAccepted,
      },
      req,
    });
    
    await session.commitTransaction();
    session.endSession();

    const io = getIO();
    emitOrderUpdate(io, order._id.toString(), order);

    if (order.deliveryRiderId) {
      notifyOrderEvent("rider", "cash_collection_requested", {
        riderId: order.deliveryRiderId,
        orderId: order._id,
        amountToCollect: order.finalBilling.totalPayable,
      });
    }

    return res.status(200).json({
      success: true,
      message: "Selection confirmed. Please hand over the cash or scan delivery partner's UPI QR.",
      orderId: order._id,
      order,
      paymentStatus: "pending",
      totalPayable: order.finalBilling.totalPayable,
      hasReturnItems: !allItemsAccepted,
    });

  } catch (error) {
    console.error("Verify Final Payment COD Error:", error);
    await session.abortTransaction();
    session.endSession();
    return res.status(500).json({ message: "Server error", error: error.message });
  }
};

export const cancelOrder = async (req, res) => {
  try {
    const { orderId } = req.params;
    const userId = req.user.userId;

    const order = await Order.findById(orderId);

    if (!order) {
      return res.status(404).json({ message: "Order not found" });
    }

    // Ownership check
    if (order.userId.toString() !== userId.toString()) {
      return res.status(403).json({ message: "Forbidden: You do not own this order" });
    }

    // Customer cancellation rules:
    // 1. Always allowed when orderStatus === 'placed'
    // 2. Allowed in 'accepted' or 'packed' if merchant marked an item out-of-stock (before rider pickup)
    const isPartialFulfillment = Boolean(order.hasUnavailableItems || order.customerCancellationAllowed);
    const canCancelPrePickup = ['placed', 'accepted', 'packed'].includes(order.orderStatus) && order.deliveryRiderStatus !== 'picked_up';

    if (order.orderStatus !== "placed") {
      if (!isPartialFulfillment) {
        return res.status(400).json({ message: `Cannot cancel order in ${order.orderStatus} state` });
      }
      if (!canCancelPrePickup || order.orderStatus === 'in_transit') {
        return res.status(400).json({
          message: "Order has already been picked up by rider and is on the way. You can return any unwanted items during your doorstep trial."
        });
      }
    }

    const result = await cancelAndCleanupOrder({
      orderId,
      cancelledBy: 'user',
      reason: req.body.reason || 'Cancelled by user',
      action: 'cancelled',
      req,
    });

    if (!result.success) {
      return res.status(result.statusCode || 400).json({ message: result.error });
    }

    return res.status(200).json({
      success: true,
      message: result.message || "Order cancelled successfully, upfront fee refunded to wallet",
      order: result.order,
      refundAmount: result.refundAmount,
    });

  } catch (error) {
    console.error("Cancel Order Error:", error);
    return res.status(500).json({ message: "Server error" });
  }
};

export const reportUnresponsiveRider = async (req, res) => {
  try {
    const { orderId } = req.params;
    const userId = req.user?.userId || req.user?._id || req.userId;

    const order = await Order.findOne({ _id: orderId, userId });

    if (!order) {
      return res.status(404).json({ success: false, message: "Order not found" });
    }

    if (!order.deliveryRiderId) {
      return res.status(400).json({ success: false, message: "No rider assigned to this order" });
    }

    if (order.riderUnresponsiveReport?.status === 'pending') {
      return res.status(400).json({ success: false, message: "You have already reported the rider. An admin is reviewing it." });
    }

    order.riderUnresponsiveReport = {
      reportedBy: 'user',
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
