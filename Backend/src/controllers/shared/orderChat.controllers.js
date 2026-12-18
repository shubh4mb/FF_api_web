import Order from '../../models/order.model.js';
import OrderMessage from '../../models/orderMessage.model.js';
import { getIO } from '../../config/socket.js';
import { sendPushNotifications } from '../../helperFns/notificationHelper.js';

const TERMINAL_ORDER_STATUSES = ['completed', 'cancelled', 'returned', 'rejected'];

function resolveActor(req, order) {
  if (req.riderId) {
    const assigned = order.deliveryRiderId && String(order.deliveryRiderId) === String(req.riderId);
    return assigned ? { role: 'rider', id: req.riderId } : null;
  }
  const userId = req.user?.userId || req.user?._id;
  if (userId && String(order.userId) === String(userId)) {
    return { role: 'customer', id: userId };
  }
  return null;
}

export const getOrderMessages = async (req, res) => {
  try {
    const { orderId } = req.params;
    const order = await Order.findById(orderId)
      .select('userId deliveryRiderId orderStatus riderInstructions deliveryRiderDetails')
      .lean();
    if (!order) {
      return res.status(404).json({ message: 'Order not found' });
    }

    const actor = resolveActor(req, order);
    if (!actor) {
      return res.status(403).json({ message: 'Not authorized to view this order chat' });
    }

    const messages = await OrderMessage.find({ orderId }).sort({ createdAt: 1 }).limit(150).lean();
    const isChatActive = !TERMINAL_ORDER_STATUSES.includes(order.orderStatus) && Boolean(order.deliveryRiderId);

    return res.status(200).json({
      messages,
      riderInstructions: order.riderInstructions || '',
      isChatActive,
      riderName: order.deliveryRiderDetails?.name || 'Delivery Partner',
    });
  } catch (err) {
    console.error('getOrderMessages error:', err);
    return res.status(500).json({ message: 'Failed to load messages' });
  }
};

export const sendOrderMessage = async (req, res) => {
  try {
    const { orderId } = req.params;
    const text = String(req.body?.text || '').trim();
    const isQuickReply = Boolean(req.body?.isQuickReply);

    if (!text) {
      return res.status(400).json({ message: 'Message text is required' });
    }

    const order = await Order.findById(orderId)
      .select('userId deliveryRiderId orderStatus')
      .lean();
    if (!order) {
      return res.status(404).json({ message: 'Order not found' });
    }

    const actor = resolveActor(req, order);
    if (!actor) {
      return res.status(403).json({ message: 'Not authorized to message on this order' });
    }

    if (TERMINAL_ORDER_STATUSES.includes(order.orderStatus)) {
      return res.status(400).json({ message: 'Chat is closed because this order has ended' });
    }
    if (!order.deliveryRiderId) {
      return res.status(400).json({ message: 'Chat unlocks once a delivery partner is assigned' });
    }

    const msg = await OrderMessage.create({
      orderId,
      senderRole: actor.role,
      senderId: actor.id,
      text: text.slice(0, 500),
      isQuickReply,
    });

    const io = getIO();
    const payload = {
      _id: msg._id,
      orderId: String(orderId),
      senderRole: msg.senderRole,
      text: msg.text,
      isQuickReply: msg.isQuickReply,
      createdAt: msg.createdAt,
    };

    if (io) {
      io.to(String(orderId)).emit('orderChatMessage', payload);
      if (order.userId) {
        io.to(`user:${String(order.userId)}`).emit('orderChatMessage', payload);
      }
      if (order.deliveryRiderId) {
        io.to(`rider:${String(order.deliveryRiderId)}`).emit('orderChatMessage', payload);
      }
    }

    // Push notify the recipient
    const shortId = String(orderId).slice(-4).toUpperCase();
    if (actor.role === 'customer' && order.deliveryRiderId) {
      sendPushNotifications(
        null,
        order.deliveryRiderId,
        `Customer Message (Order #${shortId})`,
        msg.text,
        { type: 'ORDER_CHAT', orderId: String(orderId) }
      ).catch(() => {});
    } else if (actor.role === 'rider' && order.userId) {
      sendPushNotifications(
        order.userId,
        null,
        `Message from Delivery Partner (#${shortId})`,
        msg.text,
        { type: 'ORDER_CHAT', orderId: String(orderId) }
      ).catch(() => {});
    }

    return res.status(201).json({ message: payload });
  } catch (err) {
    console.error('sendOrderMessage error:', err);
    return res.status(500).json({ message: 'Failed to send message' });
  }
};

export const updateOrderRiderInstructions = async (req, res) => {
  try {
    const { orderId } = req.params;
    const instructions = String(req.body?.instructions || '').trim().slice(0, 300);
    const userId = req.user?.userId || req.user?._id;

    const order = await Order.findById(orderId).select('userId deliveryRiderId orderStatus riderInstructions');
    if (!order) {
      return res.status(404).json({ message: 'Order not found' });
    }
    if (!userId || String(order.userId) !== String(userId)) {
      return res.status(403).json({ message: 'Not authorized' });
    }
    if (TERMINAL_ORDER_STATUSES.includes(order.orderStatus)) {
      return res.status(400).json({ message: 'Order has already ended' });
    }

    order.riderInstructions = instructions;
    await order.save();

    const io = getIO();
    if (io) {
      const payload = { orderId: String(orderId), riderInstructions: instructions };
      io.to(String(orderId)).emit('orderInstructionsUpdated', payload);
      if (order.deliveryRiderId) {
        io.to(`rider:${String(order.deliveryRiderId)}`).emit('orderInstructionsUpdated', payload);
      }
    }

    if (order.deliveryRiderId && instructions) {
      const shortId = String(orderId).slice(-4).toUpperCase();
      sendPushNotifications(
        null,
        order.deliveryRiderId,
        `Delivery Note Updated (#${shortId})`,
        instructions,
        { type: 'ORDER_INSTRUCTIONS', orderId: String(orderId) }
      ).catch(() => {});
    }

    return res.status(200).json({
      success: true,
      riderInstructions: instructions,
    });
  } catch (err) {
    console.error('updateOrderRiderInstructions error:', err);
    return res.status(500).json({ message: 'Failed to save rider instructions' });
  }
};
