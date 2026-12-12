import Order from "../models/order.model.js";
import CourierOrder from "../models/courierOrder.model.js";
import ProductFlat from "../models/productFlat.model.js";
import { reconcileWithRazorpay, SWEEP_REASON } from "./paymentFinalizer.js";
import { revertOfferUsage } from "../services/offerEngine.js";

/**
 * Sweeps abandoned orders stuck in "pending" status for more than 30 minutes,
 * releases their reserved stock in ProductFlat, and marks them cancelled.
 */
export async function sweepAbandonedPendingOrders() {
  const cutoff = new Date(Date.now() - 30 * 60 * 1000);

  try {
    const [allStale, staleCourier] = await Promise.all([
      Order.find({
        orderStatus: "pending",
        paymentStatus: "pending",
        createdAt: { $lt: cutoff },
      }),
      CourierOrder.find({
        orderStatus: { $in: ["pending", "placed"] },
        paymentStatus: "pending",
        createdAt: { $lt: cutoff },
      }),
    ]);

    if (allStale.length === 0 && staleCourier.length === 0) return;

    console.log(`[Order Sweep] Found ${allStale.length} abandoned Order(s) and ${staleCourier.length} abandoned CourierOrder(s) to release.`);

    for (const order of allStale) {
      // Never cancel an order that was actually paid: ask Razorpay first. If it cannot be reached, leave the
      // order for the next run rather than risk cancelling a paid one.
      const rec = await reconcileWithRazorpay(order, "sweep");
      if (rec === null) continue;
      if (rec.finalized || rec.reason === "already_processed") continue;

      for (const item of order.items || []) {
        if (item.variantId) {
          try {
            await ProductFlat.updateOne(
              { _id: item.variantId },
              { $inc: { reservedStock: -(item.quantity || 1) } }
            );
          } catch (err) {
            console.error(`[Order Sweep] Error releasing reserved stock for variant ${item.variantId}:`, err.message);
          }
        }
      }

      order.orderStatus = "cancelled";
      order.reason = SWEEP_REASON;
      await order.save();

      try {
        await revertOfferUsage(order._id);
      } catch (err) {
        console.error(`[Order Sweep] Error reverting offer usage for order ${order._id}:`, err.message);
      }
    }

    for (const cOrder of staleCourier) {
      if (cOrder.fulfillmentSource === "warehouse") {
        for (const item of cOrder.items || []) {
          if (item.variantId) {
            try {
              await ProductFlat.updateOne(
                { _id: item.variantId },
                { $inc: { reservedStock: -(item.quantity || 1) } }
              );
            } catch (err) {
              console.error(`[Order Sweep] Error releasing courier reserved stock for variant ${item.variantId}:`, err.message);
            }
          }
        }
      }

      cOrder.orderStatus = "cancelled";
      cOrder.customerDeliveryStatus = "cancelled";
      cOrder.paymentStatus = "failed";
      await cOrder.save();

      try {
        await revertOfferUsage(cOrder._id);
      } catch (err) {
        console.error(`[Order Sweep] Error reverting offer usage for courier order ${cOrder._id}:`, err.message);
      }
    }

    // Safety guard: ensure no variant has negative reservedStock
    await ProductFlat.updateMany(
      { reservedStock: { $lt: 0 } },
      { $set: { reservedStock: 0 } }
    );
  } catch (error) {
    console.error("[Order Sweep] ❌ Error in sweepAbandonedPendingOrders:", error.message);
  }
}
