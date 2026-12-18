import mongoose from "mongoose";
const OrderSchema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  merchantId: { type: mongoose.Schema.Types.ObjectId, ref: 'Merchant' },
  // Brand merchants whose items are included in this order (supports multi-brand warehouse carts)
  involvedMerchantIds: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Merchant' }],
  merchantDetails: {
    name: {
      type: String,
      default: null
    },
    phone: {
      type: String,
      default: null
    },
  },
  // Operational fulfillment source ('merchant' = store pickup, 'warehouse' = FlashFits hub pickup)
  fulfillmentSource: {
    type: String,
    enum: ['merchant', 'warehouse'],
    default: 'merchant',
  },
  warehouseId: { type: mongoose.Schema.Types.ObjectId, ref: 'Warehouse', default: null },
  warehouseDetails: {
    name: { type: String, default: null },
    code: { type: String, default: null },
  },

  deliveryRiderId: { type: mongoose.Schema.Types.ObjectId, ref: 'DeliveryRider', default: null },
  deliveryRiderDetails: {
    name: {
      type: String,
      default: null
    },
    phone: {
      type: String,
      default: null
    },
  },
  items: [
    {
      productId: { type: mongoose.Schema.Types.ObjectId, ref: 'ProductFlat' },
      warehouseProductId: { type: mongoose.Schema.Types.Mixed, default: null },
      variantId: { type: mongoose.Schema.Types.ObjectId },
      merchantId: { type: mongoose.Schema.Types.ObjectId, ref: 'Merchant', default: null },
      name: String,
      quantity: Number,
      price: Number,
      size: String,
      image: String,
      tryStatus: {
        type: String,
        enum: ['pending', 'accepted', 'returned', 'not-triable', 'out_of_stock'],
        default: 'pending'  // For Try & Buy
      },
      returnReason: {
        type: String,
        default: null
      },
      status: {
        type: String,
        enum: ['available', 'out_of_stock', 'cancelled'],
        default: 'available'
      },
      outOfStockReason: {
        type: String,
        default: null
      },
      outOfStockAt: {
        type: Date,
        default: null
      }
    }
  ],
  totalAmount: Number,
  orderStatus: {
    type: String,
    enum: [
      'pending',                   // Razorpay order created, awaiting payment
      'placed',                    // Payment verified, awaiting merchant
      'accepted',                  // Merchant accepted
      'packed',                    // Merchant packed, rider has pickup OTP
      'in_transit',                // Rider picked up, heading to customer
      'try_phase',                 // Customer trying items
      'selection_made',            // Customer selected keep/return items & paid
      'return_in_progress',        // Rider returning items to merchant
      'completed',                 // Terminal: order done
      'cancelled',                 // Terminal: cancelled
      'rejected'                   // Terminal: merchant rejected
    ],
    default: 'placed'
  },
  customerDeliveryStatus: {
    type: String,
    enum: [
      'placed',                    // Order placed
      'accepted',                  // Merchant confirmed
      'on_the_way',                // Rider is bringing items
      'try_your_fits',             // Customer trying clothes
      'awaiting_payment',          // Customer selecting items & paying
      'in_progress',               // Payment handover in progress (COD)
      'completed',                 // Order complete
      'cancelled'                  // Order cancelled
    ],
    default: 'placed'
  },
  reason: {
    type: String,
    default: null
  },
  cancelledBy: {
    type: String,
    enum: ['user', 'merchant', 'warehouse', 'admin', 'system', null],
    default: null
  },
  cancelledAt: {
    type: Date,
    default: null
  },
  deliveryRiderStatus: {
    type: String,
    enum: [
      'unassigned',                // No rider yet
      'queued',                    // In queue, looking for rider
      'assigned',                  // Rider accepted the job
      'en_route_pickup',           // Heading to merchant
      'at_pickup',                 // Arrived at merchant
      'picked_up',                 // OTP verified, has the items
      'en_route_delivery',         // Heading to customer
      'at_delivery',               // Reached customer location
      'try_phase',                 // Waiting while customer tries
      'collecting_cash',           // Customer chose Pay to Rider (COD/UPI)
      'returning',                 // Heading back to merchant with returns
      'at_merchant_return',        // Reached merchant for return handover
      'completed',                 // Rider done, freed
      'cancelled'                  // Cancelled
    ],
    default: 'unassigned'
  },
  paymentStatus: {
    type: String,
    enum: ['pending', 'delivery_fee_paid', 'paid', 'failed', 'refunded'],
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
  finalBilling: {
    baseAmount: { type: Number, default: 0 },     // Sum of accepted items
    tryAndBuyFee: { type: Number, default: 0 },   // Optional fixed or % fee
    gst: { type: Number, default: 0 },            // GST or tax on items
    serviceGST: { type: Number, default: 0 },     // GST on service (delivery + tip)
    deliveryTip: { type: Number, default: 0 },    // Tip for delivery boy
    discount: { type: Number, default: 0 },       // Promo/coupon if any
    overtimePenalty: { type: Number, default: 0 },// Extra trial waiting charge (>10 mins)
    deliveryCharge: { type: Number, default: 0 }, // Optional
    returnCharge: { type: Number, default: 0 },   // Effective return charge
    totalPayable: { type: Number, default: 0 }    // Final amount to be paid
  },
  couponCode: { type: String, default: null },
  appliedOffers: [{
    offerId: { type: mongoose.Schema.Types.ObjectId, ref: 'Offer' },
    title: String,
    description: String,
    couponCode: String,
    type: { type: String },
    requiresCoupon: { type: Boolean, default: false },
    autoApply: { type: Boolean, default: false },
    scope: { type: String, enum: ['admin', 'merchant'] },
    discountType: { type: String, enum: ['flat', 'percentage'] },
    discountValue: Number,
    maxDiscount: { type: Number, default: null },
    discountApplied: { type: Number, default: 0 },    // Actual ₹ deducted
    freeDelivery: { type: Boolean, default: false },
    freeReturn: { type: Boolean, default: false },
    freeWaiting: { type: Boolean, default: false },
    conditions: {
      minCartValue: { type: Number, default: 0 },
      minOrderValue: { type: Number, default: 0 },
    },
    merchantId: { type: mongoose.Schema.Types.ObjectId, ref: 'Merchant', default: null },
    merchantName: { type: String, default: null },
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
      // required: true
    }
  },
  pickupLocation: {
    coordinates: {
      type: [Number], // [longitude, latitude] 
      index: "2dsphere"
    }
  },
  deliveryDistance: {
    type: Number,
    default: 0
  },
  estimatedTime: {
    type: Number,
    default: 0
  },
  deliveryCharge: { type: Number, default: 0 },
  deliveryTracking: [
    {
      timestamp: Date,
      status: String,
      location: [Number] // optional: live tracking points
    }
  ],
  returnCharge: { type: Number, default: 0 },
  originalDeliveryCharge: { type: Number, default: 0 },
  originalReturnCharge: { type: Number, default: 0 },
  waitingTimeCharge: { type: Number, default: 0 }, // Added for rider waiting time compensation
  otp: {
    type: String,
    default: null
  },
  returnPhotos: [
    {
      url: { type: String },
      public_id: { type: String },
      itemId: { type: mongoose.Schema.Types.ObjectId },
      caption: {
        type: String,
        enum: ['front', 'back', 'tag', 'defect', 'general'],
        default: 'general'
      },
      uploadedAt: { type: Date, default: Date.now },
    }
  ],
  hasReportedIssue: { type: Boolean, default: false },
  returnIssueId: { type: mongoose.Schema.Types.ObjectId, ref: 'ReturnIssue', default: null },
  packingPhotos: [
    {
      url: { type: String },
      public_id: { type: String },
      itemId: { type: mongoose.Schema.Types.ObjectId },
      uploadedAt: { type: Date, default: Date.now },
    }
  ],
  trialPhaseStart: { type: Date, default: null },
  trialPhaseEnd: { type: Date, default: null },
  trialPhaseDuration: { type: Number, default: 0 },
  photoVerified: { type: Boolean, default: false },
  razorpayOrderId: { type: String },
  razorpayPaymentId: { type: String },
  // Last failed payment attempt (Razorpay payment.failed). The Razorpay order stays payable, so this
  // does not change paymentStatus; it is cleared when a payment succeeds.
  paymentFailure: {
    code: String, description: String, reason: String, step: String, source: String,
    paymentId: String, at: Date,
  },
  overtimePenalty: { type: Number, default: 0 },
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
    adminDiscount: { type: Number, default: 0 },
    deliveryFee: { type: Number, default: 0 },
    returnFee: { type: Number, default: 0 },
    riderPayout: { type: Number, default: 0 },
    settledAt: { type: Date, default: null },
  },
  cancellationRequest: {
    type: String,
    enum: ['none', 'pending', 'approved', 'rejected'],
    default: 'none'
  },
  paymentMethod: {
    type: String,
    enum: ['online', 'cod'],
    default: 'online'
  },
  cancellationRequestReason: {
    type: String,
    default: null
  },
  riderUnresponsiveReport: {
    reportedBy: { type: String, enum: ['user', 'merchant', 'none'], default: 'none' },
    status: { type: String, enum: ['none', 'pending', 'resolved'], default: 'none' },
    reportedAt: { type: Date }
  },

  // ── Post-Try Delivery Fee Recovery ──
  // When a free delivery offer condition is not met after the try phase
  deliveryFeeRecovery: {
    required: { type: Boolean, default: false },
    amount: { type: Number, default: 0 },
    status: {
      type: String,
      enum: ['none', 'pending', 'paid_online', 'paid_via_qr', 'paid_cash', 'waived', 'absorbed'],
      default: 'none'
    },
    paidAt: { type: Date, default: null },
    razorpayOrderId: { type: String, default: null },
    razorpayPaymentId: { type: String, default: null },
    collectedByRider: { type: Boolean, default: false },
  },

  // ── Partial Fulfillment / Out-of-stock items ──
  hasUnavailableItems: {
    type: Boolean,
    default: false
  },
  customerCancellationAllowed: {
    type: Boolean,
    default: false
  },
  unavailableItemsCount: {
    type: Number,
    default: 0
  },

  // ── Per-brand payout snapshot (multi-brand warehouse orders) ──
  merchantSettlements: [
    {
      merchantId: { type: mongoose.Schema.Types.ObjectId, ref: 'Merchant' },
      salesAmount: { type: Number, default: 0 },
      commissionRate: { type: Number, default: 0 },
      commissionAmount: { type: Number, default: 0 },
      merchantDiscount: { type: Number, default: 0 },
      merchantPayout: { type: Number, default: 0 },
    }
  ],

  // ── Live Customer Instructions for Rider ──
  riderInstructions: {
    type: String,
    default: '',
    trim: true,
    maxlength: 300,
  },

  // ── Closed-Shop Evidence (Rider reportShopClosed) ──
  shopClosedEvidence: {
    url: { type: String, default: null },
    public_id: { type: String, default: null },
    reportedAt: { type: Date, default: null },
    distanceMeters: { type: Number, default: null },
    riderId: { type: mongoose.Schema.Types.ObjectId, ref: 'DeliveryRider', default: null },
  }

}, { timestamps: true });

// ── Performance Indexes ──
OrderSchema.index({ userId: 1, createdAt: -1 });              // Customer: "My Orders"
OrderSchema.index({ merchantId: 1, orderStatus: 1 });         // Merchant dashboard
OrderSchema.index({ involvedMerchantIds: 1, createdAt: -1 }); // Multi-brand warehouse visibility
OrderSchema.index({ warehouseId: 1, orderStatus: 1, createdAt: -1 }); // Warehouse operator dashboard
OrderSchema.index({ merchantId: 1, fulfillmentSource: 1, createdAt: -1 });
OrderSchema.index({ deliveryRiderId: 1, orderStatus: 1 });    // Rider active order
OrderSchema.index({ orderStatus: 1, createdAt: -1 });         // Admin / queue

export default mongoose.model("Order", OrderSchema);
