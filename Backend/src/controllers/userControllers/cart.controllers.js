import Cart from "../../models/cart.model.js";
import mongoose from "mongoose";
import { log } from "console";
import Address from '../../models/address.model.js'
import { calculateDeliveryCharge } from '../../helperFns/deliveryChargeFns.js'
import AppConfig from "../../models/appConfig.model.js";
import CourierCart from "../../models/courierCart.model.js";
import { findBestOffers } from '../../services/offerEngine.js';
import Offer from "../../models/offer.model.js";
import ProductFlat from '../../models/productFlat.model.js';
import { generateColorVariantId } from '../../utils/variantAdapter.js';
import Warehouse from '../../models/warehouse.model.js';
import { isBackendInTestMode, isTestMerchant } from '../../helperFns/testModeHelper.js';
import { isWarehouseLive } from '../../helperFns/nearbyStoreHelper.js';
import { normalizeSize } from '../../helperFns/sizeNormalizer.js';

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

export const addToCart = async (req, res) => {
  const userId = req.user.userId;
  const { productId, variantId, size, quantity, merchantId, image, source } = req.body;
  const effectiveMerchantId = merchantId || (source === 'warehouse' ? 'flashmart' : null);

  if (!productId || !variantId || !size || !quantity || (!effectiveMerchantId && source !== 'warehouse') || !image) {
    return res.status(400).json({ message: "Missing required fields" });
  }

  try {
    let sizeObjStock = 0;
    let targetCatName = '';
    let isWarehouseItem = source === 'warehouse';
    let warehouseIdObj = null;

    const matchingFlatVariants = await ProductFlat.find({
      $or: [
        { styleGroupId: productId },
        ...(mongoose.Types.ObjectId.isValid(productId) ? [{ _id: productId }] : []),
        ...(mongoose.Types.ObjectId.isValid(variantId) ? [{ _id: variantId }] : []),
      ],
      isDeleted: { $ne: true }
    }).populate('categoryId');
    const sizeMatches = matchingFlatVariants.filter(v => matchesSize(v.size, size));
    const matchedDoc = sizeMatches.find(v => 
      v._id.toString() === variantId ||
      generateColorVariantId(v.styleGroupId || productId, v.color?.name) === variantId
    ) || sizeMatches[0];

    if (!matchedDoc) {
      return res.status(404).json({ message: "Product not found" });
    }

    if (matchedDoc.source === 'warehouse') {
      isWarehouseItem = true;
      warehouseIdObj = matchedDoc.warehouseId;
    }

    const availableStock = Math.max(0, matchedDoc.stock - (matchedDoc.reservedStock || 0));
    if (availableStock < quantity) {
      return res.status(400).json({
        message: availableStock > 0
          ? `Only ${availableStock} items left in stock`
          : "This item is currently out of stock"
      });
    }
    sizeObjStock = availableStock;
    targetCatName = matchedDoc.categoryId?.name?.toLowerCase() || '';

    let cart = await Cart.findOne({ userId });

    const targetMult = (targetCatName === 'footwear') ? 2 : 1;

    if (cart) {
      const productIds = cart.items.map(i => i.productId);
      
      const products = await ProductFlat.find({ styleGroupId: { $in: productIds } }).populate('categoryId').lean();
      
      const productMap = products.reduce((acc, p) => { 
        const key = p.styleGroupId ? p.styleGroupId.toString() : p._id.toString();
        acc[key] = p; 
        return acc; 
      }, {});

      // Only count items with the SAME source type (warehouse vs shop) for the limit
      // Warehouse items have their own limit separate from merchant store items
      const itemSource = isWarehouseItem ? 'warehouse' : 'shop';
      const currentMerchantQty = cart.items
        .filter(item => {
          const sameSource = (item.source || 'shop') === itemSource;
          if (isWarehouseItem) {
            // For warehouse items, count all warehouse items (regardless of merchantId)
            return sameSource;
          }
          // For store items, count only store items from the same merchant
          return sameSource && item.merchantId && effectiveMerchantId && item.merchantId.toString() === effectiveMerchantId.toString();
        })
        .reduce((sum, item) => {
          const p = productMap[item.productId.toString()];
          const catName = p?.categoryId?.name?.toLowerCase();
          const mult = (catName === 'footwear') ? 2 : 1;
          return sum + (item.quantity * mult);
        }, 0);

      if (currentMerchantQty + (quantity * targetMult) > 6) {
        const sourceLabel = isWarehouseItem ? 'FlashMart' : 'Try & Buy';
        return res.status(400).json({ message: `You can only have up to 6 ${sourceLabel} item slots per merchant (Footwear items count as 2 slots).` });
      }
    } else {
      if ((quantity * targetMult) > 6) {
        return res.status(400).json({ message: "You can only have up to 6 item slots per merchant (Footwear items count as 2 slots)." });
      }
    }

    const effectiveVariantId = matchedDoc._id;

    if (!cart) {
      cart = new Cart({
        userId,
        items: [{
          productId,
          variantId: effectiveVariantId,
          size,
          quantity,
          stockQuantity: sizeObjStock,
          merchantId: isWarehouseItem ? (matchedDoc.merchantId || matchedDoc.sourceMerchantId || null) : effectiveMerchantId,
          image: typeof image === 'string' ? { url: image } : image,
          source: isWarehouseItem ? 'warehouse' : 'shop',
          warehouseId: warehouseIdObj,
          warehouseProductId: isWarehouseItem ? productId : null,
        }],
      });
    } else {
      const existingItem = cart.items.find(item =>
        item.productId?.toString() === productId &&
        (item.variantId?.toString() === effectiveVariantId.toString() || item.variantId?.toString() === variantId) &&
        item.size === size &&
        (isWarehouseItem ? item.source === 'warehouse' : item.source !== 'warehouse')
      );

      if (existingItem) {
        if ((existingItem.quantity + quantity) > sizeObjStock) {
          const itemText = sizeObjStock === 1 ? '1 item' : `${sizeObjStock} items`;
          return res.status(400).json({ 
            message: `Only ${itemText} available for size ${size}, and you already have ${existingItem.quantity} in your bag.` 
          });
        }
        existingItem.quantity += quantity;
        existingItem.stockQuantity = sizeObjStock;
        existingItem.variantId = effectiveVariantId;
      } else {
        cart.items.push({
          productId,
          variantId: effectiveVariantId,
          size,
          quantity,
          stockQuantity: sizeObjStock,
          merchantId: isWarehouseItem ? (matchedDoc.merchantId || matchedDoc.sourceMerchantId || null) : effectiveMerchantId,
          image: typeof image === 'string' ? { url: image } : image,
          source: isWarehouseItem ? 'warehouse' : 'shop',
          warehouseId: warehouseIdObj,
          warehouseProductId: isWarehouseItem ? productId : null,
        });
      }
      cart.updatedAt = new Date();
    }

    await cart.save();
    res.status(200).json({ success: true, message: "Product added to cart", cart });
  } catch (err) {
    console.error("Add to cart error:", err);
    res.status(500).json({ message: "Server error" });
  }
};

export const getCartCount = async (req, res) => {
  const userId = req.user.userId;
  try {
    const cart = await Cart.findOne({ userId }).lean();
    if (!cart) {
      return res.status(200).json({
        success: true,
        totalCarts: 0,
        totalItems: 0,
        items: [],
      });
    }

    const itemsWithVariant = [];
    for (const item of cart.items) {
        if (!item.productId) continue;
        const styleGroupId = item.productId.toString();
        const allSiblings = await ProductFlat.find({
          $or: [
            { styleGroupId },
            ...(mongoose.Types.ObjectId.isValid(styleGroupId) ? [{ _id: styleGroupId }] : [])
          ],
          isDeleted: { $ne: true }
        }).lean();
        const siblings = allSiblings.filter(v => matchesSize(v.size, item.size));
        const matched = siblings.find(
          (v) => v._id.toString() === item.variantId.toString() || generateColorVariantId(styleGroupId, v.color?.name) === item.variantId.toString()
        ) || siblings[0];

        itemsWithVariant.push({
          ...item,
          productId: styleGroupId,
          price: matched?.price || null,
          mrp: matched?.mrp || null,
        });
      }
      const merchantSet = new Set(cart.items.map(i => i.merchantId?.toString()));
      return res.status(200).json({
        success: true,
        totalCarts: merchantSet.size,
        totalItems: itemsWithVariant.length,
        items: itemsWithVariant,
      });
  } catch (err) {
    console.error("Get cart count error:", err.message);
    res.status(500).json({ message: "Server error" });
  }
};

export const getCart = async (req, res) => {
  const userId = req.user.userId;
  const { addressId, latitude, longitude, serviceable, deliveryTip = 0 } = req.body;

  try {
    let cartQuery = Cart.findOne({ userId })
      .populate("items.merchantId", "shopName address isOnline logo");

    const cartDoc = await cartQuery.exec();

    if (!cartDoc || cartDoc.items.length === 0) {
      return res.status(200).json({
        success: true,
        totalItems: 0,
        merchantCarts: [],
        items: [],
        deliveryDetails: null,
      });
    }

    const cart = cartDoc.toObject();

    for (const item of cart.items) {
      if (!item.productId && !item.warehouseProductId) continue;

      if (item.source === 'warehouse') {
        const whCandidates = await ProductFlat.find({
          $or: [{ styleGroupId: item.warehouseProductId }, { _id: item.variantId }]
        }).lean();
        const whProduct = (item.size
          ? whCandidates.find(v => matchesSize(v.size, item.size))
          : null) || whCandidates[0] || null;
        if (whProduct) {
          const available = Math.max(0, (whProduct.stock || 0) - (whProduct.reservedStock || 0));
          item.productId = whProduct;
          item.price = whProduct.price || 0;
          item.mrp = whProduct.mrp || 0;
          item.stockQuantity = available;
          item.isOutOfStock = available <= 0 || available < item.quantity;
          item.merchantId = whProduct.merchantId;

          const whVariants = await ProductFlat.find({
            $or: [
              { styleGroupId: whProduct.styleGroupId },
              ...(mongoose.Types.ObjectId.isValid(whProduct.styleGroupId) ? [{ _id: whProduct.styleGroupId }] : [])
            ],
            source: 'warehouse',
            isDeleted: { $ne: true },
            isActive: { $ne: false }
          }).select('_id size stock reservedStock price mrp color images').lean();

          const colorMatched = whProduct.color?.name
            ? whVariants.filter(v => v.color?.name === whProduct.color.name)
            : whVariants;
          const finalWhList = colorMatched.length > 0 ? colorMatched : whVariants;

          item.availableSizes = finalWhList.map(v => ({
            variantId: v._id.toString(),
            size: v.size,
            stock: Math.max(0, (v.stock || 0) - (v.reservedStock || 0)),
            price: v.price || whProduct.price,
            mrp: v.mrp || whProduct.mrp,
            color: v.color,
            image: v.images?.[0]?.url || (typeof item.image === 'string' ? item.image : item.image?.url),
            isCurrentSize: v.size === item.size,
          })).sort(sortSizesHelper);
        } else {
          item.price = 0;
          item.mrp = 0;
          item.stockQuantity = 0;
          item.isOutOfStock = true;
          item.availableSizes = [];
        }
        continue;
      }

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
          _id: styleGroupId,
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

    const config = await AppConfig.getConfig();
    let selectedAddress = null;
    if (addressId) {
      selectedAddress = await Address.findById(addressId).lean();
    }
    if (!selectedAddress && latitude !== undefined && longitude !== undefined) {
      selectedAddress = {
        _id: "temporary",
        addressType: "Current Location",
        location: {
          type: "Point",
          coordinates: [Number(longitude), Number(latitude)]
        },
        latitude: Number(latitude),
        longitude: Number(longitude)
      };
    }

    let defaultWarehouse = null;
    const liveWarehouseMap = new Map();
    if (cart.items.some(i => i.source === 'warehouse')) {
      const allWh = await Warehouse.find({}).select('_id address isActive isOnline').lean();
      for (const w of allWh) {
        liveWarehouseMap.set(w._id.toString(), w);
      }
      defaultWarehouse = allWh.find(w => isWarehouseLive(w)) || null;
    }

    const merchantGroupMap = {};
    for (const item of cart.items) {
      const product = item.productId;
      let merchant = item.merchantId;
      let merchantKey = merchant?._id?.toString() || item.merchantId?.toString() || 'unknown';

      if (item.source === 'warehouse') {
        const itemWh = item.warehouseId ? liveWarehouseMap.get(item.warehouseId.toString()) : defaultWarehouse;
        const whOnline = itemWh ? isWarehouseLive(itemWh) : Boolean(defaultWarehouse);
        merchantKey = 'flashmart';
        merchant = {
          _id: 'flashmart',
          shopName: 'FF FlashMart',
          isOnline: whOnline,
          isActive: whOnline,
          status: whOnline ? 'active' : 'offline',
          logo: null,
          address: (itemWh || defaultWarehouse)?.address || null,
        };
      }
      
      const price = item.price || 0;
      const mrp = item.mrp || 0;

      if (!merchantGroupMap[merchantKey]) {
        merchantGroupMap[merchantKey] = { merchant, items: [] };
      }
      merchantGroupMap[merchantKey].items.push({ ...item, price, mrp });
    }

    const merchantCarts = [];
    let globalTotalItems = 0;
    const allItems = [];
    const allDeliveryDetails = [];

    const inTestMode = await isBackendInTestMode();

    for (const [merchantKey, group] of Object.entries(merchantGroupMap)) {
      const { merchant, items } = group;
      globalTotalItems += items.length;

      const isTestMerch = inTestMode && (isTestMerchant(merchantKey) || isTestMerchant(merchant));

      let deliveryInfo = null;
      if (isTestMerch) {
        deliveryInfo = {
          merchantId: merchant?._id || merchantKey,
          shopName: merchant?.shopName || 'SB Fashion',
          distanceKm: 1.5,
          deliveryCharge: 0,
          returnCharge: 0,
          estimatedTime: 25,
          isEligibleForTryBuy: true,
          message: null
        };
        allDeliveryDetails.push(deliveryInfo);
      } else if (selectedAddress && merchant && merchant.address) {
        let userCoords = selectedAddress.location?.coordinates;
        if (!userCoords || userCoords.length < 2) {
          if (selectedAddress.longitude !== undefined && selectedAddress.latitude !== undefined) {
            userCoords = [selectedAddress.longitude, selectedAddress.latitude];
          }
        }
        let merchantCoords = merchant.address?.location?.coordinates;
        if (!merchantCoords || merchantCoords.length < 2) {
          if (merchant.address?.longitude !== undefined && merchant.address?.latitude !== undefined) {
            merchantCoords = [merchant.address.longitude, merchant.address.latitude];
          }
        }
        if (userCoords && merchantCoords && userCoords.length >= 2 && merchantCoords.length >= 2) {
          const { displacementKm, roadDistanceKm, deliveryCharge, returnCharge, estimatedTime } = await calculateDeliveryCharge({
            userCoords,
            merchantCoords,
            deliveryPerKmRate: config.deliveryPerKmRate,
            returnPerKmRate: config.returnPerKmRate,
            waitingCharge: config.waitingCharge
          });
          const TRY_BUY_RADIUS = config.tryAndBuyRadius;
          const isEligibleForTryBuy = roadDistanceKm <= TRY_BUY_RADIUS;
          deliveryInfo = {
            merchantId: merchant._id,
            shopName: merchant.shopName,
            distanceKm: roadDistanceKm,
            deliveryCharge,
            returnCharge,
            estimatedTime,
            isEligibleForTryBuy,
            message: isEligibleForTryBuy ? null : `Merchant is beyond ${TRY_BUY_RADIUS}km for Try & Buy`
          };
          allDeliveryDetails.push(deliveryInfo);
        }
      }

      const enrichedItems = items.map(item => ({ ...item, merchantDelivery: deliveryInfo }));
      allItems.push(...enrichedItems);

      let mSubtotal = 0;
      let mMrpTotal = 0;
      for (const item of items) {
        mSubtotal += item.price * item.quantity;
        mMrpTotal += item.mrp * item.quantity;
      }

      const mDeliveryCharge = Math.round(deliveryInfo?.deliveryCharge || 0);
      const mReturnCharge = Math.round(deliveryInfo?.returnCharge || 0);
      const tip = Math.round(Number(deliveryTip) || 0);
      const mServiceGST = 0;
      // In Try & Buy, upfront payable is ₹0 (all fees settled post-trial)
      const mUpfrontPayable = 0;

      const mTotals = {
        subtotal: Math.round(mSubtotal),
        mrpTotal: Math.round(mMrpTotal),
        discount: Math.round(mMrpTotal - mSubtotal),
        totalDeliveryCharge: mDeliveryCharge,
        totalReturnCharge: mReturnCharge,
        deliveryTip: tip,
        serviceGST: mServiceGST,
        totalUpfrontPayable: 0,
        finalTotal: Math.round(mSubtotal + mDeliveryCharge + mReturnCharge + tip + mServiceGST),
      };

      let mAppliedOffers = { appliedOffers: [], totalDiscount: 0, freeDelivery: false };
      try {
        const merchantTotals = {};
        merchantTotals[merchantKey] = mSubtotal;
        for (const it of enrichedItems) {
          const itMid = it.merchantId?._id?.toString() || it.merchantId?.toString();
          if (itMid) {
            merchantTotals[itMid] = (merchantTotals[itMid] || 0) + (it.price || 0) * (it.quantity || 1);
          }
        }
        mAppliedOffers = await findBestOffers(
          userId,
          { items: enrichedItems, subtotal: mSubtotal, merchantTotals, totalDeliveryCharge: mDeliveryCharge, totalReturnCharge: mReturnCharge },
          cart.couponCode,
          cart.selectedOffers,
          'try_and_buy'
        );
        if (mAppliedOffers && (mAppliedOffers.freeDelivery || mAppliedOffers.freeReturn)) {
          mTotals.totalDeliveryCharge = mAppliedOffers.freeDelivery ? 0 : mDeliveryCharge;
          mTotals.totalReturnCharge = (mAppliedOffers.freeReturn || mAppliedOffers.freeDelivery) ? 0 : mReturnCharge;
          mTotals.serviceGST = 0;
          mTotals.totalUpfrontPayable = 0;
          mTotals.finalTotal = Math.max(0, Math.round(mSubtotal - (mAppliedOffers.totalDiscount || 0) + mTotals.totalDeliveryCharge + mTotals.totalReturnCharge + tip));
        } else {
          mTotals.totalUpfrontPayable = 0;
          mTotals.finalTotal = Math.max(0, Math.round(mSubtotal - (mAppliedOffers.totalDiscount || 0) + mDeliveryCharge + mReturnCharge + tip + mServiceGST));
        }
        mTotals.discount = Math.round((mMrpTotal - mSubtotal) + (mAppliedOffers.totalDiscount || 0));
        mTotals.rawDeliveryCharge = mDeliveryCharge;
        mTotals.rawReturnCharge = mReturnCharge;
        mTotals.freeDelivery = Boolean(mAppliedOffers?.freeDelivery);
        mTotals.freeReturn = Boolean(mAppliedOffers?.freeReturn || mAppliedOffers?.freeDelivery);
        mTotals.freeWaiting = Boolean(mAppliedOffers?.freeWaiting || mAppliedOffers?.freeDelivery);
      } catch (offerErr) {
        console.error('Offer engine error:', offerErr.message);
      }

      merchantCarts.push({
        merchantId: merchantKey,
        merchantDetails: {
          _id: merchant?._id,
          shopName: merchant?.shopName,
          isOnline: isTestMerch ? true : merchant?.isOnline,
          isActive: isTestMerch ? true : merchant?.isActive,
          status: isTestMerch ? 'active' : merchant?.status,
          logo: merchant?.logo
        },
        items: enrichedItems,
        deliveryDetails: deliveryInfo,
        totals: mTotals,
        appliedOffers: mAppliedOffers,
      });
    }

    return res.status(200).json({
      success: true,
      totalItems: globalTotalItems,
      merchantCarts,
      items: allItems,
      deliveryDetails: allDeliveryDetails.length > 0 ? allDeliveryDetails : null,
      address: selectedAddress,
      serviceable: inTestMode ? true : !!(selectedAddress && serviceable),
    });
  } catch (err) {
    console.error("Get cart error:", err);
    res.status(500).json({ success: false, message: "Server error" });
  }
};

export const clearCart = async (req, res) => {
  const userId = req.user.userId;
  const { merchantId } = req.query;

  try {
    const cart = await Cart.findOne({ userId });
    if (!cart) return res.status(404).json({ success: false, message: 'Cart not found' });

    if (merchantId) {
      // Clear only items for this specific merchant or flashmart
      if (merchantId === 'flashmart') {
        cart.items = cart.items.filter(item => item.source !== 'warehouse' && item.merchantId);
      } else {
        cart.items = cart.items.filter(item => !item.merchantId || item.merchantId.toString() !== merchantId.toString());
      }
      // Also clear any selected offers that are only for these items (optional/future)
    } else {
      // Clear entire cart
      cart.items = [];
      cart.selectedOffers = [];
      cart.couponCode = null;
    }

    await cart.save();
    res.status(200).json({ success: true, message: merchantId ? 'Merchant items cleared' : 'Cart cleared' });
  } catch (error) {
    console.error('Error clearing cart:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

export const deleteCartItem = async (req, res) => {
  try {
    const { itemId } = req.params;
    const updatedCart = await Cart.findOneAndUpdate({ "items._id": itemId }, { $pull: { items: { _id: itemId } } }, { new: true });
    if (!updatedCart) return res.status(404).json({ success: false, message: "No matching item found in cart." });
    return res.status(200).json({ success: true, message: "Item removed from cart successfully", updatedCart });
  } catch (error) {
    console.error("Error deleting cart item:", error);
    res.status(500).json({ success: false, error: error.message });
  }
};

export const updateCartQuantity = async (req, res) => {
  try {
    const userId = req.user.userId;
    const { cartId, quantity } = req.body;
    if (!cartId || typeof quantity !== "number" || quantity < 1) return res.status(400).json({ success: false, message: 'Missing or invalid cartId or quantity' });
    const cart = await Cart.findOne({ userId });
    if (!cart) return res.status(404).json({ success: false, message: 'Cart not found' });
    const item = cart.items.id(cartId);
    if (!item) return res.status(404).json({ success: false, message: 'Item not found in cart' });

    const merchantId = item.merchantId ? item.merchantId.toString() : 'flashmart';
    
    const productIds = cart.items.map(i => i.productId);
    
    const products = await ProductFlat.find({ styleGroupId: { $in: productIds } }).populate('categoryId').lean();
    
    const productMap = products.reduce((acc, p) => { 
      const key = p.styleGroupId ? p.styleGroupId.toString() : p._id.toString();
      acc[key] = p; 
      return acc; 
    }, {});

    const itemSource = item.source || 'shop';
    const isWarehouseItem = itemSource === 'warehouse';

    const currentMerchantQtyExcludingThisItem = cart.items
      .filter(i => {
        if (i._id.toString() === cartId) return false;
        const sameSource = (i.source || 'shop') === itemSource;
        if (isWarehouseItem) {
          return sameSource;
        }
        return sameSource && i.merchantId && i.merchantId.toString() === merchantId;
      })
      .reduce((sum, i) => {
        const p = productMap[i.productId.toString()];
        const catName = p?.categoryId?.name?.toLowerCase();
        const mult = (catName === 'footwear') ? 2 : 1;
        return sum + (i.quantity * mult);
      }, 0);

    const targetProduct = productMap[item.productId.toString()];
    const targetCatName = targetProduct?.categoryId?.name?.toLowerCase();
    const targetMult = (targetCatName === 'footwear') ? 2 : 1;

    if (currentMerchantQtyExcludingThisItem + (quantity * targetMult) > 6) {
      const sourceLabel = isWarehouseItem ? 'FlashMart' : 'Try & Buy';
      return res.status(400).json({ success: false, message: `You can only have up to 6 ${sourceLabel} item slots per merchant (Footwear items count as 2 slots).` });
    }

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
            : 'This item is currently out of stock' 
        });
      }
      item.stockQuantity = available;
    }

    item.quantity = quantity;
    await cart.save();
    return res.status(200).json({ success: true, message: 'Quantity updated', updatedItem: item });
  } catch (error) {
    console.error('Error updating cart quantity:', error);
    return res.status(500).json({ success: false, message: 'Server error' });
  }
};

export const moveToCourier = async (req, res) => {
  const userId = req.user.userId;
  const { merchantId, itemId } = req.body;
  try {
    let cart = await Cart.findOne({ userId });
    if (!cart) return res.status(404).json({ success: false, message: "Cart not found" });
    let itemsToMove = [];
    if (merchantId) {
      if (merchantId === 'flashmart') {
        itemsToMove = cart.items.filter(item => item.source === 'warehouse' || !item.merchantId);
        cart.items = cart.items.filter(item => item.source !== 'warehouse' && item.merchantId);
      } else {
        itemsToMove = cart.items.filter(item => item.merchantId && item.merchantId.toString() === merchantId);
        cart.items = cart.items.filter(item => !item.merchantId || item.merchantId.toString() !== merchantId);
      }
    } else if (itemId) {
      const itemIndex = cart.items.findIndex(item => item._id.toString() === itemId);
      if (itemIndex > -1) { itemsToMove = [cart.items[itemIndex]]; cart.items.splice(itemIndex, 1); }
    }
    if (itemsToMove.length === 0) return res.status(404).json({ success: false, message: "No items found to move" });
    let courierCart = await CourierCart.findOne({ userId });
    if (!courierCart) courierCart = new CourierCart({ userId, items: [] });
    for (const item of itemsToMove) {
      const existingItem = courierCart.items.find(ci => ci.productId.toString() === item.productId.toString() && ci.variantId.toString() === item.variantId.toString() && ci.size === item.size);
      if (existingItem) existingItem.quantity += item.quantity;
      else courierCart.items.push({ productId: item.productId, variantId: item.variantId, size: item.size, quantity: item.quantity, merchantId: item.merchantId, image: item.image, stockQuantity: item.stockQuantity });
    }
    await cart.save();
    await courierCart.save();
    res.status(200).json({ success: true, message: "Items moved to courier cart" });
  } catch (error) {
    console.error("Move to courier error:", error);
    res.status(500).json({ success: false, message: "Server error" });
  }
};

export const selectOffer = async (req, res) => {
  const userId = req.user.userId;
  const { offerId, targetItemIds } = req.body;
  if (!offerId) return res.status(400).json({ success: false, message: 'offerId is required' });
  try {
    const cart = await Cart.findOne({ userId });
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

export const deselectOffer = async (req, res) => {
  const userId = req.user.userId;
  const { offerId } = req.body;
  if (!offerId) return res.status(400).json({ success: false, message: 'offerId is required' });
  try {
    const cart = await Cart.findOne({ userId });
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
