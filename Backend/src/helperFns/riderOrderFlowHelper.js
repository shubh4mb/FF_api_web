import mongoose from "mongoose";

const VALID_PHOTO_CAPTIONS = new Set(["front", "back", "tag", "defect", "general"]);
const TERMINAL_CANCELLED_STATUSES = new Set(["cancelled", "rejected"]);
const TRIAL_ENDED_RIDER_STATUSES = new Set(["returning", "at_merchant_return", "completed"]);
const TRIAL_ENDED_ORDER_STATUSES = new Set(["return_in_progress", "completed"]);

/**
 * Normalize an order ID coming from params, body, or socket payloads.
 * @param {unknown} rawId
 * @returns {string}
 */
export function cleanOrderId(rawId) {
  if (!rawId) return "";
  return String(rawId).trim().replace(/^["']|["']$/g, "").trim();
}

/**
 * Determine whether the given rider owns the order.
 * Fails closed when an order is assigned to a different rider.
 * @param {object} order
 * @param {string} riderId
 * @returns {boolean}
 */
export function isRiderAssignedToOrder(order, riderId) {
  if (!order?.deliveryRiderId || !riderId) return false;
  return order.deliveryRiderId.toString() === riderId.toString();
}

/**
 * Return a user-facing refusal message if the order is already in a terminal state.
 * @param {object} order
 * @param {{ allowCompleted?: boolean }} [options]
 * @returns {string | null}
 */
export function getOrderTerminalGuardMessage(order, { allowCompleted = false } = {}) {
  if (!order) return "Order not found";
  if (TERMINAL_CANCELLED_STATUSES.has(order.orderStatus) || order.deliveryRiderStatus === "cancelled") {
    return order.reason
      ? `This order was cancelled (${order.reason}).`
      : "This order has been cancelled.";
  }
  if (!allowCompleted && (order.orderStatus === "completed" || order.deliveryRiderStatus === "completed")) {
    return "This order is already completed.";
  }
  return null;
}

/**
 * Whether the trial phase is effectively over (either OTP verified or payment/return already completed).
 * @param {object} order
 * @returns {boolean}
 */
export function hasTrialEnded(order) {
  if (!order) return false;
  return Boolean(
    order.trialPhaseEnd ||
      order.paymentStatus === "paid" ||
      TRIAL_ENDED_RIDER_STATUSES.has(order.deliveryRiderStatus) ||
      TRIAL_ENDED_ORDER_STATUSES.has(order.orderStatus)
  );
}

/**
 * Determine whether the customer has finalized keep/return item selection.
 * Requires orderStatus to have advanced past try_phase OR all available items to have non-pending tryStatus.
 * @param {object} order
 * @returns {boolean}
 */
export function hasCustomerMadeSelection(order) {
  if (!order) return false;
  if (["selection_made", "return_in_progress", "completed"].includes(order.orderStatus)) {
    return true;
  }
  const availableItems = (order.items || []).filter((i) => i.status !== "out_of_stock");
  if (availableItems.length === 0) return false;
  const hasPending = availableItems.some((i) => !i.tryStatus || i.tryStatus === "pending");
  if (hasPending) return false;
  return availableItems.some((i) =>
    ["accepted", "keep", "returned", "return", "not-triable"].includes(i.tryStatus)
  );
}

/**
 * Determine whether the current order state holds a customer-facing OTP.
 * Customer only needs an OTP for:
 *  1) Package Handover when the rider has arrived at the doorstep (`in_transit` + `at_delivery`)
 *  2) Trial Completion after the customer confirms Keep/Return (`selection_made` before `trialPhaseEnd`)
 * Store pickup (`packed`) and merchant return (`at_merchant_return`) OTPs must NEVER be exposed to the customer.
 *
 * @param {object} order
 * @returns {boolean}
 */
export function isCustomerOtpStage(order) {
  if (!order) return false;
  if (TERMINAL_CANCELLED_STATUSES.has(order.orderStatus) || order.deliveryRiderStatus === "cancelled") {
    return false;
  }
  if (order.orderStatus === "in_transit" && order.deliveryRiderStatus === "at_delivery") {
    return true;
  }
  if (order.orderStatus === "selection_made" && !hasTrialEnded(order)) {
    return true;
  }
  return false;
}

/**
 * Determine whether the current order state holds a merchant/warehouse-facing OTP
 * (Store Pickup OTP at `packed` or Merchant Return OTP at `at_merchant_return` / `return_in_progress`).
 *
 * @param {object} order
 * @returns {boolean}
 */
export function isMerchantOtpStage(order) {
  if (!order) return false;
  if (TERMINAL_CANCELLED_STATUSES.has(order.orderStatus) || order.deliveryRiderStatus === "cancelled") {
    return false;
  }
  return (
    order.orderStatus === "packed" ||
    order.deliveryRiderStatus === "at_merchant_return" ||
    order.orderStatus === "return_in_progress"
  );
}

/**
 * Strip non-customer OTPs before sending order documents back to customer clients.
 * @param {object} order
 * @returns {object | null}
 */
export function sanitizeOrderForCustomer(order) {
  if (!order) return null;
  const plain = typeof order.toObject === "function" ? order.toObject() : { ...order };
  if (!isCustomerOtpStage(plain)) {
    plain.otp = null;
  }
  return plain;
}

/**
 * Strip sensitive OTP before sending order documents back to rider clients.
 * @param {object} order
 * @returns {object | null}
 */
export function sanitizeOrderForRider(order) {
  if (!order) return null;
  const plain = typeof order.toObject === "function" ? order.toObject() : { ...order };
  delete plain.otp;
  return plain;
}

/**
 * Validate and normalize return photo metadata for both single-item and batch uploads.
 * @param {object} body - Request body containing optional metadata JSON, itemId, or caption
 * @param {number} fileCount - Number of uploaded files
 * @returns {Array<{ itemId: string | null, caption: string }>}
 */
export function normalizeReturnPhotoMeta(body = {}, fileCount = 0) {
  let parsedMetadata = null;
  if (body.metadata) {
    if (Array.isArray(body.metadata)) {
      parsedMetadata = body.metadata;
    } else if (typeof body.metadata === "string") {
      try {
        const parsed = JSON.parse(body.metadata);
        if (Array.isArray(parsed)) parsedMetadata = parsed;
      } catch {
        parsedMetadata = null;
      }
    }
  }

  const sanitizeItemId = (raw) => {
    if (!raw) return null;
    const str = String(raw).trim();
    if (!str || str === "null" || str === "undefined") return null;
    return mongoose.Types.ObjectId.isValid(str) ? str : null;
  };

  const sanitizeCaption = (raw) => {
    if (!raw) return "general";
    const normalized = String(raw).trim().toLowerCase();
    return VALID_PHOTO_CAPTIONS.has(normalized) ? normalized : "general";
  };

  const fallbackItemId = sanitizeItemId(body.itemId);
  const fallbackCaption = sanitizeCaption(body.caption);

  const count = Math.max(0, Number(fileCount) || 0);
  const result = [];
  for (let i = 0; i < count; i++) {
    const entry = parsedMetadata && parsedMetadata[i] && typeof parsedMetadata[i] === "object"
      ? parsedMetadata[i]
      : null;
    result.push({
      itemId: entry ? sanitizeItemId(entry.itemId) : fallbackItemId,
      caption: entry ? sanitizeCaption(entry.caption) : fallbackCaption,
    });
  }
  return result;
}
