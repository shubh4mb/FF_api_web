/**
 * One way in for "the upfront payment for a Try & Buy / warehouse order succeeded".
 *
 * Called by every path that can learn about the payment: the app's verifyPayment, the Razorpay
 * webhook, the payment-status reconcile, and the abandoned-order sweep. They race, so the state change
 * is a single atomic claim (findOneAndUpdate on paymentStatus) and everything after it runs once.
 */
import Order from "../models/order.model.js";
import Cart from "../models/cart.model.js";
import ProductFlat from "../models/productFlat.model.js";
import razorpay from "../config/RazorPay.js";
import { getIO } from "../config/socket.js";
import { notifyMerchant } from "../sockets/merchant.socket.js";
import { notifyWarehouse } from "../sockets/warehouseOrder.socket.js";
import { notifyOrderEvent } from "./notificationHelper.js";
import { sendOrderAlertToWhatsApp } from "../services/whatsapp.service.js";
import { logAuditEvent } from "../utils/auditLogger.js";

import { SWEEP_REASON, pickCapturedPayment, describeFailure } from "./paymentHelpers.js";
export { SWEEP_REASON, pickCapturedPayment, describeFailure };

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
  const emptied = cart.items.every(matches);
  await Cart.updateOne(
    { userId: order.userId },
    { $pull: { items: { _id: { $in: ids } } }, ...(emptied ? { $set: { couponCode: null, selectedOffers: [] } } : {}) }
  );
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

/**
 * Ask Razorpay whether the order has a captured payment, and finalize if so.
 * Used when the app is back from the payment screen but neither verify nor the webhook has landed.
 * Returns null when Razorpay could not be reached (callers must not treat that as "unpaid").
 */
export async function reconcileWithRazorpay(order, source = "reconcile") {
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
  return finalizeUpfrontPayment({ orderId: order._id, paymentId: paid.id, source });
}
