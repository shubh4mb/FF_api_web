import mongoose from 'mongoose';

const orderMessageSchema = new mongoose.Schema(
  {
    orderId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Order',
      required: true,
      index: true,
    },
    senderRole: {
      type: String,
      enum: ['customer', 'rider'],
      required: true,
    },
    senderId: {
      type: mongoose.Schema.Types.ObjectId,
      required: true,
    },
    text: {
      type: String,
      required: true,
      trim: true,
      maxlength: 500,
    },
    isQuickReply: {
      type: Boolean,
      default: false,
    },
  },
  { timestamps: true }
);

orderMessageSchema.index({ orderId: 1, createdAt: 1 });

export default mongoose.models.OrderMessage ||
  mongoose.model('OrderMessage', orderMessageSchema);
