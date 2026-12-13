/**
 * Pure domain helpers for resolving nearby stores in Try & Buy discovery.
 * Separates store/boutique visibility from warehouse fulfillment routing so
 * consignment ("lent-stock") shops are discoverable whenever their assigned
 * FlashFits hub is nearby, while warehouse operator accounts stay excluded.
 */

/**
 * Checks whether a consignment/warehouse-fulfilled merchant has at least one
 * active assigned warehouse within the customer's nearby warehouse set.
 *
 * @param {object} merchant
 * @param {Set<string>} nearbyWarehouseIdSet
 * @returns {boolean}
 */
export const isConsignmentMerchantNearby = (merchant, nearbyWarehouseIdSet) => {
  if (!merchant || merchant.fulfillmentType !== 'warehouse') {
    return false;
  }
  if (!nearbyWarehouseIdSet || nearbyWarehouseIdSet.size === 0) {
    return false;
  }

  const assignedIds = Array.isArray(merchant.assignedWarehouseIds)
    ? merchant.assignedWarehouseIds
    : [];
  const assignments = Array.isArray(merchant.warehouseAssignments)
    ? merchant.warehouseAssignments
    : [];

  return assignedIds.some((rawId) => {
    const whId = (rawId?._id || rawId)?.toString();
    if (!whId || !nearbyWarehouseIdSet.has(whId)) {
      return false;
    }
    const assignment = assignments.find(
      (a) => (a.warehouseId?._id || a.warehouseId)?.toString() === whId
    );
    return assignment ? assignment.isActive !== false : true;
  });
};

/**
 * Splits active merchants into physical/hybrid stores (matched by store coordinates)
 * and consignment-only stores (matched by assigned warehouse coordinates).
 *
 * @param {Array<object>} merchants
 * @returns {{ physicalMerchants: Array<object>, consignmentMerchants: Array<object> }}
 */
export const splitMerchantsByFulfillment = (merchants = []) => {
  const physicalMerchants = [];
  const consignmentMerchants = [];

  for (const m of merchants) {
    if (m.accountType === 'warehouse') {
      continue;
    }
    if (m.fulfillmentType === 'warehouse') {
      consignmentMerchants.push(m);
    } else if (m.isStoreActive !== false && m.address?.location?.coordinates) {
      physicalMerchants.push(m);
    }
  }

  return { physicalMerchants, consignmentMerchants };
};

/**
 * Builds case-insensitive gender variants including Unisex (and Boys/Girls for Kids).
 * Returns null if gender is absent or 'All'.
 *
 * @param {string} [gender]
 * @returns {string[]|null}
 */
export const buildGenderVariants = (gender) => {
  if (!gender || String(gender).toLowerCase() === 'all') {
    return null;
  }
  const str = String(gender).trim();
  if (!str) return null;
  const gUpper = str.toUpperCase();
  const gTitle = str.charAt(0).toUpperCase() + str.slice(1).toLowerCase();
  const variants = [str, gUpper, gTitle, str.toLowerCase(), 'Unisex', 'UNISEX', 'unisex'];
  if (gUpper === 'KIDS' || gUpper === 'BOYS' || gUpper === 'GIRLS') {
    variants.push('Kids', 'KIDS', 'kids', 'Boys', 'BOYS', 'boys', 'Girls', 'GIRLS', 'girls');
  }
  return [...new Set(variants)];
};

/**
 * Builds the MongoDB query filter for `getNearbyMerchants`.
 *
 * @param {object} params
 * @param {boolean} params.isStrict
 * @param {Array} params.nearbyMerchantIds
 * @param {string} [params.gender]
 * @returns {object|null} Returns null when strict mode has no nearby merchants.
 */
export const buildNearbyMerchantFilter = ({ isStrict, nearbyMerchantIds = [], gender, includeOffline = false }) => {
  const filter = {
    isActive: true,
    isVerified: true,
    accountType: { $ne: 'warehouse' },
    $and: [
      {
        $or: [
          { fulfillmentType: 'warehouse' },
          { isStoreActive: { $ne: false } },
        ],
      },
    ],
  };

  if (isStrict) {
    if (!nearbyMerchantIds || nearbyMerchantIds.length === 0) {
      return null;
    }
    filter._id = { $in: nearbyMerchantIds };
    filter.$and.push({
      $or: [
        { fulfillmentType: 'warehouse' },
        includeOffline ? { isZoneLive: true } : { isOnline: true, isZoneLive: true },
      ],
    });
  } else {
    filter.$and.push({
      $or: [
        { _id: { $in: nearbyMerchantIds || [] } },
        { enableCourierDelivery: true },
      ],
    });
  }

  const genderVariants = buildGenderVariants(gender);
  if (genderVariants) {
    filter.genderCategory = { $in: genderVariants };
  }

  return filter;
};

/**
 * Separates resolved merchant cards into physical/hybrid store cards (for "Stores near you")
 * and consignment/lent-stock partner cards (for the dedicated "Warehouse Partners" section).
 *
 * @param {Array<object>} merchants
 * @returns {{ storeCards: Array<object>, warehousePartnerCards: Array<object> }}
 */
export const partitionStoreCards = (merchants = []) => {
  const storeCards = [];
  const warehousePartnerCards = [];

  for (const m of merchants) {
    if (m?.fulfillmentType === 'warehouse') {
      warehousePartnerCards.push(m);
    } else {
      storeCards.push(m);
    }
  }

  return { storeCards, warehousePartnerCards };
};

/**
 * MongoDB query filter matching warehouses that are both admin-active and operationally online.
 * Single source of truth used across nearby discovery, catalog filtering, and checkout.
 */
export const LIVE_WAREHOUSE_QUERY = Object.freeze({
  isActive: true,
  isOnline: { $ne: false },
});

/**
 * Checks whether a warehouse document is currently live (active and online).
 *
 * @param {object|null|undefined} warehouse
 * @returns {boolean}
 */
export const isWarehouseLive = (warehouse) => {
  if (!warehouse || typeof warehouse !== 'object') return false;
  return warehouse.isActive !== false && warehouse.isOnline !== false;
};

/**
 * Builds `$nor` exclusion clauses so offline/inactive warehouses and paused brand-warehouse
 * pairs never leak into product catalog queries.
 * When `activeWarehouseIds` is empty, ALL warehouse-sourced products are excluded.
 *
 * @param {Array} activeWarehouseIds
 * @param {Array<{ merchantId: *, warehouseId: * }>} deactivatedWarehousePairs
 * @returns {Array<object>}
 */
export const buildWarehouseExclusionConditions = (
  activeWarehouseIds = [],
  deactivatedWarehousePairs = []
) => {
  const exclusions = [];

  if (Array.isArray(activeWarehouseIds) && activeWarehouseIds.length > 0) {
    exclusions.push({
      warehouseId: { $exists: true, $ne: null, $nin: activeWarehouseIds },
    });
  } else {
    exclusions.push(
      { warehouseId: { $exists: true, $ne: null } },
      { source: 'warehouse' }
    );
  }

  for (const pair of deactivatedWarehousePairs || []) {
    if (pair?.merchantId && pair?.warehouseId) {
      exclusions.push({
        merchantId: pair.merchantId,
        warehouseId: pair.warehouseId,
      });
    }
  }

  return exclusions;
};

/**
 * Resolves the primary active warehouse ID for a merchant (preferring a nearby warehouse).
 * Used by the Customer App to redirect a warehouse-partner tap to the warehouse hub page
 * with that partner pre-selected.
 *
 * @param {object} merchant
 * @param {Set<string>} nearbyWarehouseIdSet
 * @param {Set<string>|null} [liveWarehouseIdSet]
 * @returns {string|null}
 */
export const resolvePrimaryWarehouseId = (
  merchant,
  nearbyWarehouseIdSet,
  liveWarehouseIdSet = null
) => {
  const assignedIds = Array.isArray(merchant?.assignedWarehouseIds)
    ? merchant.assignedWarehouseIds
    : [];
  if (assignedIds.length === 0) {
    return null;
  }

  const assignments = Array.isArray(merchant?.warehouseAssignments)
    ? merchant.warehouseAssignments
    : [];

  const isActiveAssignment = (whId) => {
    const entry = assignments.find(
      (a) => (a.warehouseId?._id || a.warehouseId)?.toString() === whId
    );
    return entry ? entry.isActive !== false : true;
  };

  const activeIds = assignedIds
    .map((id) => (id?._id || id)?.toString())
    .filter((id) => {
      if (!id || !isActiveAssignment(id)) return false;
      if (liveWarehouseIdSet && !liveWarehouseIdSet.has(id)) return false;
      return true;
    });

  if (activeIds.length === 0) {
    return null;
  }

  if (nearbyWarehouseIdSet && nearbyWarehouseIdSet.size > 0) {
    const nearbyMatch = activeIds.find((id) => nearbyWarehouseIdSet.has(id));
    if (nearbyMatch) {
      return nearbyMatch;
    }
  }

  return activeIds[0];
};

/**
 * Determines whether a merchant is geographically within Try & Buy range
 * (independent of current online/offline status).
 *
 * @param {object|null|undefined} merchant
 * @param {boolean} isWithinRadius
 * @returns {boolean}
 */
export const isMerchantInTryAndBuyRange = (merchant, isWithinRadius) => {
  if (!merchant || !isWithinRadius) return false;
  return merchant.fulfillmentType === 'warehouse' ? true : Boolean(merchant.isZoneLive);
};

/**
 * Resolves proximity and online availability flags for collection product cards.
 * Keeps `isNearby` purely range-based even when a physical store is offline.
 *
 * @param {object} product
 * @param {object} [sets]
 * @param {Set<string>} [sets.nearbyMerchantIdSet]
 * @param {Set<string>} [sets.nearbyWarehouseIdSet]
 * @returns {{ isWarehouseListing: boolean, source: string, isNearby: boolean, isOnline: boolean, isInstantBuyable: boolean }}
 */
export const resolveProductAvailabilityFlags = (
  product,
  { nearbyMerchantIdSet = new Set(), nearbyWarehouseIdSet = new Set() } = {}
) => {
  const merchant =
    product?.merchantId && typeof product.merchantId === 'object' ? product.merchantId : null;
  const merchantIdStr = (merchant?._id || product?.merchantId)?.toString();
  const isWh =
    product?.source === 'warehouse' ||
    Boolean(product?.warehouseId) ||
    merchant?.fulfillmentType === 'warehouse';
  const whIdStr = (product?.warehouseId?._id || product?.warehouseId)?.toString();
  const isWhNearby = whIdStr
    ? nearbyWarehouseIdSet.has(whIdStr)
    : (isWh && nearbyWarehouseIdSet.size > 0);
  const isMerchantNearby = merchantIdStr ? nearbyMerchantIdSet.has(merchantIdStr) : false;
  const isNearby = isWh ? (isWhNearby || isMerchantNearby) : isMerchantNearby;
  const isOnline = isWh ? true : (merchant?.isOnline !== false);
  const isZoneLive = isWh ? true : (merchant?.isZoneLive !== false);

  return {
    isWarehouseListing: isWh,
    source: isWh ? 'warehouse' : (product?.source || 'shop'),
    isNearby,
    isOnline,
    isInstantBuyable: isNearby && isOnline && isZoneLive,
  };
};

function haversineDistanceKm(lat1, lng1, lat2, lng2) {
  const toRad = (deg) => (deg * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function getMerchantDistanceKm(merchant, userLat, userLng) {
  if (typeof merchant?.distanceKm === 'number' && Number.isFinite(merchant.distanceKm)) {
    return merchant.distanceKm;
  }
  const coords = merchant?.address?.location?.coordinates;
  if (
    Array.isArray(coords) &&
    coords.length >= 2 &&
    Number.isFinite(userLat) &&
    Number.isFinite(userLng)
  ) {
    return haversineDistanceKm(userLat, userLng, Number(coords[1]), Number(coords[0]));
  }
  return Number.POSITIVE_INFINITY;
}

/**
 * Ranks store cards across 4 tiers:
 *   Tier 1: Up to 2 latest online stores user recently purchased from (not all-returned)
 *   Tier 2: Nearby online stores sorted by distance
 *   Tier 3: Recently verified / newly listed online stores (short-term boost window)
 *   Tier 4: Offline stores sorted strictly by distance
 */
export const rankNearbyStores = (
  stores = [],
  { recentMerchantIds = [], userLat, userLng, now = new Date(), newStoreWindowDays = 14 } = {}
) => {
  const recentOrderMap = new Map();
  recentMerchantIds.slice(0, 2).forEach((id, idx) => {
    recentOrderMap.set(String(id), idx);
  });

  const boostCutoffMs = now.getTime() - newStoreWindowDays * 24 * 60 * 60 * 1000;

  const isRecentlyVerified = (m) => {
    const ts = m?.verifiedAt || m?.createdAt;
    if (!ts) return false;
    const ms = new Date(ts).getTime();
    return Number.isFinite(ms) && ms >= boostCutoffMs;
  };

  const getTier = (m) => {
    if (!m?.isOnline) return 4;
    const idStr = String(m._id);
    if (recentOrderMap.has(idStr)) return 1;
    if (m.isNearby) return 2;
    if (isRecentlyVerified(m)) return 3;
    return 2.5;
  };

  return [...stores].sort((a, b) => {
    const tierA = getTier(a);
    const tierB = getTier(b);
    if (tierA !== tierB) return tierA - tierB;

    if (tierA === 1) {
      return recentOrderMap.get(String(a._id)) - recentOrderMap.get(String(b._id));
    }

    const distA = getMerchantDistanceKm(a, userLat, userLng);
    const distB = getMerchantDistanceKm(b, userLat, userLng);
    if (distA !== distB) return distA - distB;

    return String(a.shopName || '').localeCompare(String(b.shopName || ''));
  });
};
