import express from 'express';
import { addCategory, getCategories, updateCategory, getCategoryById } from '../controllers/adminControllers/category.controllers.js';
import { addMerchant, getMerchants, getMerchantById, updateMerchantById, verifyMerchant, toggleMerchantWarehouseStatus, assignWarehouseToMerchant, removeWarehouseFromMerchant, toggleMerchantStoreStatus, getMerchantStatusOverview, toggleMerchantOnlineStatusAdmin, bulkToggleMerchantOnlineStatusAdmin } from '../controllers/adminControllers/merchant.controllers.js';
import { addBrand, getBrands } from '../controllers/adminControllers/brand.controllers.js';
import upload, { handleMulterError } from '../middleware/multer.js';
import { getBaseProducts, getVariants, getBaseProductById, addVariant, getProductsByMerchantId, updateMatchingProducts, toggleProductStatus, toggleProductVerification, deleteProduct } from '../controllers/adminControllers/product.controllers.js';
import { editProduct, updatePrice, updateVariant, deleteVariant } from '../controllers/merchantController/product.controllers.js';
import { addTitleBanner } from '../controllers/adminControllers/titleBanner.controllers.js';
import { addCart, getCart } from '../controllers/adminControllers/cart.controllers.js';
import { addZone, getAllZones, checkZoneOverlap, updateZone, deleteZone } from '../controllers/adminControllers/zone.controllers.js';
import { getAppConfig, updateAppConfig, generateDummyReceipt } from '../controllers/adminControllers/appConfig.controllers.js';
import { getDashboardStats } from '../controllers/adminControllers/dashboard.controllers.js';
import { verifyAdmin } from '../middleware/adminAuth.middleware.js';
import { getAdminKidsWaitlist } from '../controllers/userControllers/kidsWaitlist.controllers.js';
import {
  getAdminTrendingOverview,
  updateAdminTrendingQuota,
  updateAdminTrendingProduct,
  searchAdminTrendingProducts,
} from '../controllers/adminControllers/trending.controllers.js';
import {
  getAllEmailTemplates,
  createEmailTemplate,
  updateEmailTemplate,
  resetEmailTemplate,
  deleteEmailTemplate,
  previewEmailTemplate,
} from '../controllers/adminControllers/emailTemplate.controllers.js';
import {
  getCustomerAnalytics,
  getRiderSlaAnalytics,
  getProductCategoryReturnAnalytics,
} from '../controllers/adminControllers/analytics.controllers.js';
import adminBannerRoutes from './adminBanner.routes.js';
import adminFinanceRoutes from './adminFinance.routes.js';
import adminOtaRoutes from './adminOta.routes.js';
import { createAttribute, getAttributes, updateAttribute, deleteAttribute } from '../controllers/adminControllers/attribute.controllers.js';
import { addHub, getAllHubs, updateHub, deleteHub } from '../controllers/adminControllers/hub.controllers.js';
import { createOffer, getAllOffers, getOfferById, updateOffer, toggleOffer, deleteOffer, getAllOffersOverview } from '../controllers/adminControllers/offer.controllers.js';
import { 
  createCollection, 
  getAllCollections, 
  getCollectionById,
  updateCollection, 
  deleteCollection,
  getCollectionProductsAdmin,
  togglePinProduct,
  excludeProduct,
  bulkAddProducts
} from '../controllers/adminControllers/collection.controllers.js';
import { createIncentive, getAllIncentives, updateIncentive, toggleIncentive, deleteIncentive } from '../controllers/adminControllers/incentive.controllers.js';
import { getPayouts, triggerPayout, getPayoutById, getPendingPayouts, markPayoutPaid } from '../controllers/adminControllers/payout.controllers.js';
import { getCancellationRequests, adminCancelOrder, getUnresponsiveRiderReports, resolveUnresponsiveRider, getAllAdminOrders, getAdminOrderDetail } from '../controllers/adminControllers/order.controllers.js';
import { getAuditLogs } from '../controllers/adminControllers/auditLog.controllers.js';
import { sendBroadcastNotification } from '../controllers/adminControllers/notification.controllers.js';
import {
  createManualTransaction,
  getAllTransactions,
  getRecipients,
  getTransactionById,
} from '../controllers/adminControllers/transaction.controllers.js';
import { getWhatsAppStatus, sendWhatsAppMessage, formatOrderAlertMessage } from '../services/whatsapp.service.js';

const router = express.Router();

router.use('/banners', adminBannerRoutes);
router.use('/finance', adminFinanceRoutes);
router.use('/ota', adminOtaRoutes);

// ── WhatsApp Alerts (Admin) ──
router.get('/whatsapp/status', verifyAdmin, (req, res) => {
  return res.status(200).json({ success: true, ...getWhatsAppStatus() });
});

router.post('/whatsapp/test', verifyAdmin, async (req, res) => {
  const status = getWhatsAppStatus();
  if (!status.isConnected) {
    return res.status(400).json({ success: false, message: "WhatsApp client is not connected yet" });
  }

  const sampleOrder = {
    _id: "671600000000000000000123",
    fulfillmentType: "try_and_buy",
    merchantDetails: { name: "Zara - Mall of India" },
    deliveryLocation: {
      name: "FlashFits Admin Test",
      phone: "8383823813",
      addressLine1: "Sector 62",
      city: "Noida",
      pincode: "201301",
    },
    items: [
      { name: "Oversized Cotton Tee", size: "L", quantity: 1, price: 999 },
    ],
    totalAmount: 999,
    deliveryCharge: 0,
    totalPayable: 999,
    paymentMethod: "online",
    paymentStatus: "delivery_fee_paid",
  };

  const msg = formatOrderAlertMessage({ order: sampleOrder, type: "store" });
  const results = [];
  for (const jid of status.recipients) {
    const outcome = await sendWhatsAppMessage(jid, msg);
    results.push({ recipient: jid, outcome });
  }

  return res.status(200).json({ success: true, message: "Test alert dispatched", results });
});

// ── Dashboard Stats ──

router.get('/dashboard/stats', verifyAdmin, getDashboardStats);

// ── Dummy Receipt ──
router.get('/dummy-receipt', verifyAdmin, generateDummyReceipt);

// ── Categories ──
router.post('/addCategory', verifyAdmin, upload.fields([
    { name: 'image', maxCount: 1 },
    { name: 'logo', maxCount: 1 },
    { name: 'logo_MEN', maxCount: 1 },
    { name: 'logo_WOMEN', maxCount: 1 },
    { name: 'logo_KIDS', maxCount: 1 },
    { name: 'logo_BOYS', maxCount: 1 },
    { name: 'logo_GIRLS', maxCount: 1 },
    { name: 'title_banners', maxCount: 5 }
]), handleMulterError, addCategory);
router.get('/getCategories', getCategories);
router.get('/getCategoryById/:id', getCategoryById);
router.patch('/updateCategory/:id', verifyAdmin, upload.fields([
    { name: 'image', maxCount: 1 },
    { name: 'logo', maxCount: 1 },
    { name: 'logo_MEN', maxCount: 1 },
    { name: 'logo_WOMEN', maxCount: 1 },
    { name: 'logo_KIDS', maxCount: 1 },
    { name: 'logo_BOYS', maxCount: 1 },
    { name: 'logo_GIRLS', maxCount: 1 },
    { name: 'title_banners', maxCount: 5 }
]), handleMulterError, updateCategory);

// ── Collections & Campaigns (Standardized, Prioritized & Curated) ──
router.post('/addCollection', verifyAdmin, upload.fields([{ name: 'bannerImage', maxCount: 1 }, { name: 'heroBannerImage', maxCount: 1 }]), handleMulterError, createCollection);
router.get('/getCollections', verifyAdmin, getAllCollections);
router.get('/collection/:id', verifyAdmin, getCollectionById);
router.patch('/updateCollection/:id', verifyAdmin, upload.fields([{ name: 'bannerImage', maxCount: 1 }, { name: 'heroBannerImage', maxCount: 1 }]), handleMulterError, updateCollection);
router.delete('/deleteCollection/:id', verifyAdmin, deleteCollection);
router.get('/collection/:id/products', verifyAdmin, getCollectionProductsAdmin);
router.post('/collection/:id/toggle-pin', verifyAdmin, togglePinProduct);
router.post('/collection/:id/exclude-product', verifyAdmin, excludeProduct);
router.post('/collection/:id/bulk-add-products', verifyAdmin, bulkAddProducts);

// ── Merchants ──
router.post('/addMerchant', verifyAdmin, upload.fields([{ name: 'logo', maxCount: 1 }, { name: 'backgroundImage', maxCount: 1 }]), handleMulterError, addMerchant);
router.get('/getMerchants', getMerchants);
router.get('/merchant-status-overview', verifyAdmin, getMerchantStatusOverview);
router.get('/getMerchant/:id', getMerchantById);
router.patch('/updateMerchant/:id', verifyAdmin, upload.fields([{ name: 'logo', maxCount: 1 }, { name: 'backgroundImage', maxCount: 1 }]), handleMulterError, updateMerchantById);
router.patch('/updateMerchant/:id/verify', verifyAdmin, verifyMerchant);
router.patch('/merchant/:id/toggle-online', verifyAdmin, toggleMerchantOnlineStatusAdmin);
router.patch('/merchants/bulk-toggle-online', verifyAdmin, bulkToggleMerchantOnlineStatusAdmin);
router.patch('/merchant/:id/toggle-store-status', verifyAdmin, toggleMerchantStoreStatus);
router.patch('/merchant/:id/warehouse/:warehouseId/toggle-status', verifyAdmin, toggleMerchantWarehouseStatus);
router.post('/merchant/:id/warehouse/assign', verifyAdmin, assignWarehouseToMerchant);
router.delete('/merchant/:id/warehouse/:warehouseId', verifyAdmin, removeWarehouseFromMerchant);

// ── Brands ──
router.post('/brand/add', verifyAdmin, upload.single('logo'), handleMulterError, addBrand);
router.get('/brand/get', verifyAdmin, getBrands);

// ── Products ──
router.get('/getBaseProducts', getBaseProducts);
router.get('/getVariants', getVariants);
router.get('/getBaseProductById/:productId', getBaseProductById);
router.post('/addVariant/:productId', upload.array('images'), handleMulterError, addVariant);
router.patch('/updateVariant/:productId/:variantId', verifyAdmin, upload.array('images'), handleMulterError, updateVariant);
router.put('/updatePrice/:productId/:variantId', verifyAdmin, updatePrice);
router.delete('/deleteVariant/:productId/:variantId', verifyAdmin, deleteVariant);
router.patch('/editProduct/:id', verifyAdmin, editProduct);
router.put('/editProduct/:id', verifyAdmin, editProduct);
router.delete('/deleteProduct/:productId', verifyAdmin, deleteProduct);
router.get('/products/merchant/:merchantId', getProductsByMerchantId);
router.put('/updateMatchingProducts/:productId', updateMatchingProducts);
router.patch('/updateProductStatus/:productId', verifyAdmin, toggleProductStatus);
router.patch('/updateProductVerification/:productId', verifyAdmin, toggleProductVerification);

router.post('/titleBanner/add', verifyAdmin, upload.single('image'), handleMulterError, addTitleBanner);

// ── Cart ──
router.post('/cart/add', verifyAdmin, addCart);
router.get('/cart', verifyAdmin, getCart);

// ── Zones ──
router.post('/zone/add', verifyAdmin, addZone);
router.get('/zone', verifyAdmin, getAllZones);
router.post('/zone/check-overlap', verifyAdmin, checkZoneOverlap);
router.put('/zone/:id', verifyAdmin, updateZone);
router.delete('/zone/:id', verifyAdmin, deleteZone);

// ── App Config ──
router.get('/config', verifyAdmin, getAppConfig);
router.put('/config', verifyAdmin, updateAppConfig);

// ── Attributes ──
router.post('/attributes', verifyAdmin, createAttribute);
router.get('/attributes', getAttributes);
router.patch('/attributes/:id', verifyAdmin, updateAttribute);
router.delete('/attributes/:id', verifyAdmin, deleteAttribute);

// ── Hubs ──
router.post('/hub/add', verifyAdmin, addHub);
router.get('/hub', verifyAdmin, getAllHubs);
router.patch('/hub/:id', verifyAdmin, updateHub);
router.delete('/hub/:id', verifyAdmin, deleteHub);

// ── Offers ──
router.post('/offers', verifyAdmin, createOffer);
router.get('/offers', verifyAdmin, getAllOffers);
router.get('/offers/overview', verifyAdmin, getAllOffersOverview);
router.get('/offers/:id', verifyAdmin, getOfferById);
router.put('/offers/:id', verifyAdmin, updateOffer);
router.patch('/offers/:id/toggle', verifyAdmin, toggleOffer);
router.delete('/offers/:id', verifyAdmin, deleteOffer);

// ── Rider Incentives ──
router.post('/incentives', verifyAdmin, createIncentive);
router.get('/incentives', verifyAdmin, getAllIncentives);
router.put('/incentives/:id', verifyAdmin, updateIncentive);
router.patch('/incentives/:id/toggle', verifyAdmin, toggleIncentive);
router.delete('/incentives/:id', verifyAdmin, deleteIncentive);

// ── Weekly Payouts ──
router.get('/payouts', verifyAdmin, getPayouts);
router.get('/payouts/pending', verifyAdmin, getPendingPayouts);
router.get('/payouts/:id', verifyAdmin, getPayoutById);
router.post('/payouts/:id/mark-paid', verifyAdmin, upload.single('receipt'), handleMulterError, markPayoutPaid);
router.post('/payouts/trigger', verifyAdmin, triggerPayout);

// ── Financial Transactions & Ledger ──
router.get('/transactions', verifyAdmin, getAllTransactions);
router.get('/transactions/recipients', verifyAdmin, getRecipients);
router.get('/transactions/:id', verifyAdmin, getTransactionById);
router.post('/transactions/manual', verifyAdmin, upload.single('receipt'), handleMulterError, createManualTransaction);

// ── Support Tickets ──
import SupportTicket from '../models/supportTicket.model.js';
import { sendPushNotifications } from '../helperFns/notificationHelper.js';

router.get('/support/tickets', verifyAdmin, async (req, res) => {
  try {
    const { status, page = 1, limit = 30 } = req.query;
    const filter = {};
    if (status) filter.status = status;

    const [tickets, total] = await Promise.all([
      SupportTicket.find(filter)
        .sort({ createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(parseInt(limit))
        .populate("userId", "name phone email")
        .populate("orderId", "orderStatus totalAmount createdAt paymentMethod deliveryAddress")
        .lean(),
      SupportTicket.countDocuments(filter),
    ]);

    return res.status(200).json({
      success: true,
      tickets,
      pagination: {
        page: parseInt(page),
        limit: parseInt(limit),
        total,
        totalPages: Math.ceil(total / parseInt(limit)),
      },
    });
  } catch (err) {
    console.error("Admin get support tickets error:", err);
    return res.status(500).json({ message: "Failed to fetch support tickets" });
  }
});

router.get('/support/tickets/:id', verifyAdmin, async (req, res) => {
  try {
    const ticket = await SupportTicket.findById(req.params.id)
      .populate("userId", "name phone email createdAt")
      .populate("orderId", "orderStatus totalAmount createdAt paymentMethod deliveryAddress items")
      .lean();
    if (!ticket) return res.status(404).json({ message: "Ticket not found" });
    return res.status(200).json({ success: true, ticket });
  } catch (err) {
    console.error("Admin get single ticket error:", err);
    return res.status(500).json({ message: "Failed to fetch ticket details" });
  }
});

router.patch('/support/tickets/:id', verifyAdmin, async (req, res) => {
  try {
    const { status, resolutionNotes, adminAction } = req.body;
    
    const updateData = {};
    if (status) {
      if (!["open", "in_progress", "resolved", "closed"].includes(status)) {
        return res.status(400).json({ message: "Invalid status" });
      }
      updateData.status = status;
      if (status === "resolved" || status === "closed") {
        updateData.resolvedAt = new Date();
      }
    }
    if (resolutionNotes !== undefined) {
      updateData.resolutionNotes = resolutionNotes;
    }
    if (adminAction !== undefined) {
      updateData.adminAction = adminAction;
    }

    const ticket = await SupportTicket.findByIdAndUpdate(
      req.params.id,
      updateData,
      { new: true }
    )
      .populate("userId", "name phone email")
      .populate("orderId", "orderStatus totalAmount createdAt paymentMethod deliveryAddress");

    if (!ticket) return res.status(404).json({ message: "Ticket not found" });

    // Send push notification to user when status or resolution is updated
    if (ticket.userId) {
      const userDocId = ticket.userId._id || ticket.userId;
      const formattedCategory = (ticket.category || "issue").replace(/_/g, " ");
      let title = "Support Ticket Update";
      let body = `Your ticket regarding ${formattedCategory} has been updated.`;

      if (status === "resolved") {
        title = "Support Issue Resolved";
        body = resolutionNotes
          ? `Your ticket is resolved: "${resolutionNotes.slice(0, 80)}${resolutionNotes.length > 80 ? '...' : ''}"`
          : `Your support issue regarding ${formattedCategory} has been marked as resolved.`;
      } else if (status === "in_progress") {
        title = "Support Ticket In Progress";
        body = `Our support team is actively reviewing your issue regarding ${formattedCategory}.`;
      } else if (resolutionNotes) {
        body = `Support update: "${resolutionNotes.slice(0, 80)}${resolutionNotes.length > 80 ? '...' : ''}"`;
      }

      sendPushNotifications(
        userDocId,
        null,
        title,
        body,
        { type: "support_ticket", ticketId: String(ticket._id), status: ticket.status }
      ).catch((err) => console.error("Admin ticket resolution push notification error:", err));
    }

    return res.status(200).json({ success: true, ticket });
  } catch (err) {
    console.error("Admin update ticket error:", err);
    return res.status(500).json({ message: "Failed to update ticket" });
  }
});

router.get('/support/stats', verifyAdmin, async (req, res) => {
  try {
    const [open, inProgress, resolved, total] = await Promise.all([
      SupportTicket.countDocuments({ status: "open" }),
      SupportTicket.countDocuments({ status: "in_progress" }),
      SupportTicket.countDocuments({ status: "resolved" }),
      SupportTicket.countDocuments({}),
    ]);
    return res.status(200).json({ success: true, stats: { open, inProgress, resolved, total } });
  } catch (err) {
    console.error("Admin support stats error:", err);
    return res.status(500).json({ message: "Failed to fetch stats" });
  }
});

// ── Live Orders / Master Order Radar ──
router.get('/orders', verifyAdmin, getAllAdminOrders);

// ── Order Cancellations ──
router.get('/orders/cancellation-requests', verifyAdmin, getCancellationRequests);
router.patch('/orders/:orderId/cancel', verifyAdmin, adminCancelOrder);

// ── Unresponsive Rider Reports ──
router.get('/orders/unresponsive-rider-reports', verifyAdmin, getUnresponsiveRiderReports);
router.patch('/orders/:orderId/resolve-unresponsive-rider', verifyAdmin, resolveUnresponsiveRider);

// ── Admin Order Detail (parameterized route must come after specific /orders routes) ──
router.get('/orders/:orderId', verifyAdmin, getAdminOrderDetail);

// ── Zip Covers ──
import zipCoverRoutes from './adminRoutes/zipCover.routes.js';
router.use('/zip-covers', verifyAdmin, zipCoverRoutes);

// ── Sales Leads ──
import leadRoutes from './adminRoutes/lead.routes.js';
router.use('/leads', verifyAdmin, leadRoutes);

// ── Audit Logs ──
router.get('/audit-logs', verifyAdmin, getAuditLogs);

// ── Return Issues ──
import {
  getAllReturnIssues,
  getReturnIssueInvestigationDetails,
  updateReturnIssueStatus,
  refundMerchantForIssue,
} from '../controllers/adminControllers/returnIssue.controllers.js';
router.get('/return-issues', verifyAdmin, getAllReturnIssues);
router.get('/return-issues/:id/details', verifyAdmin, getReturnIssueInvestigationDetails);
router.patch('/return-issues/:id', verifyAdmin, updateReturnIssueStatus);
router.post('/return-issues/:id/refund-merchant', verifyAdmin, upload.single('receipt'), handleMulterError, refundMerchantForIssue);

// ── Moderation & Enforcement (User/IP/Device, Rider, Merchant) ──
import {
  blockUser,
  unblockUser,
  suspendRider,
  unsuspendRider,
  suspendMerchant,
  unsuspendMerchant,
} from '../controllers/adminControllers/moderation.controllers.js';

router.post('/moderation/block-user', verifyAdmin, blockUser);
router.post('/moderation/unblock-user', verifyAdmin, unblockUser);
router.post('/moderation/suspend-rider', verifyAdmin, suspendRider);
router.post('/moderation/unsuspend-rider', verifyAdmin, unsuspendRider);
router.post('/moderation/suspend-merchant', verifyAdmin, suspendMerchant);
router.post('/moderation/unsuspend-merchant', verifyAdmin, unsuspendMerchant);

// ── Notifications ──
router.post('/notifications/broadcast', verifyAdmin, sendBroadcastNotification);

// ── Warehouse ──
import {
  createWarehouse,
  getAllWarehouses,
  getWarehouseById,
  updateWarehouse,
  deleteWarehouse,
  createWarehouseOperator,
} from '../controllers/adminControllers/warehouse.controllers.js';
import {
  getWarehouseProducts,
  getWarehouseProductById,
  updateWarehouseProduct,
  updateWarehouseProductStock,
  toggleWarehouseProductVerification,
  deleteWarehouseProduct,
} from '../controllers/adminControllers/warehouseProduct.controllers.js';
import {
  getAllWarehouseOrders,
  getWarehouseOrderById,
  updateWarehouseOrderStatus,
  settleWarehouseOrder,
  getWarehouseOrderStats,
  adminAcceptWarehouseOrder,
  adminRejectWarehouseOrder,
  adminPackWarehouseOrder,
} from '../controllers/adminControllers/warehouseOrder.controllers.js';

// Warehouse CRUD
router.post('/warehouse/create', verifyAdmin, createWarehouse);
router.get('/warehouse/all', verifyAdmin, getAllWarehouses);
router.get('/warehouse/:id', verifyAdmin, getWarehouseById);
router.patch('/warehouse/:id', verifyAdmin, updateWarehouse);
router.delete('/warehouse/:id', verifyAdmin, deleteWarehouse);

// Warehouse Operator
router.post('/warehouse/:warehouseId/operator', verifyAdmin, createWarehouseOperator);

// Warehouse Products
// (Warehouse Product addition endpoints have been deprecated and removed. Warehouse Operators add products directly via merchant routes.)
router.get('/warehouse/:warehouseId/products', verifyAdmin, getWarehouseProducts);
router.get('/warehouse/products/:warehouseProductId', verifyAdmin, getWarehouseProductById);
router.patch('/warehouse/products/:warehouseProductId', verifyAdmin, updateWarehouseProduct);
router.patch('/warehouse/products/:warehouseProductId/stock', verifyAdmin, updateWarehouseProductStock);
router.patch('/warehouse/products/:warehouseProductId/verify', verifyAdmin, toggleWarehouseProductVerification);
router.delete('/warehouse/products/:warehouseProductId', verifyAdmin, deleteWarehouseProduct);

// Warehouse Orders
router.get('/warehouse/orders/stats', verifyAdmin, getWarehouseOrderStats);
router.get('/warehouse/orders', verifyAdmin, getAllWarehouseOrders);
router.get('/warehouse/orders/:orderId', verifyAdmin, getWarehouseOrderById);
router.patch('/warehouse/orders/:orderId/status', verifyAdmin, updateWarehouseOrderStatus);
router.patch('/warehouse/orders/:orderId/accept', verifyAdmin, adminAcceptWarehouseOrder);
router.patch('/warehouse/orders/:orderId/reject', verifyAdmin, adminRejectWarehouseOrder);
router.patch('/warehouse/orders/:orderId/pack', verifyAdmin, adminPackWarehouseOrder);
router.post('/warehouse/orders/:orderId/settle', verifyAdmin, settleWarehouseOrder);

// Kids Launch Waitlist
router.get('/kids-waitlist', verifyAdmin, getAdminKidsWaitlist);

// Trending Now Management & FIFO Quota
router.get('/trending', verifyAdmin, getAdminTrendingOverview);
router.put('/trending/quota', verifyAdmin, updateAdminTrendingQuota);
router.put('/trending/product/:styleGroupId', verifyAdmin, updateAdminTrendingProduct);
router.get('/trending/search-products', verifyAdmin, searchAdminTrendingProducts);

// Email Templates Manager
router.get('/email-templates', verifyAdmin, getAllEmailTemplates);
router.post('/email-templates', verifyAdmin, createEmailTemplate);
router.put('/email-templates/:id', verifyAdmin, updateEmailTemplate);
router.post('/email-templates/:id/reset', verifyAdmin, resetEmailTemplate);
router.delete('/email-templates/:id', verifyAdmin, deleteEmailTemplate);
router.post('/email-templates/preview', verifyAdmin, previewEmailTemplate);

// Cross-Collection Admin Analytics (Protected)
router.get('/analytics/customers', verifyAdmin, getCustomerAnalytics);
router.get('/analytics/riders', verifyAdmin, getRiderSlaAnalytics);
router.get('/analytics/returns', verifyAdmin, getProductCategoryReturnAnalytics);

export default router;


