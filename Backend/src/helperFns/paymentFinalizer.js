/**
 * One way in for "the upfront payment for a Try & Buy / warehouse order succeeded".
 *
 * Called by every path that can learn about the payment: the app's verifyPayment, the Razorpay
 * webhook, the payment-status reconcile, and the abandoned-order sweep. They race, so the state change
 * is a single atomic claim (findOneAndUpdate on paymentStatus) and everything after it runs once.
 */
import Order from "../models/order.model.js";
import CourierOrder from "../models/courierOrder.model.js";
import Cart from "../models/cart.model.js";
import CourierCart from "../models/courierCart.model.js";
import DeliveryRider from "../models/deliveryRider.model.js";
import ProductFlat from "../models/productFlat.model.js";
import razorpay from "../config/RazorPay.js";
import { getIO } from "../config/socket.js";
import { emitOrderUpdate } from "../sockets/order.socket.js";
import { notifyMerchant } from "../sockets/merchant.socket.js";
import { notifyWarehouse } from "../sockets/warehouseOrder.socket.js";
import { notifyOrderEvent } from "./notificationHelper.js";
import { sendOrderAlertToWhatsApp } from "../services/whatsapp.service.js";
import { sendOrderAlertToTelegram } from "../services/telegramBot.service.js";
import { logAuditEvent } from "../utils/auditLogger.js";
import { generateColorVariantId } from "../utils/variantAdapter.js";
import { recordOfferUsage, clearConsumedCartOffersAfterOrder } from "../services/offerEngine.js";

import {
  SWEEP_REASON,
  pickCapturedPayment,
  describeFailure,
  isFinalOrderPayment,
  formatPaymentStatusResponse,
} from "./paymentHelpers.js";
export {
  SWEEP_REASON,
  pickCapturedPayment,
  describeFailure,
  isFinalOrderPayment,
  formatPaymentStatusResponse,
};

const isWarehouse = (o) => o.fulfillmentSource === "warehouse" || Boolean(o.warehouseId);

async function clearOrderItemsFromCart(order) {
  const cart = await Cart.findOne({ userId: order.userId });
  if (!cart) return;
  const wh = isWarehouse(order);
  const orderMerchantId = order.merchantId?.toString();
  const orderWarehouseId = order.warehouseId?.toString();
  const matches = (i) =>
    wh
      ? i.source === "warehouse" && (!orderWarehouseId || !i.warehouseId || i.warehouseId.toString() === orderWarehouseId)
      : i.source !== "warehouse" && i.merchantId?.toString() === orderMerchantId;
  const ids = cart.items.filter(matches).map((i) => i._id);
  if (!ids.length) return;
  await Cart.updateOne(
    { userId: order.userId },
    { $pull: { items: { _id: { $in: ids } } } }
  );
  await clearConsumedCartOffersAfterOrder({ CartModel: Cart, userId: order.userId });
}

/**
 * @returns {{ finalized: boolean, order: object|null, reason?: string }}
 *   finalized=false with reason 'already_processed' is success (someone else got there first).
 */
export async function finalizeUpfrontPayment({ orderId, paymentId, source }) {
  // An order cancelled only by our abandoned-checkout sweep is revived when the money turns up late;
  // any other cancellation is not (that payment needs a manual refund).
  const prior = await Order.findOneAndUpdate(
    {
      _id: orderId,
      paymentStatus: { $in: ["pending", "failed"] },
      $or: [{ orderStatus: "pending" }, { orderStatus: "cancelled", reason: SWEEP_REASON }],
    },
    {
      $set: { paymentStatus: "delivery_fee_paid", orderStatus: "placed", razorpayPaymentId: paymentId, reason: null },
      $unset: { paymentFailure: 1 },
    },
    { new: false }
  );

  if (!prior) {
    const existing = await Order.findById(orderId);
    if (existing && ["pending", "failed"].includes(existing.paymentStatus) && existing.orderStatus === "cancelled") {
      await logAuditEvent({
        action: "PAYMENT_ON_CANCELLED_ORDER",
        message: `Payment ${paymentId} captured for cancelled order #${existing._id.toString().slice(-5).toUpperCase()} — needs a manual refund`,
        status: "failure",
        orderId: existing._id,
        userId: existing.userId,
        details: { paymentId, source },
      });
      return { finalized: false, order: existing, reason: "cancelled" };
    }
    return { finalized: false, order: existing, reason: "already_processed" };
  }

  const order = await Order.findById(orderId);

  // The sweep released this order's stock when it cancelled it; take it back.
  if (prior.orderStatus === "cancelled") {
    for (const item of order.items || []) {
      if (item.variantId) {
        await ProductFlat.updateOne({ _id: item.variantId }, { $inc: { reservedStock: item.quantity || 1 } }).catch(() => {});
      }
    }
  }

  const wh = isWarehouse(order);
  if (order.appliedOffers?.length) {
    const orderModelName = order.constructor?.modelName || "Order";
    for (const offer of order.appliedOffers) {
      if (offer.offerId) {
        try {
          await recordOfferUsage(order.userId, offer.offerId, order._id, orderModelName, offer.discountApplied || 0);
        } catch (e) {
          console.error("[finalizeUpfrontPayment] offer usage failed:", e.message);
        }
      }
    }
  }
  await clearOrderItemsFromCart(order).catch((e) => console.error("[finalizePayment] cart clear failed:", e.message));

  try {
    const io = getIO();
    const plain = order.toObject();
    if (wh) notifyWarehouse(io, order.warehouseId, plain);
    else notifyMerchant(io, order.merchantId, plain);
  } catch (e) {
    console.error("[finalizePayment] socket notify failed:", e.message);
  }
  notifyOrderEvent("customer", "order_placed", { userId: order.userId, orderId: order._id });
  sendOrderAlertToWhatsApp({ orderDoc: order, orderType: wh ? "warehouse" : "try_and_buy" }).catch((e) =>
    console.error("[WhatsApp Alert] finalizePayment:", e.message)
  );
  sendOrderAlertToTelegram({ orderDoc: order, orderType: wh ? "warehouse" : "try_and_buy" }).catch((e) =>
    console.error("[Telegram Alert] finalizePayment:", e.message)
  );

  if (wh && order.deliveryCharge > 0) {
    try {
      const { recordTransaction } = await import("./transactionHelper.js");
      await recordTransaction({
        amount: order.deliveryCharge, type: "credit", category: "customer_payment", source: "system_razorpay",
        status: "completed", paymentMethod: "razorpay", referenceNumber: paymentId || null,
        recipientType: "user", recipientId: order.userId,
        recipientDetails: { name: order.deliveryLocation?.name || "", phone: order.deliveryLocation?.phone || "" },
        orderId: order._id, orderModel: "Order",
        notes: `Customer payment collected for Warehouse Order #${order._id.toString().slice(-6).toUpperCase()} (try_and_buy)`,
      });
    } catch (e) {
      console.warn("[finalizePayment] ledger entry failed:", e.message);
    }
  }

  await logAuditEvent({
    action: "PAYMENT_SUCCESS",
    message: `Upfront payment confirmed (${source}) for order #${order._id.toString().slice(-5).toUpperCase()}. Razorpay Payment ID: ${paymentId}`,
    status: "success",
    orderId: order._id,
    userId: order.userId,
    merchantId: order.merchantId || order.sourceMerchantId || order.warehouseId,
    details: { paymentId, source, revivedFromSweep: prior.orderStatus === "cancelled" },
  });

  return { finalized: true, order };
}

async function deductProductFlatStock(items = [], { deductReserved = false } = {}) {
  const stockUpdateErrors = [];
  for (const item of items) {
    let targetDoc = null;
    if (item.variantId) {
      targetDoc = await ProductFlat.findById(item.variantId);
    }
    if (!targetDoc && item.productId) {
      const docs = await ProductFlat.find({ styleGroupId: item.productId, size: item.size });
      targetDoc =
        docs.find(
          (d) =>
            d._id?.toString() === item.variantId?.toString() ||
            (d.color?.name && generateColorVariantId(item.productId.toString(), d.color.name) === item.variantId?.toString())
        ) || docs[0];
    }
    if (targetDoc) {
      const qty = item.quantity || 1;
      const inc = deductReserved ? { stock: -qty, reservedStock: -qty } : { stock: -qty };
      const result = await ProductFlat.updateOne({ _id: targetDoc._id }, { $inc: inc });
      if (result.modifiedCount === 0 && item.productId) {
        stockUpdateErrors.push(item.productId);
      }
    } else if (item.productId) {
      stockUpdateErrors.push(item.productId);
    }
  }
  return stockUpdateErrors;
}

async function clearCourierItemsFromCart(userId, merchantIds = [], warehouseIds = []) {
  const cart = await CourierCart.findOne({ userId });
  if (!cart || !cart.items?.length) return;
  const merchantSet = new Set(merchantIds.map(String));
  const warehouseSet = new Set(warehouseIds.map(String));
  const matches = (i) =>
    i.source === "warehouse"
      ? warehouseSet.size > 0 && (!i.warehouseId || warehouseSet.has(i.warehouseId.toString()))
      : i.merchantId && merchantSet.has(i.merchantId.toString());
  const ids = cart.items.filter(matches).map((i) => i._id);
  if (!ids.length) return;
  await CourierCart.updateOne(
    { userId },
    { $pull: { items: { _id: { $in: ids } } } }
  );
  await clearConsumedCartOffersAfterOrder({ CartModel: CourierCart, userId });
}

/**
 * One way in for "courier order payment succeeded" (handles multi-merchant carts sharing one razorpayOrderId,
 * as well as single-merchant and warehouse courier orders).
 */
export async function finalizeCourierPayment({ razorpayOrderId, paymentId, userId = null, source = "client_verify" }) {
  const filter = userId ? { razorpayOrderId, userId } : { razorpayOrderId };
  const candidates = await CourierOrder.find(filter)
    .select("_id fulfillmentSource warehouseId orderStatus paymentStatus")
    .lean();

  if (!candidates.length) {
    return { finalized: false, orders: [], reason: "not_found" };
  }

  const claimedOrders = [];
  const untouchedOrders = [];
  const cancelledOrders = [];

  for (const cand of candidates) {
    const targetOrderStatus = isWarehouse(cand) ? "placed" : "confirmed";
    const claimed = await CourierOrder.findOneAndUpdate(
      {
        _id: cand._id,
        paymentStatus: { $in: ["pending", "failed"] },
        orderStatus: { $ne: "cancelled" },
      },
      {
        $set: { paymentStatus: "paid", orderStatus: targetOrderStatus, razorpayPaymentId: paymentId },
        $unset: { paymentFailure: 1 },
      },
      { new: true }
    );

    if (claimed) {
      claimedOrders.push(claimed);
      continue;
    }

    const existing = await CourierOrder.findById(cand._id);
    if (existing && ["pending", "failed"].includes(existing.paymentStatus) && existing.orderStatus === "cancelled") {
      cancelledOrders.push(existing);
      await logAuditEvent({
        action: "PAYMENT_ON_CANCELLED_ORDER",
        message: `Payment ${paymentId} captured for cancelled courier order #${existing._id.toString().slice(-5).toUpperCase()} — needs a manual refund`,
        status: "failure",
        courierOrderId: existing._id,
        userId: existing.userId,
        details: { razorpayOrderId, paymentId, source },
      });
    } else if (existing) {
      untouchedOrders.push(existing);
    }
  }

  if (claimedOrders.length === 0) {
    return {
      finalized: false,
      orders: [...cancelledOrders, ...untouchedOrders],
      reason: cancelledOrders.length > 0 ? "cancelled" : "already_processed",
    };
  }

  const merchantIdsToClear = [];
  const warehouseIdsToClear = [];

  for (const order of claimedOrders) {
    const wh = isWarehouse(order);
    await deductProductFlatStock(order.items, { deductReserved: wh }).catch((e) =>
      console.error("[finalizeCourierPayment] stock deduction failed:", e.message)
    );
    if (wh && order.warehouseId) {
      warehouseIdsToClear.push(order.warehouseId.toString());
    } else if (order.merchantId) {
      merchantIdsToClear.push(order.merchantId.toString());
    }
  }

  // Record offer usage once per offer across this checkout batch before clearing cart offers
  // so exhausted per-user coupons are detected and removed from remaining cart items.
  const primaryOrder = claimedOrders[0];
  const uniqueOffers = new Map();
  for (const order of claimedOrders) {
    for (const offer of order.appliedOffers || []) {
      if (!offer?.offerId) continue;
      const key = offer.offerId.toString();
      const prev = uniqueOffers.get(key);
      uniqueOffers.set(key, {
        offerId: offer.offerId,
        discountApplied: (prev?.discountApplied || 0) + (offer.discountApplied || 0),
      });
    }
  }
  for (const entry of uniqueOffers.values()) {
    try {
      await recordOfferUsage(primaryOrder.userId, entry.offerId, primaryOrder._id, "CourierOrder", entry.discountApplied);
    } catch (e) {
      console.error("[finalizeCourierPayment] offer usage failed:", e.message);
    }
  }

  await clearCourierItemsFromCart(primaryOrder.userId, merchantIdsToClear, warehouseIdsToClear).catch((e) =>
    console.error("[finalizeCourierPayment] cart clear failed:", e.message)
  );

  for (const order of claimedOrders) {
    const wh = isWarehouse(order);
    try {
      const io = getIO();
      const plain = order.toObject ? order.toObject() : order;
      if (wh) notifyWarehouse(io, order.warehouseId, plain);
      else notifyMerchant(io, order.merchantId, plain);
    } catch (e) {
      console.error("[finalizeCourierPayment] socket notify failed:", e.message);
    }

    sendOrderAlertToWhatsApp({ orderDoc: order, orderType: wh ? "warehouse_courier" : "courier" }).catch((e) =>
      console.error("[WhatsApp Alert] finalizeCourierPayment:", e.message)
    );
    sendOrderAlertToTelegram({ orderDoc: order, orderType: wh ? "warehouse_courier" : "courier" }).catch((e) =>
      console.error("[Telegram Alert] finalizeCourierPayment:", e.message)
    );

    if (!wh) {
      import("./invoiceHelper.js")
        .then(({ sendOrderInvoiceEmail }) => sendOrderInvoiceEmail(order, { orderType: "courier" }))
        .catch((e) => console.error("[Invoice] finalizeCourierPayment email error:", e.message));
    }

    const paymentAmount = order.totalPayable ?? order.finalBilling?.totalPayable ?? order.totalAmount ?? 0;
    if (paymentAmount > 0) {
      try {
        const { recordTransaction } = await import("./transactionHelper.js");
        await recordTransaction({
          amount: paymentAmount,
          type: "credit",
          category: "customer_payment",
          source: "system_razorpay",
          status: "completed",
          paymentMethod: "razorpay",
          referenceNumber: paymentId || null,
          recipientType: "user",
          recipientId: order.userId,
          recipientDetails: {
            name: order.deliveryLocation?.name || "",
            phone: order.deliveryLocation?.phone || "",
          },
          orderId: order._id,
          orderModel: "CourierOrder",
          courierOrderId: order._id,
          notes: wh
            ? `Customer payment collected for Warehouse Order #${order._id.toString().slice(-6).toUpperCase()} (courier)`
            : `Customer payment collected for Courier Order #${order._id.toString().slice(-6).toUpperCase()}`,
        });
      } catch (e) {
        console.warn("[finalizeCourierPayment] ledger entry failed:", e.message);
      }
    }

    await logAuditEvent({
      action: "COURIER_PAYMENT_SUCCESS",
      message: `Courier order payment confirmed (${source}) for order #${order._id.toString().slice(-5).toUpperCase()}. Razorpay Payment ID: ${paymentId}`,
      status: "success",
      courierOrderId: order._id,
      userId: order.userId,
      merchantId: order.merchantId,
      details: { razorpayOrderId, paymentId, source },
    });
  }

  return {
    finalized: true,
    orders: [...claimedOrders, ...untouchedOrders, ...cancelledOrders],
  };
}

/**
 * One way in for "Try & Buy post-trial final online payment succeeded".
 */
export async function finalizeFinalPayment({ orderId, paymentId, source = "client_verify" }) {
  const claimed = await Order.findOneAndUpdate(
    {
      _id: orderId,
      paymentStatus: "delivery_fee_paid",
      orderStatus: { $ne: "cancelled" },
    },
    {
      $set: {
        paymentStatus: "paid",
        paymentMethod: "online",
        razorpayPaymentId: paymentId,
        otp: null,
      },
      $unset: { paymentFailure: 1 },
    },
    { new: true }
  );

  if (!claimed) {
    const existing = await Order.findById(orderId);
    if (existing && existing.orderStatus === "cancelled" && existing.paymentStatus !== "paid") {
      await logAuditEvent({
        action: "PAYMENT_ON_CANCELLED_ORDER",
        message: `Final payment ${paymentId} captured for cancelled order #${existing._id.toString().slice(-5).toUpperCase()} — needs a manual refund`,
        status: "failure",
        orderId: existing._id,
        userId: existing.userId,
        details: { paymentId, source },
      });
      return { finalized: false, order: existing, reason: "cancelled" };
    }
    return { finalized: false, order: existing, reason: "already_processed" };
  }

  if (!claimed.trialPhaseEnd && claimed.trialPhaseStart) {
    claimed.trialPhaseEnd = new Date();
  }

  const returnedItems = (claimed.items || []).filter(
    (item) => item.status !== "out_of_stock" && item.tryStatus === "returned"
  );
  const acceptedItems = (claimed.items || []).filter(
    (item) => item.status !== "out_of_stock" && (item.tryStatus === "accepted" || item.tryStatus === "not-triable")
  );
  const allItemsAccepted = returnedItems.length === 0;

  if (allItemsAccepted) {
    claimed.orderStatus = "completed";
    claimed.customerDeliveryStatus = "completed";
    claimed.deliveryRiderStatus = "completed";
  } else {
    claimed.orderStatus = "return_in_progress";
    claimed.customerDeliveryStatus = "completed";
    claimed.deliveryRiderStatus = "returning";
  }

  const stockWarnings = await deductProductFlatStock(acceptedItems, { deductReserved: true });

  if (allItemsAccepted && claimed.deliveryRiderId) {
    await DeliveryRider.findByIdAndUpdate(claimed.deliveryRiderId, {
      currentOrderId: null,
      isBusy: false,
      isAvailable: true,
    });
    try {
      const { setRiderMeta, getRiderMeta } = await import("./deliveryRiderFns.js");
      const meta = await getRiderMeta(claimed.deliveryRiderId.toString());
      await setRiderMeta(claimed.deliveryRiderId.toString(), meta?.zoneId || "global", {
        isBusy: "false",
        assignedOrderId: "",
      });
    } catch (redisErr) {
      console.error("[finalizeFinalPayment] Redis meta cleanup error (non-fatal):", redisErr);
    }
  }

  await claimed.save();

  if (claimed.appliedOffers?.length) {
    const orderModelName = claimed.constructor?.modelName || "Order";
    for (const offer of claimed.appliedOffers) {
      if (offer.offerId) {
        recordOfferUsage(claimed.userId, offer.offerId, claimed._id, orderModelName, offer.discountApplied || 0).catch(
          (err) => console.error("[finalizeFinalPayment] Offer usage recording error (non-fatal):", err.message)
        );
      }
    }
  }

  try {
    const { settleOrder } = await import("./orderSettlement.js");
    settleOrder(claimed).catch((err) => console.error("[finalizeFinalPayment] Settlement failed:", err));
  } catch (err) {
    console.error("[finalizeFinalPayment] Failed to import settleOrder:", err);
  }

  try {
    const io = getIO();
    emitOrderUpdate(io, String(claimed._id), claimed);
  } catch (e) {
    console.error("[finalizeFinalPayment] socket emit failed:", e.message);
  }

  notifyOrderEvent("customer", "payment_confirmed", {
    userId: claimed.userId,
    orderId: claimed._id,
  });

  if (allItemsAccepted) {
    notifyOrderEvent("customer", "delivery_complete", {
      userId: claimed.userId,
      orderId: claimed._id,
    });
  } else if (claimed.deliveryRiderId) {
    notifyOrderEvent("rider", "return_started", {
      riderId: claimed.deliveryRiderId,
      orderId: claimed._id,
    });
  }

  await logAuditEvent({
    action: "PAYMENT_SUCCESS",
    message: `Final payment of ₹${claimed.finalBilling?.totalPayable || 0} confirmed (${source}) for order #${claimed._id.toString().slice(-5).toUpperCase()}`,
    status: "success",
    orderId: claimed._id,
    userId: claimed.userId,
    merchantId: claimed.merchantId,
    details: {
      razorpay_order_id: claimed.razorpayOrderId,
      razorpay_payment_id: paymentId,
      isFinalPayment: true,
      allItemsAccepted,
      source,
    },
  });

  return { finalized: true, order: claimed, allItemsAccepted, stockWarnings };
}

/**
 * Ask Razorpay whether the order has a captured payment, and finalize if so.
 * Used when the app is back from the payment screen but neither verify nor the webhook has landed.
 * Returns null when Razorpay could not be reached (callers must not treat that as "unpaid").
 */
export async function reconcileWithRazorpay(order, source = "reconcile", kind = "upfront") {
  if (!order?.razorpayOrderId || process.env.MOCK_PAYMENTS === "true") return { finalized: false, reason: "skipped" };
  let res;
  try {
    res = await razorpay.orders.fetchPayments(order.razorpayOrderId);
  } catch (e) {
    console.warn(`[reconcile] Razorpay lookup failed for ${order.razorpayOrderId}:`, e?.error?.description || e.message);
    return null;
  }
  const paid = pickCapturedPayment(res?.items);
  if (!paid) return { finalized: false, reason: "not_captured" };
  if (kind === "courier") {
    return finalizeCourierPayment({ razorpayOrderId: order.razorpayOrderId, paymentId: paid.id, source });
  }
  if (kind === "final") {
    return finalizeFinalPayment({ orderId: order._id, paymentId: paid.id, source });
  }
  return finalizeUpfrontPayment({ orderId: order._id, paymentId: paid.id, source });
}
