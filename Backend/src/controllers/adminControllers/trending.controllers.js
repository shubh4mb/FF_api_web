import mongoose from 'mongoose';
import AppConfig from '../../models/appConfig.model.js';
import ProductFlat from '../../models/productFlat.model.js';
import {
  getMerchantTrendingQuota,
  enforceMerchantTrendingQuotaFIFO,
} from '../../helperFns/trendingHelper.js';

/**
 * Shared aggregation helper to return one representative summary doc per styleGroupId
 */
async function aggregateStyleGroups(matchQuery, sortStage = { trendingPriority: -1, merchantTrendingAt: -1 }, limit = 200) {
  return ProductFlat.aggregate([
    { $match: { isDeleted: { $ne: true }, ...matchQuery } },
    {
      $group: {
        _id: '$styleGroupId',
        styleGroupId: { $first: '$styleGroupId' },
        name: { $first: '$name' },
        merchantId: { $first: '$merchantId' },
        price: { $min: '$price' },
        mrp: { $max: '$mrp' },
        stock: { $sum: '$stock' },
        image: { $first: { $arrayElemAt: ['$images.url', 0] } },
        productCode: { $first: '$productCode' },
        gender: { $first: '$gender' },
        isActive: { $max: '$isActive' },
        isVerified: { $max: '$isVerified' },
        isMerchantTrending: { $max: '$isMerchantTrending' },
        merchantTrendingAt: { $min: '$merchantTrendingAt' },
        isAdminTrending: { $max: '$isAdminTrending' },
        adminTrendingAt: { $min: '$adminTrendingAt' },
        isTrendingBlocked: { $max: '$isTrendingBlocked' },
        trendingPriority: { $max: '$trendingPriority' },
        numReviews: { $max: '$numReviews' },
        ratings: { $max: '$ratings' },
      },
    },
    {
      $lookup: {
        from: 'merchants',
        localField: 'merchantId',
        foreignField: '_id',
        as: 'merchant',
      },
    },
    {
      $addFields: {
        merchantName: { $ifNull: [{ $arrayElemAt: ['$merchant.shopName', 0] }, 'Store'] },
        merchantCity: { $ifNull: [{ $arrayElemAt: ['$merchant.city', 0] }, ''] },
      },
    },
    { $project: { merchant: 0 } },
    { $sort: sortStage },
    { $limit: limit },
  ]);
}

export const getAdminTrendingOverview = async (req, res) => {
  try {
    const quota = await getMerchantTrendingQuota();

    const curatedItems = await aggregateStyleGroups(
      {
        $or: [
          { isAdminTrending: true },
          { isMerchantTrending: true, isTrendingBlocked: { $ne: true } },
        ],
      },
      { trendingPriority: -1, isAdminTrending: -1, adminTrendingAt: -1, merchantTrendingAt: -1 },
      300
    );

    const blockedItems = await aggregateStyleGroups(
      { isTrendingBlocked: true },
      { updatedAt: -1, _id: -1 },
      150
    );

    return res.status(200).json({
      quota,
      curatedItems,
      blockedItems,
    });
  } catch (error) {
    console.error('Error in getAdminTrendingOverview:', error);
    return res.status(500).json({ message: 'Failed to load Trending Now overview' });
  }
};

export const updateAdminTrendingQuota = async (req, res) => {
  try {
    const rawQuota = req.body?.quota;
    const quota = Number(rawQuota);
    if (!Number.isFinite(quota) || quota < 0 || quota > 500) {
      return res.status(400).json({ message: 'Quota must be a valid number between 0 and 500' });
    }

    const normalizedQuota = Math.floor(quota);
    const config = await AppConfig.getConfig();
    config.merchantTrendingQuota = normalizedQuota;
    await config.save();

    // Enforce FIFO removal if merchants currently exceed the updated quota
    const trimResult = await enforceMerchantTrendingQuotaFIFO(normalizedQuota);

    return res.status(200).json({
      message:
        trimResult.trimmedProductsCount > 0
          ? `Merchant quota set to ${normalizedQuota}. Trimmed ${trimResult.trimmedProductsCount} oldest item(s) across ${trimResult.trimmedMerchants} merchant(s) (FIFO).`
          : `Merchant quota updated to ${normalizedQuota}.`,
      quota: normalizedQuota,
      ...trimResult,
    });
  } catch (error) {
    console.error('Error in updateAdminTrendingQuota:', error);
    return res.status(500).json({ message: 'Failed to update Trending Now quota' });
  }
};

export const updateAdminTrendingProduct = async (req, res) => {
  try {
    const { styleGroupId } = req.params;
    if (!styleGroupId) {
      return res.status(400).json({ message: 'Missing styleGroupId' });
    }

    const { isAdminTrending, isMerchantTrending, isTrendingBlocked, trendingPriority } = req.body || {};
    const updateFields = {};

    if (typeof isTrendingBlocked === 'boolean') {
      updateFields.isTrendingBlocked = isTrendingBlocked;
      if (isTrendingBlocked) {
        updateFields.isAdminTrending = false;
        updateFields.adminTrendingAt = null;
        updateFields.isMerchantTrending = false;
        updateFields.merchantTrendingAt = null;
      }
    }

    if (typeof isAdminTrending === 'boolean' && !updateFields.isTrendingBlocked) {
      updateFields.isAdminTrending = isAdminTrending;
      updateFields.adminTrendingAt = isAdminTrending ? new Date() : null;
      if (isAdminTrending) {
        updateFields.isTrendingBlocked = false;
      }
    }

    if (typeof isMerchantTrending === 'boolean' && !updateFields.isTrendingBlocked) {
      updateFields.isMerchantTrending = isMerchantTrending;
      updateFields.merchantTrendingAt = isMerchantTrending ? new Date() : null;
    }

    if (trendingPriority !== undefined && Number.isFinite(Number(trendingPriority))) {
      updateFields.trendingPriority = Number(trendingPriority);
    }

    if (Object.keys(updateFields).length === 0) {
      return res.status(400).json({ message: 'No valid Trending fields provided' });
    }

    const result = await ProductFlat.updateMany(
      { styleGroupId, isDeleted: { $ne: true } },
      { $set: updateFields }
    );

    if (result.matchedCount === 0) {
      return res.status(404).json({ message: 'Product not found' });
    }

    return res.status(200).json({
      message: 'Trending status updated',
      styleGroupId,
      ...updateFields,
    });
  } catch (error) {
    console.error('Error in updateAdminTrendingProduct:', error);
    return res.status(500).json({ message: 'Failed to update product Trending status' });
  }
};

export const searchAdminTrendingProducts = async (req, res) => {
  try {
    const q = String(req.query.q || '').trim();
    const merchantId = req.query.merchantId;

    const matchQuery = {
      isActive: true,
      isVerified: true,
      stock: { $gt: 0 },
    };

    if (merchantId && mongoose.Types.ObjectId.isValid(merchantId)) {
      matchQuery.merchantId = new mongoose.Types.ObjectId(merchantId);
    }

    if (q.length > 0) {
      const escaped = q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const regex = new RegExp(escaped, 'i');
      matchQuery.$or = [
        { name: regex },
        { styleGroupId: regex },
        { productCode: regex },
        { styleName: regex },
      ];
    }

    const results = await aggregateStyleGroups(
      matchQuery,
      { isAdminTrending: -1, isMerchantTrending: -1, numReviews: -1, _id: -1 },
      40
    );

    return res.status(200).json({ products: results });
  } catch (error) {
    console.error('Error in searchAdminTrendingProducts:', error);
    return res.status(500).json({ message: 'Failed to search catalog products' });
  }
};
