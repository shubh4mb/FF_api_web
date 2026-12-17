import mongoose from "mongoose";

const merchantSchema = new mongoose.Schema(
  {
    shopName: { type: String },
    isOnline: { type: Boolean, default: false },
    shopDescription: { type: String },
    phoneNumber: { type: String },
    pickupContactNumber: { type: String },
    storeMobileNumber: { type: String },
    rejectionReason: { type: String, default: "" },
    ownerName: { type: String },
    managerName: { type: String },
    managerPhoneNumber: { type: String },
    managerEmail: { type: String },
    email: { type: String, unique: true, sparse: true },
    password: { type: String },
    logo: {
      public_id: String,
      url: String,
    },
    backgroundImage: {
      public_id: String,
      url: String,
    },
    businessType: { 
      type: String, 
      enum: ['Individual', 'Sole Proprietor', 'Partnership', 'Company'] 
    },
    category: [{ type: String }],
    genderCategory: [{ type: String, enum: ['Men', 'Women', 'Kids', 'Boys', 'Girls'] }],
    zoneId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Zone",
    },
    zoneName: { type: String },

    address: {
      street: String,
      city: String,
      state: String,
      postalCode: String,
      landmark: String,
      note: String,
      latitude: { type: Number },      // optional: keep for easy reading
      longitude: { type: Number },     // optional: keep for easy reading
      location: {                      // ← Use this for geospatial queries
        type: {
          type: String,
          enum: ['Point'],
          default: 'Point'
        },
        coordinates: {
          type: [Number],    // [longitude, latitude]  <--- VERY IMPORTANT order!
          index: '2dsphere'
        }
      }
    },
    documents: {
      gstNumber: String,
      gstCertificateUrl: String,
    },
    earnings: {
      pendingBalance: { type: Number, default: 0 },
      paidBalance: { type: Number, default: 0 },
      lastPayoutDate: Date,
    },
    bankDetails: {
      accountHolderName: String,
      accountNumber: String,
      ifscCode: String,
      bankName: String,
      upiId: String,
      isBankVerified: { type: Boolean, default: false },
    },
    kyc: {
      pan: {
        number: String,
        image: { url: String, public_id: String },
        verified: { type: Boolean, default: false }
      },
      gst: {
        number: String,
        image: { url: String, public_id: String },
        verified: { type: Boolean, default: false }
      },
      businessProof: {
        proofType: String, // e.g., 'shop_license', 'udyam'
        image: { url: String, public_id: String },
        verified: { type: Boolean, default: false }
      },
      bankProof: {
        image: { url: String, public_id: String },
        verified: { type: Boolean, default: false }
      },
      isKycVerified: { type: Boolean, default: false },
    },
    enableCourierDelivery: { type: Boolean, default: false },
    shipsWithinHours: { type: Number },
    acceptsReturns: { type: Boolean, default: false },
    isVerified: { type: Boolean, default: false },
    isActive: { type: Boolean, default: false },
    isStoreActive: { type: Boolean, default: true }, // Controls whether the physical retail store appears on customer app
    status: {
      type: String,
      enum: ['incomplete', 'pending_verification', 'pending_payment', 'payment_pending_verification', 'active', 'rejected', 'suspended'],
      default: 'incomplete'
    },
    blockedReason: { type: String, default: null },
    blockedAt: { type: Date, default: null },
    damageDisputeCount: { type: Number, default: 0 },
    rejectedDisputeCount: { type: Number, default: 0 },
    isRegistrationFeePaid: { type: Boolean, default: false },
    razorpayOrderId: { type: String, default: null },
    operatingHours: {
      open: { type: String },
      close: { type: String },
      daysOpen: [String],
      autoStatusMode: { type: String, enum: ['manual', 'schedule', 'location'], default: 'manual' },
      locationGeofenceRadiusMeters: { type: Number, default: 250, min: 50, max: 5000 },
      weeklySchedule: { type: mongoose.Schema.Types.Mixed, default: null },
      configuredBy: { type: String, enum: ['merchant', 'admin'], default: null },
      configuredAt: { type: Date, default: null },
    },
    rating: { type: Number, default: 0 },
    reviewCount: { type: Number, default: 0 },
    stats: {
      totalProducts: { type: Number, default: 0 },
      totalOrders: { type: Number, default: 0 },
      totalReturns: { type: Number, default: 0 },
    },
    createdAt: { type: Date, default: Date.now },
    isZoneLive: { type: Boolean, default: false },
    // ── Fulfillment Type ──
    // 'store' = Physical retail store (default, appears in Stores tab)
    // 'warehouse' = Consignment / Warehouse-only brand (e.g. Calsioclub, hidden from Stores tab)
    // 'hybrid' = Physical store + warehouse stock (appears in Stores tab)
    fulfillmentType: {
      type: String,
      enum: ['store', 'warehouse', 'hybrid'],
      default: 'store',
      index: true,
    },
    // ── Store Type ──
    // 'single_brand' = Dedicated single-brand boutique
    // 'multi_brand' = Retail store stocking multiple brands
    // 'warehouse' = Dark store hub (e.g. Flashfits Kaloor)
    storeType: {
      type: String,
      enum: ['single_brand', 'multi_brand', 'warehouse'],
      default: 'single_brand',
    },
    isMultiBrand: {
      type: Boolean,
      default: false,
    },
    // ── Warehouse Operator Support ──
    // 'merchant' = standard shop owner (default)
    // 'warehouse' = FlashFits warehouse operator (created by admin)
    accountType: {
      type: String,
      enum: ['merchant', 'warehouse'],
      default: 'merchant',
    },
    // Only set when accountType = 'warehouse' — links to Warehouse doc
    warehouseId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Warehouse',
      default: null,
    },
    // Warehouse Fulfillment Opt-In Status for standard merchants
    warehouseStatus: {
      type: String,
      enum: ['none', 'pending', 'approved', 'rejected'],
      default: 'none',
    },
    // Warehouses this merchant is assigned to
    assignedWarehouseIds: [
      {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'Warehouse',
      }
    ],
    // Granular per-warehouse consignment status
    warehouseAssignments: [
      {
        warehouseId: {
          type: mongoose.Schema.Types.ObjectId,
          ref: 'Warehouse',
          required: true,
        },
        isActive: {
          type: Boolean,
          default: true,
        },
        deactivatedAt: {
          type: Date,
          default: null,
        },
        reason: {
          type: String,
          default: '',
        },
      }
    ],
    emailOtp: { type: String },
    emailOtpExpiry: { type: Date },
    expoPushTokens: { type: [String], default: [] },
  },
  { timestamps: true }
);

export default mongoose.model("Merchant", merchantSchema);
