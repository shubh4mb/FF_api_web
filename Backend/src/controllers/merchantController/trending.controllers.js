import mongoose from 'mongoose';
import ProductFlat from '../../models/productFlat.model.js';
import { getMerchantTrendingQuota } from '../../helperFns/trendingHelper.js';

export const getMerchantTrendingProducts = async (req, res) => {
  try {
    const merchantId = new mongoose.Types.ObjectId(req.merchantId);
    const quota = await getMerchantTrendingQuota();

    const products = await ProductFlat.aggregate([
      {
        $match: {
          merchantId,
          isDeleted: { $ne: true },
        },
      },
      {
        $group: {
          _id: '$styleGroupId',
          styleGroupId: { $first: '$styleGroupId' },
          name: { $first: '$name' },
          price: { $min: '$price' },
          mrp: { $max: '$mrp' },
          stock: { $sum: '$stock' },
          image: { $first: { $arrayElemAt: ['$images.url', 0] } },
          productCode: { $first: '$productCode' },
          isActive: { $max: '$isActive' },
          isVerified: { $max: '$isVerified' },
          isMerchantTrending: { $max: '$isMerchantTrending' },
          merchantTrendingAt: { $min: '$merchantTrendingAt' },
          isAdminTrending: { $max: '$isAdminTrending' },
          isTrendingBlocked: { $max: '$isTrendingBlocked' },
          updatedAt: { $max: '$updatedAt' },
        },
      },
      {
        $sort: {
          isMerchantTrending: -1,
          isAdminTrending: -1,
          merchantTrendingAt: -1,
          updatedAt: -1,
        },
      },
    ]);

    const usedSlots = products.filter((p) => p.isMerchantTrending && !p.isTrendingBlocked).length;

    return res.status(200).json({
      quota,
      usedSlots,
      products,
    });
  } catch (error) {
    console.error('Error in getMerchantTrendingProducts:', error);
    return res.status(500).json({ message: 'Failed to load Trending products' });
  }
};

export const toggleMerchantTrendingProduct = async (req, res) => {
  try {
    const merchantId = new mongoose.Types.ObjectId(req.merchantId);
    const { styleGroupId } = req.params;
    const isTrending = Boolean(req.body?.isTrending);

    if (!styleGroupId) {
      return res.status(400).json({ message: 'Missing styleGroupId' });
    }

    const existing = await ProductFlat.find({
      merchantId,
      styleGroupId,
      isDeleted: { $ne: true },
    })
      .select('isMerchantTrending isTrendingBlocked isActive isVerified')
      .lean();

    if (!existing || existing.length === 0) {
      return res.status(404).json({ message: 'Product not found' });
    }

    if (isTrending) {
      if (existing.some((v) => v.isTrendingBlocked)) {
        return res.status(403).json({
          message: 'This product was removed from Trending Now by Admin and cannot be re-added.',
        });
      }

      const alreadyTrending = existing.some((v) => v.isMerchantTrending);
      if (!alreadyTrending) {
        const quota = await getMerchantTrendingQuota();
        const usedGroups = await ProductFlat.distinct('styleGroupId', {
          merchantId,
          isMerchantTrending: true,
          isTrendingBlocked: { $ne: true },
          isDeleted: { $ne: true },
        });

        if (usedGroups.length >= quota) {
          return res.status(400).json({
            message: `Trending Now limit reached (${usedGroups.length}/${quota} slots used). Remove an existing item first.`,
          });
        }
      }
    }

    const trendingAt = isTrending ? new Date() : null;
    await ProductFlat.updateMany(
      { merchantId, styleGroupId, isDeleted: { $ne: true } },
      {
        $set: {
          isMerchantTrending: isTrending,
          merchantTrendingAt: trendingAt,
        },
      }
    );

    const quota = await getMerchantTrendingQuota();
    const usedGroups = await ProductFlat.distinct('styleGroupId', {
      merchantId,
      isMerchantTrending: true,
      isTrendingBlocked: { $ne: true },
      isDeleted: { $ne: true },
    });

    return res.status(200).json({
      message: isTrending ? 'Added to Trending Now' : 'Removed from Trending Now',
      styleGroupId,
      isMerchantTrending: isTrending,
      merchantTrendingAt: trendingAt,
      quota,
      usedSlots: usedGroups.length,
    });
  } catch (error) {
    console.error('Error in toggleMerchantTrendingProduct:', error);
    return res.status(500).json({ message: 'Failed to update Trending status' });
  }
};
