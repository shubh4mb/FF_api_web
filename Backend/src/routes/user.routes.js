import express from 'express';
import { googleLogin, signup } from '../controllers/userControllers/authControllers.js';
import { newArrivals, productsDetails, getFilteredProducts, getRelatedProducts, getSearchSuggestions, getAvailableSizes, getProductsByMerchantId, getYouMayLikeProducts, getProductsBatch, trendingProducts, recommendedProducts, getCourierProducts, getCollectionProductsByMerchant } from '../controllers/userControllers/product.controllers.js';
import { phoneLogin, addPushToken } from '../controllers/userControllers/authControllers.js';
import { addToCart, getCart, clearCart, updateCartQuantity, deleteCartItem, getCartCount, moveToCourier, selectOffer, deselectOffer } from '../controllers/userControllers/cart.controllers.js';
import { addToCourierCart, getCourierCart, clearCourierCart, updateCourierCartQuantity, deleteCourierCartItem, getCourierCartCount, selectOfferCourier, deselectOfferCourier } from '../controllers/userControllers/courierCart.controllers.js';
import { authMiddleware, authMiddlewareOptional } from '../middleware/jwtAuth.js';
import { getAllOrders, initiateReturn, updateOrderCoupon, getOrderById, createRazorpayOrder, verifyPayment, getPaymentStatus, createFinalPaymentRazorpayOrder, verifyFinalPayment, verifyFinalPaymentCod, cancelOrder, reportUnresponsiveRider, downloadOrderInvoice } from '../controllers/userControllers/order.controllers.js';
import { getOrderMessages, sendOrderMessage, updateOrderRiderInstructions } from '../controllers/shared/orderChat.controllers.js';
import { body } from 'express-validator'
import { createAddress, getAllAddresses, getSingleAddress, updateAddress, deleteAddress } from '../controllers/userControllers/address.controllers.js';
import {
  addToWishlist,
  removeFromWishlist,
  getMyWishlist,
  getMyWishlistIds,
  syncWishlistBatch,
} from '../controllers/userControllers/wishlist.controllers.js';
import { addToRecentlyViewed, getMyRecentlyViewed } from '../controllers/userControllers/recentlyViewed.controllers.js';
import { getNearbyMerchants } from '../controllers/userControllers/merchant.controllers.js';
import { subscribeKidsWaitlist, getKidsWaitlistStatus } from '../controllers/userControllers/kidsWaitlist.controllers.js';

import { checkDeliveryAvailability } from '../controllers/adminControllers/zone.controllers.js';
import { resolveNearbyMerchants } from '../middleware/nearbyMerchants.middleware.js';
import Notification from "../models/notification.model.js";
import User from "../models/user.model.js";
import Order from "../models/order.model.js";
import CourierOrder from "../models/courierOrder.model.js";
import Address from "../models/address.model.js";
import Cart from "../models/cart.model.js";
import CourierCart from "../models/courierCart.model.js";
import Wishlist from "../models/wishlist.model.js";
import { getWalletDetails } from "../helperFns/walletHelper.js";

import userBannerRoutes from './userBanner.routes.js';
import { getCollectionsForHome, getCollectionDetails } from '../controllers/userControllers/collection.controllers.js';
import { getHomeFeed } from '../controllers/userControllers/home.controllers.js';
import { getReferralStats } from '../controllers/userControllers/referral.controllers.js';
import { getAppVersionPolicy, getSystemStatus, getPromotions } from '../controllers/adminControllers/appConfig.controllers.js';

const router = express.Router();

/**
 * @swagger
 * tags:
 *   name: User
 *   description: User-facing APIs for products, cart, wishlist, and orders
 */

// ── App Version Policy & System Status (Public) ──
router.get('/app-version', getAppVersionPolicy);
router.get('/system-status', getSystemStatus);
router.get('/promotions', getPromotions);

router.use('/banners', userBannerRoutes);

// ── Aggregated Home Feed ──
router.get('/home-feed', authMiddlewareOptional, resolveNearbyMerchants, getHomeFeed);

// ── Notifications ──

/**
 * @swagger
 * /api/user/notifications:
 *   get:
 *     summary: Get user notifications
 *     tags: [User]
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       200:
 *         description: List of notifications
 */
router.get("/notifications", authMiddleware, async (req, res) => {
  try {
    const userId = req.user.userId;
    const notifications = await Notification.find({ userId })
      .sort({ createdAt: -1 })
      .limit(30)
      .lean();
    return res.status(200).json({ success: true, notifications });
  } catch (err) {
    console.error("Get notifications error:", err);
    return res.status(500).json({ message: "Failed to fetch notifications" });
  }
});

router.patch("/notifications/:id", authMiddleware, async (req, res) => {
  try {
    const notification = await Notification.findOneAndUpdate(
      { _id: req.params.id, userId: req.user.userId },
      { read: true },
      { new: true }
    );
    if (!notification) return res.status(404).json({ message: "Not found" });
    return res.status(200).json({ success: true, notification });
  } catch (err) {
    console.error("Mark read error:", err);
    return res.status(500).json({ message: "Failed to update notification" });
  }
});

router.patch("/notifications/read-all", authMiddleware, async (req, res) => {
  try {
    await Notification.updateMany(
      { userId: req.user.userId, read: false },
      { read: true }
    );
    return res.status(200).json({ success: true, message: "All marked as read" });
  } catch (err) {
    return res.status(500).json({ message: "Failed to update" });
  }
});

// ── Wallet ──

/**
 * @swagger
 * /api/user/wallet:
 *   get:
 *     summary: Get user wallet details
 *     tags: [User]
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       200:
 *         description: Wallet details
 */
router.get("/wallet", authMiddleware, async (req, res) => {
  try {
    const details = await getWalletDetails("user", req.user.userId);
    return res.status(200).json({ success: true, ...details });
  } catch (err) {
    console.error("Get wallet error:", err);
    return res.status(500).json({ message: "Failed to fetch wallet" });
  }
});

/**
 * @swagger
 * /api/user/googleLogin:
 *   post:
 *     summary: User login with Google
 *     tags: [User]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [idToken]
 *             properties:
 *               idToken:
 *                 type: string
 *     responses:
 *       200:
 *         description: Login successful
 */
router.post('/googleLogin', googleLogin);

/**
 * @swagger
 * /api/user/signup:
 *   post:
 *     summary: User registration
 *     tags: [User]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [name, email, password]
 *             properties:
 *               name: { type: string }
 *               email: { type: string }
 *               password: { type: string }
 *     responses:
 *       201:
 *         description: User registered
 */
router.post('/signup', signup);

/**
 * @swagger
 * /api/user/phoneLogin:
 *   post:
 *     summary: User login with phone
 *     tags: [User]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [phone, otp]
 *             properties:
 *               phone: { type: string }
 *               otp: { type: string }
 *     responses:
 *       200:
 *         description: Login successful
 */
router.post('/phoneLogin', phoneLogin)
router.post('/checkDeliveryAvailability', checkDeliveryAvailability);
router.get('/merchants/nearby', authMiddlewareOptional, resolveNearbyMerchants, getNearbyMerchants);

router.put('/push-token', authMiddleware, addPushToken);

router.get("/profile", authMiddleware, async (req, res) => {
  try {
    const user = await User.findById(req.user.userId).select("-password");
    if (!user) {
      return res.status(404).json({ message: "User not found" });
    }
    return res.status(200).json({ success: true, user });
  } catch (err) {
    console.error("Get profile error:", err);
    return res.status(500).json({ message: "Failed to fetch profile" });
  }
});

// ── Referral Stats ──
router.get("/referral-stats", authMiddleware, getReferralStats);

router.put("/profile/phone", authMiddleware, async (req, res) => {
  try {
    const { phoneNumber } = req.body;
    if (!phoneNumber || phoneNumber.length !== 10) {
      return res.status(400).json({ message: "Valid 10-digit phone number is required" });
    }
    
    // Check if phone number is already taken
    const existingUser = await User.findOne({ phoneNumber });
    if (existingUser) {
      return res.status(400).json({ message: "Phone number is already registered to another account" });
    }

    const user = await User.findByIdAndUpdate(
      req.user.userId,
      { phoneNumber },
      { new: true }
    );
    if (!user) {
      return res.status(404).json({ message: "User not found" });
    }
    return res.status(200).json({ success: true, user, message: "Phone number updated successfully" });
  } catch (err) {
    console.error("Update phone error:", err);
    return res.status(500).json({ message: "Failed to update phone number" });
  }
});

// ── Delete Account (Apple Guideline 5.1.1(v) & DPDP Act 2023 Compliance) ──
router.delete("/account", authMiddleware, async (req, res) => {
  try {
    const userId = req.user.userId || req.user.id;
    const user = await User.findById(userId);
    if (!user) {
      return res.status(404).json({ success: false, message: "User not found" });
    }

    // 1. Safety Guard: Check for active Try & Buy orders
    const activeTryBuyOrders = await Order.countDocuments({
      user: userId,
      orderStatus: {
        $in: [
          'pending',
          'placed',
          'accepted',
          'packed',
          'in_transit',
          'try_phase',
          'selection_made',
          'return_in_progress',
        ],
      },
    });
    if (activeTryBuyOrders > 0) {
      return res.status(400).json({
        success: false,
        message: "Cannot delete account while you have an active order or doorstep trial in progress. Please complete or cancel your order first.",
      });
    }

    // 2. Safety Guard: Check for active Courier orders
    const activeCourierOrders = await CourierOrder.countDocuments({
      user: userId,
      orderStatus: { $in: ['placed', 'confirmed', 'packed', 'shipped'] },
    });
    if (activeCourierOrders > 0) {
      return res.status(400).json({
        success: false,
        message: "Cannot delete account while you have an active courier delivery in transit. Please wait for delivery completion.",
      });
    }

    // 3. Fraud / Liability Guard: Outstanding penalties or administrative suspension
    if (user.deliveryFeePenalties > 0) {
      return res.status(400).json({
        success: false,
        message: "Cannot delete account with outstanding trial delivery fees. Please settle your pending balance or contact support.",
      });
    }

    if (user.isBlocked) {
      return res.status(403).json({
        success: false,
        message: "Your account is currently restricted. Please contact support to resolve account status.",
      });
    }

    // 4. Privacy Compliance (Right to Erasure): Erase all personal identifiable data
    await Promise.allSettled([
      Address.deleteMany({ user: userId }),
      Cart.deleteMany({ user: userId }),
      CourierCart.deleteMany({ user: userId }),
      Wishlist.deleteMany({ user: userId }),
      Notification.deleteMany({ userId }),
    ]);

    // 5. Delete User document from database
    await User.findByIdAndDelete(userId);

    return res.status(200).json({
      success: true,
      message: "Account and personal data erased successfully.",
    });
  } catch (err) {
    console.error("Delete account error:", err);
    return res.status(500).json({ success: false, message: "Failed to delete account. Please try again later." });
  }
});

/**
 * @swagger
 * /api/user/products/newArrivals:
 *   get:
 *     summary: Get new arrival products
 *     tags: [User]
 *     responses:
 *       200:
 *         description: List of new arrivals
 */
router.get('/products/newArrivals', resolveNearbyMerchants, newArrivals)

/**
 * @swagger
 * /api/user/products/trending:
 *   get:
 *     summary: Get trending products
 *     tags: [User]
 *     responses:
 *       200:
 *         description: List of trending products
 */
router.get('/products/trending', resolveNearbyMerchants, trendingProducts);

/**
 * @swagger
 * /api/user/products/courier:
 *   get:
 *     summary: Get products from courier-enabled merchants
 *     tags: [User]
 *     parameters:
 *       - in: query
 *         name: gender
 *         schema:
 *           type: string
 *       - in: query
 *         name: page
 *         schema:
 *           type: integer
 *       - in: query
 *         name: limit
 *         schema:
 *           type: integer
 *     responses:
 *       200:
 *         description: List of courier-available products
 */
router.get('/products/courier', resolveNearbyMerchants, getCourierProducts);

/**
 * @swagger
 * /api/user/products/recommended:
 *   get:
 *     summary: Get recommended products for the user
 *     tags: [User]
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       200:
 *         description: List of recommended products
 */
router.get('/products/recommended', authMiddlewareOptional, resolveNearbyMerchants, recommendedProducts); // works for both authenticated & guest users
router.get('/products/search-suggestions', getSearchSuggestions);
router.get('/products/sizes', getAvailableSizes);
router.post('/products/filtered', resolveNearbyMerchants, getFilteredProducts)
router.get('/products/getYouMayLikeProducts', resolveNearbyMerchants, getYouMayLikeProducts);

/**
 * @swagger
 * /api/user/products/{id}:
 *   get:
 *     summary: Get product details by ID
 *     tags: [User]
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: string }
 *     responses:
 *       200:
 *         description: Product details
 */
router.get('/products/:id', resolveNearbyMerchants, productsDetails)
router.get('/products/:id/related', resolveNearbyMerchants, getRelatedProducts)
router.get('/products/merchant/:merchantId', resolveNearbyMerchants, getProductsByMerchantId)
router.get('/products/collection', resolveNearbyMerchants, getCollectionProductsByMerchant);
router.get('/collections/home', resolveNearbyMerchants, getCollectionsForHome);
router.get('/collections/:slugOrId', resolveNearbyMerchants, getCollectionDetails);
router.post(
  '/products/batch',
  [
    body('merchantIds').isArray({ min: 1 }).withMessage('merchantIds must be a non-empty array'),
    body('merchantIds.*').isString().withMessage('Each merchantId must be a string')
  ],
  resolveNearbyMerchants,
  getProductsBatch
);

/**
 * @swagger
 * /api/user/cart/add:
 *   post:
 *     summary: Add item to cart
 *     tags: [User]
 *     security: [{ bearerAuth: [] }]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [productId, variantId, sizeId, quantity]
 *             properties:
 *               productId: { type: string }
 *               variantId: { type: string }
 *               sizeId: { type: string }
 *               quantity: { type: number }
 *     responses:
 *       200:
 *         description: Added to cart
 */
router.post('/cart/add', authMiddleware, addToCart);

/**
 * @swagger
 * /api/user/cartCount:
 *   get:
 *     summary: Get cart item count
 *     tags: [User]
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       200:
 *         description: Cart count
 */
router.get('/cartCount', authMiddleware, getCartCount);

/**
 * @swagger
 * /api/user/cart:
 *   post:
 *     summary: Get user cart
 *     tags: [User]
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       200:
 *         description: Cart items
 */
router.post('/cart', authMiddleware, getCart);

router.put('/cart/updatequantity', authMiddleware, updateCartQuantity);
router.delete('/cart/clear', authMiddleware, clearCart)
router.post('/cart/move-to-courier', authMiddleware, moveToCourier);
router.delete('/cart/delete/:itemId', deleteCartItem);
router.post('/cart/offers/select', authMiddleware, selectOffer);
router.post('/cart/offers/deselect', authMiddleware, deselectOffer);


/**
 * @swagger
 * /api/user/wishlist/add:
 *   post:
 *     summary: Add product to wishlist
 *     tags: [User]
 *     security: [{ bearerAuth: [] }]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [productId, variantId]
 *             properties:
 *               productId: { type: string }
 *               variantId: { type: string }
 *     responses:
 *       200:
 *         description: Added to wishlist
 */
router.post('/wishlist/add', authMiddleware, addToWishlist);
router.delete('/wishlist/delete/:wishlistItemId', authMiddleware, removeFromWishlist);

/**
 * @swagger
 * /api/user/wishlist/my:
 *   get:
 *     summary: Get user wishlist
 *     tags: [User]
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       200:
 *         description: Wishlist items
 */
router.get('/wishlist/my', authMiddleware, resolveNearbyMerchants, getMyWishlist);

router.get('/wishlist/ids', authMiddleware, getMyWishlistIds);
router.post('/wishlist/sync', authMiddleware, syncWishlistBatch);

// router.post('/order/create', authMiddleware, createOrder);
router.post('/order/create', authMiddleware, createRazorpayOrder);
router.post('/order/verifyPayment', authMiddleware, verifyPayment);
router.get('/order/:orderId/payment-status', authMiddleware, getPaymentStatus);


/**
 * @swagger
 * /api/user/order/getAllOrders:
 *   get:
 *     summary: Get all user orders
 *     tags: [User]
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       200:
 *         description: List of orders
 */
router.get('/order/getAllOrders', authMiddleware, getAllOrders)
router.get('/order/:orderId/invoice', authMiddleware, downloadOrderInvoice);
router.get('/order/:orderId', authMiddleware, getOrderById);
router.post('/order/initiateReturn/:orderId', authMiddleware, initiateReturn);
router.post('/order/:orderId/apply-coupon', authMiddleware, updateOrderCoupon);

router.post('/order/createFinalPaymentOrder/:orderId', authMiddleware, createFinalPaymentRazorpayOrder);
router.post('/order/verifyFinalPayment', authMiddleware, verifyFinalPayment);
router.post('/order/verifyFinalPaymentCod', authMiddleware, verifyFinalPaymentCod);
router.post('/order/cancel/:orderId', authMiddleware, cancelOrder);
router.post('/order/report-rider/:orderId', authMiddleware, reportUnresponsiveRider);

/**
 * @swagger
 * /api/user/address/getAllAddress:
 *   get:
 *     summary: Get all user addresses
 *     tags: [User]
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       200:
 *         description: List of addresses
 */
router.post("/address/add", authMiddleware, createAddress);
router.get("/address/getAllAddress", authMiddleware, getAllAddresses);
router.get("/address/:id", authMiddleware, getSingleAddress);
router.put("/address/:id", authMiddleware, updateAddress);
router.delete("/address/:id", authMiddleware, deleteAddress);

// ── Recently Viewed ──
router.post('/recently-viewed/add', authMiddleware, addToRecentlyViewed);
router.get('/recently-viewed/my', authMiddleware, resolveNearbyMerchants, getMyRecentlyViewed);


// ── Reviews ──
import {
  createReview,
  getReviews,
  getMyReviews,
  deleteReview,
  getReviewableItems,
} from '../controllers/userControllers/review.controllers.js';
import upload, { handleMulterError } from '../middleware/multer.js';

router.post('/review', authMiddleware, upload.array('images', 5), handleMulterError, createReview);
router.get('/reviews/my', authMiddleware, getMyReviews);
router.get('/reviews/reviewable', authMiddleware, getReviewableItems);
router.delete('/review/:reviewId', authMiddleware, deleteReview);
router.get('/reviews/:targetType/:targetId', getReviews); // public

// ── Offers ──
import { getAvailableOffers, applyCoupon, removeCoupon, getOffersByMerchant, getFlashSales, getBestOffersForCart, getPromotionalBanners } from '../controllers/userControllers/offer.controllers.js';
router.get('/offers', authMiddleware, getAvailableOffers);
router.post('/offers/apply', authMiddleware, applyCoupon);
router.post('/offers/remove', authMiddleware, removeCoupon);
router.post('/offers/best-for-cart', authMiddleware, getBestOffersForCart);
router.get('/offers/flash-sales', getFlashSales);
router.get('/offers/merchant/:merchantId', getOffersByMerchant);
router.get('/offers/promotional-banners', getPromotionalBanners);

// ── Courier Cart ──
router.post('/courier-cart/add', authMiddleware, addToCourierCart);
router.get('/courier-cart', authMiddleware, getCourierCart);
router.get('/courier-cart/count', authMiddleware, getCourierCartCount);
router.put('/courier-cart/updatequantity', authMiddleware, updateCourierCartQuantity);
router.delete('/courier-cart/clear', authMiddleware, clearCourierCart);
router.delete('/courier-cart/delete/:itemId', authMiddleware, deleteCourierCartItem);
router.post('/courier-cart/offers/select', authMiddleware, selectOfferCourier);
router.post('/courier-cart/offers/deselect', authMiddleware, deselectOfferCourier);

// ── Support Tickets ──
import SupportTicket from '../models/supportTicket.model.js';
import { uploadToCloudinary } from '../config/cloudinary.config.js';

router.post('/support/ticket', authMiddleware, upload.array('images', 5), handleMulterError, async (req, res) => {
  try {
    const userId = req.user.userId;
    const { category, orderId, message, phone, itemId, itemDetails } = req.body;

    if (!category) {
      return res.status(400).json({ message: "category is required" });
    }

    let parsedItemDetails = null;
    if (itemDetails) {
      try {
        parsedItemDetails = typeof itemDetails === 'string' ? JSON.parse(itemDetails) : itemDetails;
      } catch (e) {
        console.warn('Could not parse itemDetails JSON:', e.message);
      }
    }

    let images = [];
    if (req.files && req.files.length > 0) {
      const uploadPromises = req.files.map(file =>
        uploadToCloudinary(file.buffer, {
          folder: `flashfits/support-tickets/${orderId || 'general'}`,
          resource_type: "image",
        })
      );
      const results = await Promise.all(uploadPromises);
      images = results.map(r => ({ url: r.secure_url, public_id: r.public_id }));
    }

    const ticket = await SupportTicket.create({
      userId,
      phone: phone || "N/A",
      category,
      orderId: orderId || null,
      itemId: itemId || null,
      itemDetails: parsedItemDetails || null,
      message: message || "",
      images,
    });

    return res.status(201).json({ success: true, ticket });
  } catch (err) {
    console.error("Create support ticket error:", err);
    return res.status(500).json({ message: "Failed to create support ticket", error: err.message });
  }
});

router.get('/support/tickets', authMiddleware, async (req, res) => {
  try {
    const userId = req.user.userId;
    const tickets = await SupportTicket.find({ userId })
      .sort({ createdAt: -1 })
      .limit(20)
      .lean();
    return res.status(200).json({ success: true, tickets });
  } catch (err) {
    console.error("Get support tickets error:", err);
    return res.status(500).json({ message: "Failed to fetch tickets" });
  }
});

// ── Warehouse Products (Customer Browse) ──
import {
  getWarehouseProducts,
  getWarehouseProductDetail,
  addWarehouseProductToCart,
  addWarehouseProductToCourierCart,
  getWarehouseMerchants,
} from '../controllers/userControllers/warehouseProduct.controllers.js';
import {
  createWarehouseTBOrder,
  createWarehouseCourierOrder,
  verifyWarehousePayment,
  getMyWarehouseOrders,
  getWarehouseOrderDetail,
} from '../controllers/userControllers/warehouseOrder.controllers.js';

// Browse warehouse products (no auth needed for listing)
router.get('/warehouse/merchants', resolveNearbyMerchants, getWarehouseMerchants);
router.get('/warehouse/products', resolveNearbyMerchants, getWarehouseProducts);
router.get('/warehouse/products/:id', resolveNearbyMerchants, getWarehouseProductDetail);

// Add to carts (auth required)
router.post('/warehouse/cart/add', authMiddleware, addWarehouseProductToCart);
router.post('/warehouse/courier-cart/add', authMiddleware, addWarehouseProductToCourierCart);

// Warehouse Orders — T&B
router.post('/warehouse/orders/create', authMiddleware, createWarehouseTBOrder);
router.post('/warehouse/orders/verify-payment', authMiddleware, verifyWarehousePayment);

// Warehouse Orders — Courier
router.post('/warehouse/orders/courier/create', authMiddleware, createWarehouseCourierOrder);

// My warehouse orders
router.get('/warehouse/orders/my-orders', authMiddleware, getMyWarehouseOrders);
router.get('/warehouse/orders/:orderId', authMiddleware, getWarehouseOrderDetail);

// Kids drop waitlist
router.post('/kids-waitlist', authMiddlewareOptional, subscribeKidsWaitlist);
router.get('/kids-waitlist/status', authMiddlewareOptional, getKidsWaitlistStatus);

// Order Chat & Rider Delivery Instructions
router.get('/orders/:orderId/chat', authMiddleware, getOrderMessages);
router.post('/orders/:orderId/chat', authMiddleware, sendOrderMessage);
router.put('/orders/:orderId/rider-instructions', authMiddleware, updateOrderRiderInstructions);

export default router;
