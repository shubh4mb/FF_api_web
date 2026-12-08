import CourierCart from "../../models/courierCart.model.js";
import { findBestOffers } from '../../services/offerEngine.js';
import Offer from "../../models/offer.model.js";
import ProductFlat from "../../models/productFlat.model.js";
import { generateColorVariantId } from "../../utils/variantAdapter.js";
import { normalizeSize } from "../../helperFns/sizeNormalizer.js";
import mongoose from "mongoose";

const matchesSize = (docSize, targetSize) =>
  docSize === targetSize || normalizeSize(docSize) === normalizeSize(targetSize);

const SIZE_ORDER = ['XXS', 'XS', 'S', 'M', 'L', 'XL', 'XXL', '2XL', '3XL', '4XL', '5XL', 'FREE', 'ONESIZE'];
const sortSizesHelper = (a, b) => {
  const sizeA = String(a.size || a).toUpperCase().trim();
  const sizeB = String(b.size || b).toUpperCase().trim();
  const numA = parseFloat(sizeA);
  const numB = parseFloat(sizeB);
  if (!isNaN(numA) && !isNaN(numB)) return numA - numB;
  const idxA = SIZE_ORDER.indexOf(sizeA);
  const idxB = SIZE_ORDER.indexOf(sizeB);
  if (idxA !== -1 && idxB !== -1) return idxA - idxB;
  if (idxA !== -1) return -1;
  if (idxB !== -1) return 1;
  return sizeA.localeCompare(sizeB);
};

/**
 * Add item to Courier Cart
 */
export const addToCourierCart = async (req, res) => {
  const userId = req.user.userId;
  const { productId, variantId, size, quantity, merchantId, image } = req.body;
  const effectiveMerchantId = merchantId || 'flashmart';

  if (!productId || !variantId || !size || !quantity || !image) {
    return res.status(400).json({ message: "Missing required fields" });
  }

  try {
    let sizeObjStock = 0;

    const matchingFlatVariants = await ProductFlat.find({
      $or: [
        { styleGroupId: productId },
        ...(mongoose.Types.ObjectId.isValid(productId) ? [{ _id: productId }] : []),
        ...(mongoose.Types.ObjectId.isValid(variantId) ? [{ _id: variantId }] : []),
      ],
      isDeleted: { $ne: true }
    });
    const sizeMatches = matchingFlatVariants.filter(v => matchesSize(v.size, size));
    const matchedDoc = sizeMatches.find(v =>
      v._id.toString() === variantId ||
      generateColorVariantId(v.styleGroupId || productId, v.color?.name) === variantId
    ) || sizeMatches[0];

    if (!matchedDoc) return res.status(404).json({ message: "Product variant size not found" });

    const availableStock = Math.max(0, matchedDoc.stock - (matchedDoc.reservedStock || 0));
    if (availableStock < quantity) {
      return res.status(400).json({
        message: availableStock > 0
          ? `Only ${availableStock} items left in stock`
          : "This item is currently out of stock"
      });
    }
    sizeObjStock = availableStock;

    let cart = await CourierCart.findOne({ userId });

    const effectiveVariantId = matchedDoc._id;

    if (!cart) {
      cart = new CourierCart({
        userId,
        items: [{ productId, variantId: effectiveVariantId, size, quantity, stockQuantity: sizeObjStock, merchantId, image: typeof image === 'string' ? { url: image } : image }],
      });
    } else {
      const existingItem = cart.items.find(item =>
        item.productId.toString() === productId &&
        (item.variantId.toString() === effectiveVariantId.toString() || item.variantId.toString() === variantId) &&
        item.size === size
      );

      if (existingItem) {
        if ((existingItem.quantity + quantity) > sizeObjStock) {
          return res.status(400).json({ message: `Only ${sizeObjStock} items left in stock` });
        }
        existingItem.quantity += quantity;
        existingItem.stockQuantity = sizeObjStock;
        existingItem.variantId = effectiveVariantId;
      } else {
        cart.items.push({ productId, variantId: effectiveVariantId, size, quantity, stockQuantity: sizeObjStock, merchantId, image: typeof image === 'string' ? { url: image } : image });
      }
      cart.updatedAt = new Date();
    }

    await cart.save();
    res.status(200).json({ success: true, message: "Item added to courier cart", cart });
  } catch (err) {
    console.error("Add to courier cart error:", err);
    res.status(500).json({ message: "Server error" });
  }
};

/**
 * Get Courier Cart (with product details)
 */
export const getCourierCart = async (req, res) => {
  const userId = req.user.userId;

  try {
    const cartDoc = await CourierCart.findOne({ userId })
      .populate("items.merchantId", "shopName address enableCourierDelivery isOnline")
      .exec();

    if (!cartDoc || cartDoc.items.length === 0) {
      return res.status(200).json({
        success: true,
        totalItems: 0,
        items: [],
        courierDeliveryCharge: 40,
      });
    }

    const cart = cartDoc.toObject();

    for (const item of cart.items) {
      if (!item.productId) continue;
      const styleGroupId = item.productId.toString();
      const allSiblings = await ProductFlat.find({
        $or: [
          { styleGroupId },
          ...(mongoose.Types.ObjectId.isValid(styleGroupId) ? [{ _id: styleGroupId }] : [])
        ],
        isDeleted: { $ne: true }
      })
        .populate('categoryId')
        .populate('subCategoryId')
        .populate('brandId')
        .lean();
      const siblings = allSiblings.filter(v => matchesSize(v.size, item.size));
      if (siblings.length > 0) {
        const matched = siblings.find(
          (v) => v._id.toString() === item.variantId.toString() || generateColorVariantId(styleGroupId, v.color?.name) === item.variantId.toString()
        ) || siblings[0];

        const available = Math.max(0, (matched.stock || 0) - (matched.reservedStock || 0));
        item.productId = {
          ...matched,
          _id: styleGroupId, // Re-map _id to styleGroupId so routing/details lookups work
        };
        item.price = matched.price || 0;
        item.mrp = matched.mrp || 0;
        item.stockQuantity = available;
        item.isOutOfStock = available <= 0 || available < item.quantity;

        const allSizesQuery = {
          $or: [
            { styleGroupId: matched.styleGroupId || styleGroupId },
            ...(mongoose.Types.ObjectId.isValid(styleGroupId) ? [{ _id: styleGroupId }] : [])
          ],
          isDeleted: { $ne: true },
          isActive: { $ne: false }
        };
        if (matched.merchantId) {
          allSizesQuery.merchantId = matched.merchantId;
        }

        const allVariants = await ProductFlat.find(allSizesQuery)
          .select('_id size stock reservedStock price mrp color images')
          .lean();

        const colorMatched = matched.color?.name
          ? allVariants.filter(v => v.color?.name === matched.color.name)
          : allVariants;
        const finalList = colorMatched.length > 0 ? colorMatched : allVariants;

        item.availableSizes = finalList.map(v => ({
          variantId: v._id.toString(),
          size: v.size,
          stock: Math.max(0, (v.stock || 0) - (v.reservedStock || 0)),
          price: v.price || matched.price,
          mrp: v.mrp || matched.mrp,
          color: v.color,
          image: v.images?.[0]?.url || (typeof item.image === 'string' ? item.image : item.image?.url),
          isCurrentSize: v.size === item.size,
        })).sort(sortSizesHelper);
      } else {
        item.productId = null;
        item.price = 0;
        item.mrp = 0;
        item.stockQuantity = 0;
        item.isOutOfStock = true;
        item.availableSizes = [];
      }
    }

    let subtotal = 0;
    let mrpTotal = 0;

    const itemsWithDetails = cart.items.map(item => {
      const product = item.productId;

      const price = item.price || 0;
      const mrp = item.mrp || 0;

      subtotal += price * item.quantity;
      mrpTotal += mrp * item.quantity;

      return {
        ...item,
        price,
        mrp,
      };
    });

    const merchantTotals = {};
    itemsWithDetails.forEach(item => {
      const mKey = item.merchantId?._id?.toString() || item.merchantId?.toString();
      if (mKey) merchantTotals[mKey] = (merchantTotals[mKey] || 0) + (item.price * item.quantity);
    });
    const courierDeliveryCharge = 40;

    let mAppliedOffers = { appliedOffers: [], availableOffers: [], totalDiscount: 0, freeDelivery: false };
    try {
      mAppliedOffers = await findBestOffers(
        userId,
        {
          items: itemsWithDetails,
          subtotal,
          merchantTotals,
          totalDeliveryCharge: courierDeliveryCharge,
          totalReturnCharge: 0,
        },
        cart.couponCode,
        cart.selectedOffers,
        'courier'
      );
    } catch (e) {
      console.error('Offer engine error in courier cart:', e.message);
    }

    const finalDeliveryCharge = mAppliedOffers.freeDelivery ? 0 : courierDeliveryCharge;

    const serviceGST = 0;

    const totals = {
      subtotal,
      mrpTotal,
      discount: Math.round((mrpTotal - subtotal) + (mAppliedOffers.totalDiscount || 0)),
      courierDeliveryCharge: finalDeliveryCharge,
      serviceGST,
      totalPayable: Math.round(subtotal - (mAppliedOffers.totalDiscount || 0) + finalDeliveryCharge),
    };

    res.status(200).json({
      success: true,
      totalItems: itemsWithDetails.length,
      items: itemsWithDetails,
      totals,
      appliedOffers: mAppliedOffers,
    });
  } catch (err) {
    console.error("Get courier cart error:", err);
    res.status(500).json({ message: "Server error" });
  }
};

/**
 * Update courier cart item quantity
 */
export const updateCourierCartQuantity = async (req, res) => {
  try {
    const userId = req.user.userId;
    const { cartId, quantity } = req.body;

    if (!cartId || typeof quantity !== "number" || quantity < 1) {
      return res.status(400).json({ success: false, message: "Missing or invalid cartId or quantity" });
    }

    const cart = await CourierCart.findOne({ userId });
    if (!cart) return res.status(404).json({ success: false, message: "Cart not found" });

    const item = cart.items.id(cartId);
    if (!item) return res.status(404).json({ success: false, message: "Item not found in cart" });

    // Verify available stock
    const variantDoc = await ProductFlat.findOne({
      $or: [
        ...(item.variantId ? [{ _id: item.variantId }] : []),
        { styleGroupId: item.productId, size: item.size }
      ],
      size: item.size,
      isDeleted: { $ne: true }
    }).lean();

    if (variantDoc) {
      const available = Math.max(0, (variantDoc.stock || 0) - (variantDoc.reservedStock || 0));
      if (quantity > available) {
        return res.status(400).json({
          success: false,
          message: available > 0
            ? `Only ${available} items left in stock`
            : "This item is currently out of stock"
        });
      }
      item.stockQuantity = available;
    }

    item.quantity = quantity;
    await cart.save();

    return res.status(200).json({ success: true, message: "Quantity updated", updatedItem: item });
  } catch (error) {
    console.error("Error updating courier cart quantity:", error);
    return res.status(500).json({ success: false, message: "Server error" });
  }
};

/**
 * Delete item from courier cart
 */
export const deleteCourierCartItem = async (req, res) => {
  try {
    const { itemId } = req.params;

    const updatedCart = await CourierCart.findOneAndUpdate(
      { "items._id": itemId },
      { $pull: { items: { _id: itemId } } },
      { new: true }
    );

    if (!updatedCart) {
      return res.status(404).json({ success: false, message: "No matching item found in courier cart." });
    }

    return res.status(200).json({ success: true, message: "Item removed from courier cart", updatedCart });
  } catch (error) {
    console.error("Error deleting courier cart item:", error);
    res.status(500).json({ success: false, error: error.message });
  }
};

/**
 * Clear courier cart
 */
export const clearCourierCart = async (req, res) => {
  const userId = req.user.userId;
  try {
    const cart = await CourierCart.findOne({ userId });
    if (!cart) return res.status(404).json({ success: false, message: "Cart not found" });

    cart.items = [];
    await cart.save();

    res.status(200).json({ success: true, message: "Courier cart cleared" });
  } catch (error) {
    console.error("Error clearing courier cart:", error);
    res.status(500).json({ success: false, message: "Server error" });
  }
};

/**
 * Get courier cart item count
 */
export const getCourierCartCount = async (req, res) => {
  const userId = req.user.userId;
  try {
    const cart = await CourierCart.findOne({ userId }).lean();

    if (!cart) {
      return res.status(200).json({ success: true, totalItems: 0, items: [] });
    }

    const itemsWithVariant = [];
    for (const item of cart.items) {
      if (!item.productId) continue;
      const styleGroupId = item.productId.toString();
      const siblings = await ProductFlat.find({ styleGroupId, size: item.size, isDeleted: { $ne: true } }).lean();
      const matched = siblings.find(
        (v) => (v._id?.toString() === item.variantId?.toString()) ||
          (v.color?.name && generateColorVariantId(styleGroupId, v.color.name) === item.variantId?.toString())
      ) || siblings[0];

      itemsWithVariant.push({
        ...item,
        productId: styleGroupId,
        price: matched?.price || null,
        mrp: matched?.mrp || null,
      });
    }
    return res.status(200).json({
      success: true,
      totalItems: itemsWithVariant.length,
      items: itemsWithVariant,
    });
  } catch (err) {
    console.error("Get courier cart count error:", err.message);
    res.status(500).json({ message: "Server error" });
  }
};

// --- Manual Offer Selection ---

export const selectOfferCourier = async (req, res) => {
  const userId = req.user.userId;
  const { offerId, targetItemIds } = req.body;

  if (!offerId) {
    return res.status(400).json({ success: false, message: 'offerId is required' });
  }

  try {
    const cart = await CourierCart.findOne({ userId });
    if (!cart) return res.status(404).json({ success: false, message: 'Cart not found' });

    // Clear coupon and enforce single selected offer
    cart.couponCode = null;
    cart.selectedOffers = [{ offerId, targetItemIds: targetItemIds || [] }];

    await cart.save();

    res.status(200).json({ success: true, message: 'Offer selected', selectedOffers: cart.selectedOffers });
  } catch (error) {
    console.error("Select offer error:", error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

export const deselectOfferCourier = async (req, res) => {
  const userId = req.user.userId;
  const { offerId } = req.body;

  if (!offerId) {
    return res.status(400).json({ success: false, message: 'offerId is required' });
  }

  try {
    const cart = await CourierCart.findOne({ userId });
    if (!cart) return res.status(404).json({ success: false, message: 'Cart not found' });

    cart.selectedOffers = cart.selectedOffers.filter(o => o.offerId.toString() !== offerId.toString());

    // Also clear couponCode if this is the active coupon offer
    const offer = await Offer.findById(offerId);
    if (offer && offer.requiresCoupon && cart.couponCode && cart.couponCode.toUpperCase() === offer.couponCode.toUpperCase()) {
      cart.couponCode = null;
    }

    await cart.save();

    res.status(200).json({ success: true, message: 'Offer deselected', selectedOffers: cart.selectedOffers });
  } catch (error) {
    console.error("Deselect offer error:", error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};
