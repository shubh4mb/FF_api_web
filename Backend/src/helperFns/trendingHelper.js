import AppConfig from '../models/appConfig.model.js';
import ProductFlat from '../models/productFlat.model.js';

export const DEFAULT_MERCHANT_TRENDING_QUOTA = 15;

export async function getMerchantTrendingQuota() {
  const config = await AppConfig.getConfig();
  const val = Number(config?.merchantTrendingQuota);
  return Number.isFinite(val) && val >= 0 ? Math.floor(val) : DEFAULT_MERCHANT_TRENDING_QUOTA;
}

/**
 * Enforces `maxQuota` per merchant on merchant-nominated Trending Now items
 * using strict FIFO order (oldest `merchantTrendingAt` removed first).
 */
export async function enforceMerchantTrendingQuotaFIFO(maxQuota, merchantIdFilter = null) {
  const quota = Math.max(0, Math.floor(Number(maxQuota) || 0));

  const match = {
    isMerchantTrending: true,
    isDeleted: { $ne: true },
  };
  if (merchantIdFilter) {
    match.merchantId = merchantIdFilter;
  }

  // Group by merchant + styleGroupId (1 product = 1 slot regardless of variant count)
  const grouped = await ProductFlat.aggregate([
    { $match: match },
    {
      $group: {
        _id: { merchantId: '$merchantId', styleGroupId: '$styleGroupId' },
        trendingAt: { $min: { $ifNull: ['$merchantTrendingAt', '$createdAt'] } },
      },
    },
    { $sort: { trendingAt: 1, '_id.styleGroupId': 1 } }, // Oldest first (FIFO)
  ]);

  const byMerchant = new Map();
  for (const row of grouped) {
    const mId = String(row._id.merchantId);
    if (!byMerchant.has(mId)) byMerchant.set(mId, []);
    byMerchant.get(mId).push(row._id.styleGroupId);
  }

  let trimmedMerchants = 0;
  let trimmedProductsCount = 0;

  for (const [mId, styleGroupIds] of byMerchant.entries()) {
    if (styleGroupIds.length <= quota) continue;
    const excessCount = styleGroupIds.length - quota;
    const excessStyleGroupIds = styleGroupIds.slice(0, excessCount); // FIFO: oldest items

    await ProductFlat.updateMany(
      { merchantId: mId, styleGroupId: { $in: excessStyleGroupIds } },
      { $set: { isMerchantTrending: false, merchantTrendingAt: null } }
    );

    trimmedMerchants += 1;
    trimmedProductsCount += excessStyleGroupIds.length;
  }

  return { quota, trimmedMerchants, trimmedProductsCount };
}
