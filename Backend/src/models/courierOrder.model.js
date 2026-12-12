import mongoose from "mongoose";

const CourierOrderSchema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  merchantId: { type: mongoose.Schema.Types.ObjectId, ref: 'Merchant', required: true },
  involvedMerchantIds: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Merchant' }],
  merchantDetails: {
    name: { type: String, default: null },
    phone: { type: String, default: null },
  },
  fulfillmentSource: {
    type: String,
    enum: ['merchant', 'warehouse'],
    default: 'merchant',
    index: true,
  },
  warehouseId: { type: mongoose.Schema.Types.ObjectId, ref: 'Warehouse', default: null, index: true },
  warehouseDetails: {
    name: { type: String, default: null },
    code: { type: String, default: null },
  },
  items: [
    {
      productId: { type: mongoose.Schema.Types.ObjectId, ref: 'Product' },
      warehouseProductId: { type: mongoose.Schema.Types.Mixed, default: null },
      variantId: { type: mongoose.Schema.Types.ObjectId },
      merchantId: { type: mongoose.Schema.Types.ObjectId, ref: 'Merchant', default: null },
      name: String,
      quantity: Number,
      price: Number,
      size: String,
      image: String,
    }
  ],
  // --- Billing Details ---
  totalAmount: { type: Number, required: true }, // Subtotal of products
  deliveryCharge: { type: Number, default: 40 },
  gst: { type: Number, default: 0 },
  serviceGST: { type: Number, default: 0 },
  deliveryTip: { type: Number, default: 0 },
  discount: { type: Number, default: 0 },
  totalPayable: { type: Number, required: true },
  couponCode: { type: String, default: null },

  appliedOffers: [{
    offerId: { type: mongoose.Schema.Types.ObjectId, ref: 'Offer' },
    title: String,
    couponCode: { type: String, default: null },
    scope: { type: String, enum: ['admin', 'merchant'] },
    discountType: { type: String, enum: ['flat', 'percentage'] },
    discountValue: Number,
    discountApplied: Number,
    freeDelivery: { type: Boolean, default: false },
  }],

  deliveryLocation: {
    name: String,
    phone: String,
    addressLine1: String,
    addressLine2: String,
    landmark: String,
    area: String,
    city: String,
    state: String,
    pincode: String,
    country: String,
    addressType: String,
    deliveryInstructions: String,
    coordinates: {
      type: [Number], // [longitude, latitude]
      index: "2dsphere",
    }
  },
  orderStatus: {
    type: String,
    enum: [
      'pending',
      'placed',
      'confirmed',
      'packed',
      'shipped',
      'delivered',
      'cancelled',
      'rejected',
      'returned'
    ],
    default: 'placed'
  },
  customerDeliveryStatus: {
    type: String,
    enum: ['placed', 'shipped', 'delivered', 'cancelled', 'returned'],
    default: 'placed'
  },
  paymentStatus: {
    type: String,
    enum: ['pending', 'paid', 'failed', 'refunded'],
    default: 'pending'
  },
  refundAmount: {
    type: Number,
    default: 0
  },
  refundDetails: {
    amount: { type: Number, default: 0 },
    method: { type: String, default: null },
    referenceNumber: { type: String, default: null },
    refundedAt: { type: Date, default: null },
    reason: { type: String, default: null },
    transactionId: { type: mongoose.Schema.Types.ObjectId, ref: 'Transaction', default: null }
  },
  returnRequest: {
    status: {
      type: String,
      enum: ['none', 'pending', 'picked', 'shipped', 'received', 'rejected'],
      default: 'none'
    },
    reason: { type: String, default: null },
    faultType: {
      type: String,
      enum: ['merchant_fault', 'customer_choice'],
      default: null
    },
    returnCharge: { type: Number, default: 0 },
    items: [
      {
        productId: { type: mongoose.Schema.Types.ObjectId, ref: 'Product' },
        variantId: { type: mongoose.Schema.Types.ObjectId },
        name: String,
        quantity: Number,
        price: Number,
        size: String,
        image: String,
      }
    ],
    requestedAt: { type: Date, default: null },
    processedAt: { type: Date, default: null },
    images: [{ type: String }],
  },
  trackingDetails: {
    trackingId: { type: String, default: null },
    courierPartner: { type: String, default: null },
    trackingUrl: { type: String, default: null },
    estimatedDelivery: { type: Date, default: null },
  },
  razorpayOrderId: { type: String, default: null },
  razorpayPaymentId: { type: String, default: null },
  // Last failed payment attempt (Razorpay payment.failed). The Razorpay order stays payable, so this
  // does not change paymentStatus; it is cleared when a payment succeeds.
  paymentFailure: {
    code: String, description: String, reason: String, step: String, source: String,
    paymentId: String, at: Date,
  },
  settlementStatus: {
    type: String,
    enum: ['unsettled', 'settled', 'failed'],
    default: 'unsettled'
  },
  commissionRate: { type: Number, default: 4 }, // Category commission percentage
  commissionAmount: { type: Number, default: 0 }, // Platform retained fee
  merchantPayout: { type: Number, default: 0 }, // Net merchant earning
  settlementBreakdown: {
    grossAmount: { type: Number, default: 0 },
    commissionRate: { type: Number, default: 4 },
    commissionAmount: { type: Number, default: 0 },
    merchantPayout: { type: Number, default: 0 },
    merchantDiscount: { type: Number, default: 0 },
    settledAt: { type: Date, default: null },
  },
  deliveredAt: { type: Date, default: null },
}, { timestamps: true });

// ── Performance Indexes ──
CourierOrderSchema.index({ userId: 1, createdAt: -1 });
CourierOrderSchema.index({ merchantId: 1, orderStatus: 1 });
CourierOrderSchema.index({ orderStatus: 1, createdAt: -1 });

export default mongoose.model("CourierOrder", CourierOrderSchema);
