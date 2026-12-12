import Offer from "../models/offer.model.js";
import OfferUsage from "../models/offerUsage.model.js";
import { calculateDiscount, getApplicableAmount, getUserOfferUsage } from "../services/offerEngine.js";
import { calculateFinalBilling } from "./calculateFinalBilling.js";
import { hasCustomerMadeSelection } from "./riderOrderFlowHelper.js";

/**
 * Normalize an incoming item tryStatus string to canonical Order schema enum values.
 * @param {string} rawStatus
 * @returns {"accepted" | "returned" | null}
 */
export function normalizeTryStatus(rawStatus) {
  if (rawStatus === "keep" || rawStatus === "accepted") return "accepted";
  if (rawStatus === "return" || rawStatus === "returned") return "returned";
  return null;
}

/**
 * Build per-merchant accepted subtotals for merchant-scoped offer minimum checks.
 */
export function buildAcceptedMerchantTotals(order, acceptedItems, acceptedSubtotal) {
  const merchantTotals = {};
  const fallbackMidStr = order.merchantId?._id
    ? order.merchantId._id.toString()
    : (order.merchantId?.toString() || order.sourceMerchantId?.toString() || order.warehouseId?.toString() || "flashmart");

  for (const item of acceptedItems) {
    const itMid = item.merchantId?._id
      ? item.merchantId._id.toString()
      : (item.merchantId?.toString() || fallbackMidStr);
    merchantTotals[itMid] = (merchantTotals[itMid] || 0) + (Number(item.price || 0) * (Number(item.quantity) || 1));
  }

  if (acceptedSubtotal > 0 && acceptedItems.every((i) => !i.merchantId)) {
    merchantTotals[fallbackMidStr] = acceptedSubtotal;
  }

  return merchantTotals;
}

/**
 * Apply customer keep/return item selections to an order.
 * If the Trial-End OTP has already been verified AND selection was already recorded,
 * rejects flipping accepted <-> returned so items cannot drift during payment/photos.
 *
 * @param {object} order
 * @param {Array<{ itemId: string, tryStatus: string, returnReason?: string | null }>} items
 * @returns {{ ok: boolean, status?: number, message?: string, keptItemsCount: number, returnedItemsCount: number, baseAmount: number }}
 */
export function applyItemSelectionsOnOrder(order, items = []) {
  const isLockedAfterOtp = Boolean(order.trialPhaseEnd && hasCustomerMadeSelection(order));

  if (isLockedAfterOtp) {
    for (const payloadItem of items) {
      const orderItem = order.items.id(payloadItem.itemId);
      if (!orderItem || orderItem.status === "out_of_stock") continue;
      const incoming = normalizeTryStatus(payloadItem.tryStatus);
      const existing = normalizeTryStatus(orderItem.tryStatus);
      if (incoming && existing && incoming !== existing) {
        return {
          ok: false,
          status: 400,
          message: "Item selection is locked after trial OTP verification. Please contact your delivery partner if you need assistance.",
          keptItemsCount: 0,
          returnedItemsCount: 0,
          baseAmount: 0,
        };
      }
    }
  }

  let keptItemsCount = 0;
  let returnedItemsCount = 0;
  let baseAmount = 0;

  for (const payloadItem of items) {
    const orderItem = order.items.id(payloadItem.itemId);
    if (!orderItem || orderItem.status === "out_of_stock") continue;

    const normalized = normalizeTryStatus(payloadItem.tryStatus);
    if (normalized === "accepted") {
      orderItem.tryStatus = "accepted";
      orderItem.returnReason = null;
      keptItemsCount++;
      baseAmount += Number(orderItem.price || 0) * (Number(orderItem.quantity) || 1);
    } else if (normalized === "returned") {
      orderItem.tryStatus = "returned";
      orderItem.returnReason =
        payloadItem.returnReason && String(payloadItem.returnReason).trim()
          ? String(payloadItem.returnReason).trim()
          : null;
      returnedItemsCount++;
    }
  }

  return {
    ok: true,
    keptItemsCount,
    returnedItemsCount,
    baseAmount,
  };
}

/**
 * Determine whether an entry in order.appliedOffers is a manually-entered coupon
 * (as opposed to an auto-applied offer, even if the auto-applied offer carries a couponCode string).
 */
export function isManualCouponAppliedOffer(appliedOffer, orderCouponCode = null) {
  if (!appliedOffer) return false;
  if (appliedOffer.requiresCoupon === false || appliedOffer.autoApply === true) return false;
  if (appliedOffer.requiresCoupon === true) return true;
  // Legacy snapshots without requiresCoupon/autoApply: only treat as manual coupon if it matches order.couponCode
  if (appliedOffer.couponCode && orderCouponCode) {
    return appliedOffer.couponCode.toUpperCase() === orderCouponCode.toUpperCase();
  }
  return Boolean(appliedOffer.couponCode);
}

/**
 * Apply or remove a manual coupon code on an active Order document while preserving
 * auto-applied store/platform offers and enforcing targetUserId (referral coupons),
 * active window, order type, and usage limits.
 */
export async function syncCouponOnOrder({
  order,
  userId,
  couponCode,
  removeCoupon = false,
  session = null,
}) {
  if (removeCoupon === true) {
    if (order.appliedOffers) {
      const removedOfferIds = order.appliedOffers
        .filter((o) => isManualCouponAppliedOffer(o, order.couponCode))
        .map((o) => o.offerId)
        .filter(Boolean);
      if (removedOfferIds.length > 0 && userId && order._id) {
        await OfferUsage.deleteMany({
          userId,
          orderId: order._id,
          offerId: { $in: removedOfferIds },
        }).catch(() => {});
      }
      order.appliedOffers = order.appliedOffers.filter(
        (o) => !isManualCouponAppliedOffer(o, order.couponCode)
      );
    }
    order.couponCode = null;
    return { ok: true };
  }

  if (!couponCode || typeof couponCode !== "string" || !couponCode.trim()) {
    return { ok: true };
  }

  const normalizedCoupon = couponCode.trim().toUpperCase();
  const findQuery = Offer.findOne({
    couponCode: normalizedCoupon,
    isActive: true,
  });
  if (session) findQuery.session(session);
  const couponOffer = await findQuery.lean();

  if (!couponOffer) {
    return { ok: false, status: 400, message: "Invalid or inactive coupon code" };
  }

  if (!order.appliedOffers) order.appliedOffers = [];
  const couponOfferIdStr = couponOffer._id.toString();
  const alreadyOnOrder = order.appliedOffers.some(
    (o) => o.offerId?.toString() === couponOfferIdStr
  );

  // Enforce validity window & ownership on newly-attached coupons (referral/targeted coupons)
  if (!alreadyOnOrder) {
    const now = new Date();
    if (couponOffer.startDate && new Date(couponOffer.startDate) > now) {
      return { ok: false, status: 400, message: "This coupon is not active yet" };
    }
    if (couponOffer.endDate && new Date(couponOffer.endDate) <= now) {
      return { ok: false, status: 400, message: "This coupon has expired" };
    }
    if (couponOffer.targetUserId && (!userId || couponOffer.targetUserId.toString() !== userId.toString())) {
      return { ok: false, status: 400, message: "This coupon is not valid for your account" };
    }
    if (couponOffer.applicableTo && couponOffer.applicableTo !== "both" && couponOffer.applicableTo !== "try_and_buy") {
      return { ok: false, status: 400, message: "This coupon is only valid for Standard Delivery orders" };
    }
    if (couponOffer.maxUsageTotal !== null && couponOffer.maxUsageTotal !== undefined && couponOffer.currentUsage >= couponOffer.maxUsageTotal) {
      return { ok: false, status: 400, message: "Offer usage limit reached" };
    }
    if (couponOffer.maxUsagePerUser) {
      const priorUsages = await getUserOfferUsage(userId, couponOffer._id, {
        excludeOrderId: order._id,
      });
      if (priorUsages >= couponOffer.maxUsagePerUser) {
        return { ok: false, status: 400, message: "You have already used this offer" };
      }
    }
  }

  // Replace any prior manual coupon while keeping auto-applied offers
  const replacedOfferIds = order.appliedOffers
    .filter((o) => isManualCouponAppliedOffer(o, order.couponCode) && o.offerId?.toString() !== couponOfferIdStr)
    .map((o) => o.offerId)
    .filter(Boolean);
  if (replacedOfferIds.length > 0 && userId && order._id) {
    await OfferUsage.deleteMany({
      userId,
      orderId: order._id,
      offerId: { $in: replacedOfferIds },
    }).catch(() => {});
  }

  order.appliedOffers = order.appliedOffers.filter(
    (o) => !isManualCouponAppliedOffer(o, order.couponCode) && o.offerId?.toString() !== couponOfferIdStr
  );

  order.appliedOffers.push({
    offerId: couponOffer._id,
    couponCode: couponOffer.couponCode,
    type: couponOffer.type,
    requiresCoupon: Boolean(couponOffer.requiresCoupon),
    autoApply: Boolean(couponOffer.autoApply),
    title: couponOffer.title,
    description: couponOffer.description || "",
    scope: couponOffer.scope || "admin",
    merchantId: couponOffer.merchantId || null,
    discountType: couponOffer.discountType,
    discountValue: couponOffer.discountValue,
    maxDiscount: couponOffer.maxDiscount ?? null,
    conditions: couponOffer.conditions || {},
    discountApplied: 0,
    freeDelivery: Boolean(couponOffer.freeDelivery || couponOffer.type === "FREE_DELIVERY"),
    freeReturn: Boolean(couponOffer.freeReturn || couponOffer.freeDelivery || couponOffer.type === "FREE_DELIVERY"),
    freeWaiting: Boolean(couponOffer.freeWaiting || couponOffer.freeDelivery || couponOffer.type === "FREE_DELIVERY"),
  });
  order.couponCode = couponOffer.couponCode;

  return { ok: true, couponOffer };
}

/**
 * Recalculate order offers and finalBilling deterministically from kept items,
 * trial timing, and active offers/coupons.
 */
export async function recalculateOrderBilling({
  order,
  session = null,
  trialEndFallback = null,
}) {
  const acceptedItems = (order.items || []).filter(
    (item) =>
      item.status !== "out_of_stock" &&
      (item.tryStatus === "accepted" || item.tryStatus === "keep" || item.tryStatus === "not-triable")
  );
  const acceptedSubtotal = Math.round(
    acceptedItems.reduce((sum, item) => sum + Number(item.price || 0) * (Number(item.quantity) || 1), 0)
  );
  const selectionMade = hasCustomerMadeSelection(order);

  let recalculatedDiscount = 0;

  if (order.appliedOffers && order.appliedOffers.length > 0) {
    const seenOfferIds = new Set();
    order.appliedOffers = order.appliedOffers.filter((o) => {
      const idStr = o.offerId?.toString();
      if (!idStr) return true;
      if (seenOfferIds.has(idStr)) return false;
      seenOfferIds.add(idStr);
      return true;
    });

    if (selectionMade) {
      const merchantTotals = buildAcceptedMerchantTotals(order, acceptedItems, acceptedSubtotal);
      const cartContext = {
        items: acceptedItems,
        subtotal: acceptedSubtotal,
        merchantTotals,
      };

      for (let i = 0; i < order.appliedOffers.length; i++) {
        const appliedOffer = order.appliedOffers[i];
        try {
          const offerQuery = Offer.findById(appliedOffer.offerId);
          if (session) offerQuery.session(session);
          const offerDoc = await offerQuery.lean();
          if (offerDoc) {
            let isStillValid = true;
            if (offerDoc.conditions?.minCartValue > 0 && acceptedSubtotal < offerDoc.conditions.minCartValue) {
              isStillValid = false;
            }
            if (offerDoc.conditions?.minOrderValue > 0) {
              const merchantAmt = merchantTotals[offerDoc.merchantId?.toString()] ?? acceptedSubtotal;
              if (merchantAmt < offerDoc.conditions.minOrderValue) {
                isStillValid = false;
              }
            }

            if (isStillValid) {
              order.appliedOffers[i].freeDelivery = Boolean(offerDoc.freeDelivery || offerDoc.type === "FREE_DELIVERY");
              order.appliedOffers[i].freeReturn = Boolean(offerDoc.freeReturn || offerDoc.freeDelivery || offerDoc.type === "FREE_DELIVERY");
              order.appliedOffers[i].freeWaiting = Boolean(offerDoc.freeWaiting || offerDoc.freeDelivery || offerDoc.type === "FREE_DELIVERY");

              if (acceptedSubtotal > 0 && Number(offerDoc.discountValue) > 0) {
                const applicableAmount = getApplicableAmount(offerDoc, cartContext);
                if (applicableAmount > 0) {
                  const rawDiscount = calculateDiscount(offerDoc, applicableAmount);
                  const discount = Number.isFinite(Number(rawDiscount)) ? Number(rawDiscount) : 0;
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
              order.appliedOffers[i].freeDelivery = false;
              order.appliedOffers[i].freeReturn = false;
              order.appliedOffers[i].freeWaiting = false;
            }
          }
        } catch (err) {
          console.error("Failed to recalculate offer on order:", err);
        }
      }
      recalculatedDiscount = Math.min(recalculatedDiscount, acceptedSubtotal);
    } else {
      // Customer hasn't finalized keep/return yet; preserve existing applied discount snapshot
      recalculatedDiscount = (order.appliedOffers || []).reduce(
        (sum, o) => sum + (Number(o.discountApplied) || 0),
        0
      );
    }
  }

  const hasFreeDeliveryOffer = Boolean(
    order.appliedOffers?.some((o) => o.freeDelivery || o.type === "FREE_DELIVERY")
  );
  const isInherentlyFreeDelivery =
    order.originalDeliveryCharge != null
      ? Number(order.originalDeliveryCharge) === 0
      : (!order.couponCode && Number(order.deliveryCharge) === 0);
  const hasFreeDelivery = hasFreeDeliveryOffer || isInherentlyFreeDelivery;

  const hasFreeReturnOffer = Boolean(
    hasFreeDeliveryOffer ||
      order.appliedOffers?.some((o) => o.freeReturn || o.freeDelivery || o.type === "FREE_DELIVERY")
  );
  const isInherentlyFreeReturn =
    order.originalReturnCharge != null
      ? Number(order.originalReturnCharge) === 0
      : (!order.couponCode && Number(order.returnCharge) === 0);
  const hasFreeReturn = hasFreeReturnOffer || isInherentlyFreeReturn;

  const hasFreeWaiting = Boolean(
    hasFreeDeliveryOffer ||
      order.appliedOffers?.some((o) => o.freeWaiting || o.freeDelivery || o.type === "FREE_DELIVERY")
  );

  const effectiveDeliveryCharge = hasFreeDelivery
    ? 0
    : (order.originalDeliveryCharge ?? order.deliveryCharge ?? 60);
  const effectiveReturnCharge = hasFreeReturn
    ? 0
    : (order.originalReturnCharge ?? order.returnCharge ?? 40);

  const effectiveTrialEnd = order.trialPhaseEnd || trialEndFallback;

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

  const finalOvertimePenalty = hasFreeWaiting
    ? 0
    : order.trialPhaseEnd
      ? Math.max(billing.overtimePenalty, Number(order.overtimePenalty) || 0)
      : billing.overtimePenalty;

  const finalTotalPayable = Math.max(
    0,
    Math.round(
      (billing.baseAmount || 0) +
        finalOvertimePenalty +
        (billing.effectiveReturnCharge || 0) +
        (billing.deliveryCharge || 0) +
        (billing.deliveryTip || 0) -
        recalculatedDiscount
    )
  );

  order.finalBilling = {
    ...(order.finalBilling?.toObject ? order.finalBilling.toObject() : (order.finalBilling || {})),
    baseAmount: billing.baseAmount,
    gst: billing.gst,
    overtimePenalty: finalOvertimePenalty,
    deliveryCharge: billing.deliveryCharge,
    returnCharge: billing.effectiveReturnCharge,
    deliveryTip: billing.deliveryTip,
    discount: recalculatedDiscount + billing.returnChargeDeduction,
    totalPayable: finalTotalPayable,
  };
  order.overtimePenalty = finalOvertimePenalty;

  return {
    billing: {
      ...billing,
      overtimePenalty: finalOvertimePenalty,
      totalPayable: finalTotalPayable,
    },
    recalculatedDiscount,
    hasFreeDelivery,
    hasFreeReturn,
    hasFreeWaiting,
    acceptedItems,
  };
}
