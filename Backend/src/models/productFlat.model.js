import mongoose from 'mongoose';
import crypto from 'crypto';
import { normalizeSize } from '../helperFns/sizeNormalizer.js';

const productFlatSchema = new mongoose.Schema({
  name: { type: String, default: 'New Product' },
  productCode: { type: String, unique: true }, // unique variant product code
  styleGroupId: { 
    type: String, 
    required: true, 
    index: true // Group all sibling variants (e.g. PRD-GROUP-XXXX)
  },
  
  // Shared metadata
  source: {
    type: String,
    enum: ['merchant', 'warehouse'],
    default: 'merchant',
  },
  warehouseId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Warehouse',
  },
  commissionRate: {
    type: Number,
    default: null,
    min: 0,
    max: 100,
  },
  addedByOperator: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Merchant',
  },
  merchantId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Merchant',
    required: true,
  },
  brandId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Brand',
  },
  categoryId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Category',
    required: false,
  },
  subCategoryId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Category',
  },
  subSubCategoryId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Category',
  },
  additionalCategoryIds: [{
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Category',
  }],
  gender: {
    type: [String],
    enum: ['MEN', 'WOMEN', 'KIDS', 'BOYS', 'GIRLS'],
    required: true,
    index: true,
  },
  soldBy: { type: String, required: false },
  styleName: { type: String, required: false },
  description: String,
  linkedMerchantProductId: {
    type: String,
    default: null
  },
  matchingProducts: [
    { type: String } // stores styleGroupIds of matching products
  ],
  features: {
    type: Map,
    of: String,
    default: {}
  },
  attributes: [
    {
      attributeId: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "Attribute"
      },
      value: mongoose.Schema.Types.Mixed
    }
  ],
  tags: [String],
  collectionIds: [
    {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Collection',
    }
  ],
  isTriable: { type: Boolean, default: true },
  isMerchantTrending: { type: Boolean, default: false, index: true },
  merchantTrendingAt: { type: Date, default: null },
  isAdminTrending: { type: Boolean, default: false, index: true },
  adminTrendingAt: { type: Date, default: null },
  isTrendingBlocked: { type: Boolean, default: false },
  trendingPriority: { type: Number, default: 0 },
  ratings: { type: Number, default: 0 },
  numReviews: { type: Number, default: 0 },
  isActive: { type: Boolean, default: true },
  isVerified: { type: Boolean, default: false },
  isDeleted: { type: Boolean, default: false },

  // Flat Variant Fields (Previously nested inside variants/sizes arrays)
  color: {
    name: { type: String, required: true },
    hex: { type: String }
  },
  // Free text by design: "M", "32", "30-23 cm". Normalised on every write by
  // the one shared normaliser, so the stored value always equals the token
  // productCode is built from. See helperFns/sizeNormalizer.js.
  size: { type: String, required: true, set: normalizeSize },
  merchantSizeCode: { type: String, required: false },
  stock: { type: Number, default: 0 },
  reservedStock: { type: Number, default: 0 },
  mrp: { type: Number, default: function() { return this.price; } },
  price: { type: Number, required: true },
  discount: { type: Number, default: 0 },
  images: [{
    public_id: { type: String, required: false },
    url: { type: String, required: false }
  }]
}, { timestamps: true });

// Indexing for quick filtering and searching
productFlatSchema.index({ gender: 1, subCategoryId: 1 });
productFlatSchema.index({ merchantId: 1, gender: 1 });
productFlatSchema.index({ styleGroupId: 1, "color.name": 1, size: 1 }, { unique: true });
productFlatSchema.index({ additionalCategoryIds: 1 });
productFlatSchema.index({ merchantId: 1, isMerchantTrending: 1, merchantTrendingAt: 1 });

productFlatSchema.pre('save', function (next) {
  if (this.isNew && !this.productCode) {
    const randomString = crypto.randomBytes(4).toString('hex').toUpperCase();
    this.productCode = `PRD-${randomString}`;
  }
  next();
});

export default mongoose.model('ProductFlat', productFlatSchema);
