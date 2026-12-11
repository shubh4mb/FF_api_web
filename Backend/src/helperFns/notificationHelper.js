/**
 * notificationHelper.js
 *
 * Creates in-DB notifications and emits them via Socket.IO in real-time.
 *
 * Customer notifications are SELECTIVE — only key milestones.
 * Rider notifications are VERBOSE — every step matters for their workflow.
 */

import Notification from "../models/notification.model.js";
import { getIO } from "../config/socket.js";
import { Expo } from "expo-server-sdk";
import User from "../models/user.model.js";
import DeliveryRider from "../models/deliveryRider.model.js";
import Merchant from "../models/merchant.model.js";
import { sendTelegramAdminMessage } from "../services/telegramBot.service.js";

const expo = new Expo();

export async function sendPushNotifications(userId, riderId, title, body, data, merchantId) {
    let doc;
    let isUser = !!userId;
    let isRider = !!riderId;
    let isMerchant = !!merchantId;

    if (isUser) {
        doc = await User.findById(userId);
    } else if (isRider) {
        doc = await DeliveryRider.findById(riderId);
    } else if (isMerchant) {
        doc = await Merchant.findById(merchantId);
    }

    if (!doc || !doc.expoPushTokens || doc.expoPushTokens.length === 0) return;

    let tokens = doc.expoPushTokens;
    let messages = [];
    let invalidTokens = [];

    for (let pushToken of tokens) {
        if (!Expo.isExpoPushToken(pushToken)) {
            invalidTokens.push(pushToken);
            continue;
        }
        let soundOpt = data?.silent ? null : 'default';
        const isOrderAlert = (isRider && data?.type === 'new_order_request') || isMerchant;
        messages.push({
            to: pushToken,
            sound: soundOpt,
            title,
            body,
            data,
            channelId: isOrderAlert ? 'order_alerts' : 'default',
            priority: isOrderAlert ? 'high' : 'default',
            _displayInForeground: true,
        });
    }

    if (messages.length > 0) {
        let chunks = expo.chunkPushNotifications(messages);

        for (let chunk of chunks) {
            try {
                let ticketChunk = await expo.sendPushNotificationsAsync(chunk);
                for (let i = 0; i < ticketChunk.length; i++) {
                    let ticket = ticketChunk[i];
                    if (ticket.status === 'error' && ticket.details && ticket.details.error === 'DeviceNotRegistered') {
                        invalidTokens.push(chunk[i].to);
                    }
                }
            } catch (error) {
                console.error("Error sending push notifications chunk:", error);
            }
        }
    }

    if (invalidTokens.length > 0) {
        // Remove invalid tokens efficiently
        if (isUser) {
            await User.findByIdAndUpdate(userId, { $pull: { expoPushTokens: { $in: invalidTokens } } });
        } else if (isRider) {
            await DeliveryRider.findByIdAndUpdate(riderId, { $pull: { expoPushTokens: { $in: invalidTokens } } });
        } else if (isMerchant) {
            await Merchant.findByIdAndUpdate(merchantId, { $pull: { expoPushTokens: { $in: invalidTokens } } });
        }
    }
}

/* ════════════════════════════════════════════════
   CUSTOMER NOTIFICATIONS (selective — 3-4 per order max)
   ════════════════════════════════════════════════ */

export async function notifyCustomer({ userId, orderId, type, title, body, data = {} }) {
    try {
        const notification = await Notification.create({
            userId,
            orderId,
            type,
            title,
            body,
            data,
        });

        // Emit via socket to the user's personal room
        const io = getIO();
        io.to(`user:${userId}`).emit("notification", {
            _id: notification._id,
            type,
            title,
            body,
            orderId,
            data,
            createdAt: notification.createdAt,
        });

        // Attempt Expo push notifications (non-blocking)
        sendPushNotifications(userId, null, title, body, data).catch((err) =>
            console.error("Push notification logic error:", err)
        );

        return notification;
    } catch (err) {
        console.error("notifyCustomer error:", err.message);
    }
}

/* ════════════════════════════════════════════════
   RIDER NOTIFICATIONS (verbose — show everything)
   ════════════════════════════════════════════════ */

export async function notifyRider({ riderId, orderId, type, title, body, data = {} }) {
    try {
        const notification = await Notification.create({
            riderId,
            orderId,
            type,
            title,
            body,
            data,
        });

        const io = getIO();
        io.to(`rider:${riderId}`).emit("notification", {
            _id: notification._id,
            type,
            title,
            body,
            orderId,
            data,
            createdAt: notification.createdAt,
        });

        // Attempt Expo push notifications (non-blocking)
        sendPushNotifications(null, riderId, title, body, data).catch((err) =>
            console.error("Push notification logic error:", err)
        );

        return notification;
    } catch (err) {
        console.error("notifyRider error:", err.message);
    }
}

/* ════════════════════════════════════════════════
   MERCHANT NOTIFICATIONS (orders, returns, admin)
   ════════════════════════════════════════════════ */

export async function notifyMerchant({ merchantId, orderId, type, title, body, data = {} }) {
    try {
        const notification = await Notification.create({
            merchantId,
            orderId,
            type,
            title,
            body,
            data,
        });

        const io = getIO();
        io.to(`merchant:${merchantId}`).emit("notification", {
            _id: notification._id,
            type,
            title,
            body,
            orderId,
            data,
            createdAt: notification.createdAt,
        });

        // Attempt Expo push notifications (non-blocking)
        sendPushNotifications(null, null, title, body, data, merchantId).catch((err) =>
            console.error("Push notification logic error:", err)
        );

        return notification;
    } catch (err) {
        console.error("notifyMerchant error:", err.message);
    }
}

export async function notifyAdmin({ type = "admin_notification", title, body, data = {} }) {
    try {
        const notification = await Notification.create({
            type: "admin_notification",
            title,
            body,
            data,
        });

        const io = getIO();
        io.to("admin:room").emit("admin_notification", {
            _id: notification._id,
            type,
            title,
            body,
            data,
            createdAt: notification.createdAt,
        });

        sendTelegramAdminMessage(`🔔 *${title}*\n${body}`).catch((err) =>
            console.error("Telegram admin alert error:", err.message)
        );

        return notification;
    } catch (err) {
        console.error("notifyAdmin error:", err.message);
    }
}

/* ════════════════════════════════════════════════
   BATCH: fire-and-forget convenience for order events
   ════════════════════════════════════════════════ */

/**
 * Call from any controller after an order status change.
 * Decides WHAT to notify based on the event type.
 *
 * @param {"customer"|"rider"} target
 * @param {string} event - one of the notification type enum values
 * @param {object} ctx - { userId?, riderId?, orderId, orderShortId? }
 */
export async function notifyOrderEvent(target, event, ctx = {}) {
    const shortId = ctx.orderShortId || ctx.orderId?.toString().slice(-5).toUpperCase();

    const templates = {
        // ── Customer (selective) ──
        order_placed: {
            title: "Order Placed 🎉",
            body: `Your order #${shortId} is placed. Waiting for merchant confirmation.`,
        },
        order_accepted: {
            title: "Order Confirmed ✅",
            body: `Your order #${shortId} is accepted! We're finding a rider.`,
        },
        rider_arriving: {
            title: "Rider On The Way 🚴",
            body: `Your rider is heading to you with order #${shortId}.`,
        },
        rider_reached_location: {
            title: "Rider Arrived! 🏠",
            body: `Your rider has reached your location with order #${shortId}. Please be ready!`,
        },
        delivery_complete: {
            title: "Order Complete 🎊",
            body: `Your order #${shortId} is fully completed. Thanks for shopping!`,
        },
        payment_confirmed: {
            title: "Payment Successful 💳",
            body: `Payment for order #${shortId} confirmed.`,
        },
        delivery_fee_collected: {
            title: "Delivery Fee Collected ✅",
            body: `₹${ctx.amount || 0} delivery fee has been collected by your rider for order #${shortId}.`,
        },
        order_rejected: {
            title: "Order Declined 😔",
            body: `The merchant couldn't fulfill order #${shortId}. Refund has been credited to your wallet.`,
        },
        order_cancelled: {
            title: "Order Cancelled 🚫",
            body: ctx.message || `Order #${shortId} was cancelled. ${ctx.amount > 0 ? `₹${ctx.amount} refunded to wallet.` : ''}`.trim(),
        },
        refund_credited: {
            title: "Refund Credited 💰",
            body: `₹${ctx.amount || 0} has been added to your FlashFits wallet.`,
        },
        item_out_of_stock: {
            title: "Item Unavailable in Order ⚠️",
            body: ctx.message || `An item in your order #${shortId} is out of stock. Remaining items are being packed. Tap to review or cancel.`,
        },

        // ── Rider (verbose) ──
        new_order_request: {
            title: "New Delivery Request 📦",
            body: `New order #${shortId} available. Accept within 2 minutes!`,
        },
        order_timeout: {
            title: "Request Expired ⏰",
            body: `You missed order #${shortId}. It's been reassigned.`,
        },
        pickup_ready: {
            title: "Order Packed 📦",
            body: `Order #${shortId} is packed and ready for pickup.`,
        },
        otp_verified: {
            title: "Pickup Confirmed ✅",
            body: `OTP verified. Head to the customer for order #${shortId}.`,
        },
        trial_ended: {
            title: "Trial Phase Ended ⏰",
            body: `Customer has finished trying items for order #${shortId}.`,
            silent: true,
        },
        return_started: {
            title: "Return Trip 🔄",
            body: `Head back to merchant with returned items for order #${shortId}.`,
            silent: true,
        },
        return_complete: {
            title: "Return Verified ✅",
            body: `Merchant confirmed return for order #${shortId}. Well done!`,
        },
        earnings_credited: {
            title: "Earnings Added 💰",
            body: `₹${ctx.amount || 0} earned for order #${shortId}.`,
        },
    };

    const tmpl = templates[event];
    if (!tmpl) {
        console.warn(`notifyOrderEvent: unknown event "${event}"`);
        return;
    }

    if (target === "customer" && ctx.userId) {
        return notifyCustomer({
            userId: ctx.userId,
            orderId: ctx.orderId,
            type: event,
            title: tmpl.title,
            body: tmpl.body,
            data: ctx.data || {},
        });
    }

    if (target === "rider" && ctx.riderId) {
        const payloadData = { ...(ctx.data || {}), silent: tmpl.silent, orderId: ctx.orderId, type: event };
        return notifyRider({
            riderId: ctx.riderId,
            orderId: ctx.orderId,
            type: event,
            title: tmpl.title,
            body: tmpl.body,
            data: payloadData,
        });
    }
}
