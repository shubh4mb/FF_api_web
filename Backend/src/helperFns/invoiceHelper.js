import mongoose from "mongoose";
import User from "../models/user.model.js";
import { generateCustomerInvoicePDF } from "../utils/pdfGenerator.js";
import { sendCustomerInvoiceEmail } from "../services/mail.service.js";

/**
 * Formats a Date into an IST display string (e.g., "03 Dec 2026, 03:05 PM IST").
 * @param {Date|string|number} dateInput
 * @returns {string}
 */
export function formatISTDateTime(dateInput) {
  const date = dateInput ? new Date(dateInput) : new Date();
  if (Number.isNaN(date.getTime())) return "N/A";
  const formatted = new Intl.DateTimeFormat("en-IN", {
    timeZone: "Asia/Kolkata",
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
  }).format(date);
  return `${formatted} IST`;
}

/**
 * Formats a deliveryLocation subdocument into a single readable address string.
 * @param {Object} loc
 * @returns {string}
 */
export function formatDeliveryAddress(loc) {
  if (!loc) return "";
  const parts = [
    loc.addressLine1,
    loc.addressLine2,
    loc.landmark ? `Near ${loc.landmark}` : null,
    loc.area,
    loc.city,
    loc.state,
    loc.pincode,
  ]
    .map((p) => (typeof p === "string" ? p.trim() : ""))
    .filter(Boolean);
  return parts.join(", ");
}

/**
 * Builds a normalized, pure invoice data object from a Try & Buy Order or CourierOrder.
 * Keeps only kept/accepted items for Try & Buy orders; all items for Courier orders.
 * All monetary amounts are integer rupees.
 *
 * @param {Object} order - Order or CourierOrder document / plain object
 * @param {Object|null} [user] - Optional User document / plain object
 * @param {Object} [options]
 * @param {'try_and_buy'|'courier'} [options.orderType]
 * @returns {Object}
 */
export function buildCustomerInvoiceData(order, user = null, options = {}) {
  if (!order) {
    throw new Error("Order is required to build invoice data");
  }

  const orderId = (order._id || order.id || "").toString();
  const shortId = orderId.slice(-8).toUpperCase() || "ORDER";

  // Detect orderType: CourierOrder has no finalBilling subdoc and no tryStatus on items
  const inferredType =
    options.orderType ||
    (order.finalBilling && typeof order.finalBilling === "object"
      ? "try_and_buy"
      : "courier");

  const isTryAndBuy = inferredType === "try_and_buy";
  const rawItems = Array.isArray(order.items) ? order.items : [];

  // For Try & Buy, only billable (kept / non-triable) items appear as purchased line items
  const billableItems = isTryAndBuy
    ? rawItems.filter(
        (item) =>
          item.status !== "out_of_stock" &&
          (item.tryStatus === "accepted" ||
            item.tryStatus === "keep" ||
            item.tryStatus === "not-triable")
      )
    : rawItems;

  const lineItems = billableItems.map((item) => {
    const qty = Math.max(1, Number(item.quantity) || 1);
    const unitPrice = Math.round(Number(item.price) || 0);
    return {
      name: item.name || "Item",
      size: item.size || null,
      quantity: qty,
      unitPrice,
      lineTotal: unitPrice * qty,
    };
  });

  const computedItemsSubtotal = lineItems.reduce((sum, i) => sum + i.lineTotal, 0);

  let itemsSubtotal = computedItemsSubtotal;
  let deliveryCharge = 0;
  let returnCharge = 0;
  let overtimePenalty = 0;
  let deliveryTip = 0;
  let gst = 0;
  let serviceGST = 0;
  let discount = 0;
  let totalPayable = 0;

  if (isTryAndBuy) {
    const fb = order.finalBilling || {};
    itemsSubtotal =
      typeof fb.baseAmount === "number" ? Math.round(fb.baseAmount) : computedItemsSubtotal;
    deliveryCharge = Math.round(Number(fb.deliveryCharge ?? order.deliveryCharge) || 0);

    // Compute effective return charge consistently with calculateFinalBilling
    const returnedCount = rawItems.filter(
      (i) =>
        i.status !== "out_of_stock" &&
        (i.tryStatus === "returned" || i.tryStatus === "return")
    ).length;
    const rawReturnCharge = Math.round(Number(order.returnCharge) || 0);
    const hasFreeReturnOffer =
      Array.isArray(order.appliedOffers) &&
      order.appliedOffers.some((o) => o.freeReturn || o.freeDelivery);
    returnCharge =
      returnedCount > 0 && !hasFreeReturnOffer && deliveryCharge > 0
        ? rawReturnCharge
        : 0;

    overtimePenalty = Math.round(Number(order.overtimePenalty ?? fb.overtimePenalty) || 0);
    deliveryTip = Math.round(Number(fb.deliveryTip) || 0);
    gst = Math.round(Number(fb.gst) || 0);
    serviceGST = Math.round(Number(fb.serviceGST) || 0);
    discount = Math.round(Number(fb.discount) || 0);
    totalPayable =
      typeof fb.totalPayable === "number"
        ? Math.round(fb.totalPayable)
        : Math.max(
            0,
            itemsSubtotal +
              deliveryCharge +
              returnCharge +
              overtimePenalty +
              deliveryTip +
              gst +
              serviceGST -
              discount
          );
  } else {
    itemsSubtotal =
      typeof order.totalAmount === "number"
        ? Math.round(order.totalAmount)
        : computedItemsSubtotal;
    deliveryCharge = Math.round(Number(order.deliveryCharge) || 0);
    deliveryTip = Math.round(Number(order.deliveryTip) || 0);
    gst = Math.round(Number(order.gst) || 0);
    serviceGST = Math.round(Number(order.serviceGST) || 0);
    discount = Math.round(Number(order.discount) || 0);
    totalPayable =
      typeof order.totalPayable === "number"
        ? Math.round(order.totalPayable)
        : Math.max(
            0,
            itemsSubtotal + deliveryCharge + deliveryTip + gst + serviceGST - discount
          );
  }

  const sellerName =
    order.fulfillmentSource === "warehouse"
      ? order.warehouseDetails?.name || "FlashFits Hub"
      : order.merchantDetails?.name || "FlashFits Partner Store";

  const customerName =
    (user?.name && user.name.trim()) ||
    (order.deliveryLocation?.name && order.deliveryLocation.name.trim()) ||
    "Valued Customer";
  const customerEmail = (user?.email && user.email.trim()) || null;
  const customerPhone =
    (order.deliveryLocation?.phone && order.deliveryLocation.phone.trim()) ||
    (user?.phoneNumber && user.phoneNumber.trim()) ||
    null;

  const paymentMethodLabel =
    order.paymentMethod === "cod" ? "Cash / UPI on Delivery" : "Online (Razorpay)";

  return {
    invoiceNumber: `INV-FF-${shortId}`,
    orderId,
    shortOrderId: shortId,
    orderType: isTryAndBuy ? "Try & Buy" : "Courier",
    invoiceDate: formatISTDateTime(order.trialPhaseEnd || order.updatedAt || order.createdAt),
    orderDate: formatISTDateTime(order.createdAt),
    paymentStatus: (order.paymentStatus || "pending").toUpperCase(),
    paymentMethod: paymentMethodLabel,
    paymentReference: order.razorpayPaymentId || null,
    sellerName,
    customer: {
      name: customerName,
      email: customerEmail,
      phone: customerPhone,
      address: formatDeliveryAddress(order.deliveryLocation),
    },
    items: lineItems,
    summary: {
      itemsSubtotal,
      deliveryCharge,
      returnCharge,
      overtimePenalty,
      deliveryTip,
      gst,
      serviceGST,
      discount,
      couponCode: order.couponCode || null,
      totalPayable,
    },
  };
}

/**
 * Generates a PDF invoice buffer for an Order or CourierOrder.
 * @param {Object} order
 * @param {Object|null} [user]
 * @param {Object} [options]
 * @returns {Promise<{ invoiceData: Object, pdfBuffer: Buffer }>}
 */
export async function createOrderInvoicePDF(order, user = null, options = {}) {
  const invoiceData = buildCustomerInvoiceData(order, user, options);
  const pdfBuffer = await generateCustomerInvoicePDF(invoiceData);
  return { invoiceData, pdfBuffer };
}

/**
 * Sends the customer invoice email with PDF attachment if the order is paid
 * and the customer has a valid email address. Never throws (logs errors).
 *
 * @param {Object} order
 * @param {Object} [options]
 * @param {'try_and_buy'|'courier'} [options.orderType]
 * @returns {Promise<boolean>} true if email was sent, false otherwise
 */
export async function sendOrderInvoiceEmail(order, options = {}) {
  try {
    if (!order || order.paymentStatus !== "paid") {
      return false;
    }

    const userId = order.userId?._id || order.userId;
    if (!userId) return false;

    const user = await User.findById(userId).select("name email phoneNumber").lean();
    if (!user?.email || !user.email.includes("@")) {
      return false;
    }

    const { invoiceData, pdfBuffer } = await createOrderInvoicePDF(order, user, options);
    await sendCustomerInvoiceEmail(user.email, invoiceData.customer.name, invoiceData, pdfBuffer);
    console.log(`[Invoice] Sent invoice ${invoiceData.invoiceNumber} to ${user.email}`);
    return true;
  } catch (err) {
    console.error(`[Invoice] Failed to send invoice email for order ${order?._id}:`, err?.message || err);
    return false;
  }
}

/**
 * Shared Express handler for customer invoice PDF downloads.
 * Enforces ownership (userId) and paid status (fail-closed).
 *
 * @param {Object} params
 * @param {Object} params.Model - Mongoose Order or CourierOrder model
 * @param {string} params.orderId
 * @param {string} params.userId
 * @param {'try_and_buy'|'courier'} params.orderType
 * @param {Object} params.res - Express response
 */
export async function handleOrderInvoiceDownload({ Model, orderId, userId, orderType, res }) {
  if (!userId) {
    return res.status(401).json({ success: false, message: "Unauthorized" });
  }
  if (!orderId || !mongoose.Types.ObjectId.isValid(orderId)) {
    return res.status(400).json({ success: false, message: "Invalid order ID" });
  }

  const order = await Model.findOne({ _id: orderId, userId }).lean();
  if (!order) {
    return res.status(404).json({ success: false, message: "Order not found" });
  }

  if (order.paymentStatus !== "paid") {
    return res.status(400).json({
      success: false,
      message: "Invoice is only available after payment is completed.",
    });
  }

  const user = await User.findById(userId).select("name email phoneNumber").lean();
  const { invoiceData, pdfBuffer } = await createOrderInvoicePDF(order, user, { orderType });

  res.setHeader("Content-Type", "application/pdf");
  res.setHeader(
    "Content-Disposition",
    `attachment; filename="FlashFits_Invoice_${invoiceData.invoiceNumber}.pdf"`
  );
  return res.send(pdfBuffer);
}
