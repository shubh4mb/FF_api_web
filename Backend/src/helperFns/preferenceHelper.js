import mongoose from 'mongoose';
import User from '../models/user.model.js';
import ProductFlat from '../models/productFlat.model.js';

const REC_CACHE_TTL_MS = 5 * 60 * 1000; // 5 minutes
const REC_CACHE_MAX_ENTRIES = 2000;
const recCache = new Map();

export function getCachedRecommendations(cacheKey) {
  const entry = recCache.get(cacheKey);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    recCache.delete(cacheKey);
    return null;
  }
  // Refresh LRU position
  recCache.delete(cacheKey);
  recCache.set(cacheKey, entry);
  return entry.data;
}

export function setCachedRecommendations(cacheKey, data) {
  if (!cacheKey || !Array.isArray(data)) return;
  if (recCache.size >= REC_CACHE_MAX_ENTRIES) {
    const oldestKey = recCache.keys().next().value;
    if (oldestKey) recCache.delete(oldestKey);
  }
  recCache.set(cacheKey, {
    data,
    expiresAt: Date.now() + REC_CACHE_TTL_MS,
  });
}

export function invalidateUserRecommendationCache(userId) {
  if (!userId) return;
  const prefix = `${String(userId)}::`;
  for (const key of recCache.keys()) {
    if (key.startsWith(prefix)) recCache.delete(key);
  }
}

/**
 * Fire-and-forget search pattern recorder (keeps last 10 unique terms).
 * Never throws or blocks search responses.
 */
export function recordUserSearchSignal(userId, rawQuery) {
  if (!userId || !mongoose.Types.ObjectId.isValid(userId)) return;
  const term = String(rawQuery || '').trim().toLowerCase();
  if (term.length < 2 || term.length > 60) return;

  setImmediate(async () => {
    try {
      const user = await User.findById(userId).select('preferenceProfile.recentSearchKeywords').lean();
      if (!user) return;
      const prev = Array.isArray(user.preferenceProfile?.recentSearchKeywords)
        ? user.preferenceProfile.recentSearchKeywords
        : [];
      const next = [term, ...prev.filter((k) => k !== term)].slice(0, 10);

      await User.updateOne(
        { _id: userId },
        {
          $set: {
            'preferenceProfile.recentSearchKeywords': next,
            'preferenceProfile.updatedAt': new Date(),
          },
        }
      );
      invalidateUserRecommendationCache(userId);
    } catch {
      // Silent: search analytics never fail user requests
    }
  });
}

/**
 * Fire-and-forget shopping history recorder from order items.
 * Updates top subCategories (max 8), brands (max 8), and purchased styleGroupIds (max 20).
 */
export function recordUserOrderSignal(userId, rawStyleGroupOrProductIds) {
  if (!userId || !mongoose.Types.ObjectId.isValid(userId)) return;
  const ids = Array.from(
    new Set((Array.isArray(rawStyleGroupOrProductIds) ? rawStyleGroupOrProductIds : []).map((x) => String(x || '').trim()).filter(Boolean))
  );
  if (ids.length === 0) return;

  setImmediate(async () => {
    try {
      const [user, flatDocs] = await Promise.all([
        User.findById(userId).select('preferenceProfile').lean(),
        ProductFlat.find({ styleGroupId: { $in: ids }, isDeleted: { $ne: true } })
          .select('styleGroupId subCategoryId brandId')
          .lean(),
      ]);
      if (!user || flatDocs.length === 0) return;

      const prev = user.preferenceProfile || {};
      const newSubCats = flatDocs.map((d) => d.subCategoryId).filter(Boolean).map(String);
      const newBrands = flatDocs.map((d) => d.brandId).filter(Boolean).map(String);
      const newGroups = flatDocs.map((d) => d.styleGroupId).filter(Boolean).map(String);

      const mergeUnique = (incoming, existing, cap) =>
        Array.from(new Set([...incoming, ...(Array.isArray(existing) ? existing.map(String) : [])])).slice(0, cap);

      await User.updateOne(
        { _id: userId },
        {
          $set: {
            'preferenceProfile.topSubCategoryIds': mergeUnique(newSubCats, prev.topSubCategoryIds, 8),
            'preferenceProfile.topBrandIds': mergeUnique(newBrands, prev.topBrandIds, 8),
            'preferenceProfile.purchasedStyleGroupIds': mergeUnique(newGroups, prev.purchasedStyleGroupIds, 20),
            'preferenceProfile.updatedAt': new Date(),
          },
        }
      );
      invalidateUserRecommendationCache(userId);
    } catch {
      // Silent: order preference tracking never fails checkout
    }
  });
}
