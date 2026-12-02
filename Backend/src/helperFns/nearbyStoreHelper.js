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
export const buildNearbyMerchantFilter = ({ isStrict, nearbyMerchantIds = [], gender }) => {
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
        { isOnline: true, isZoneLive: true },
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
 * Resolves the primary active warehouse ID for a merchant (preferring a nearby warehouse).
 * Used by the Customer App to redirect a warehouse-partner tap to the warehouse hub page
 * with that partner pre-selected.
 *
 * @param {object} merchant
 * @param {Set<string>} nearbyWarehouseIdSet
 * @returns {string|null}
 */
export const resolvePrimaryWarehouseId = (merchant, nearbyWarehouseIdSet) => {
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
    .filter((id) => Boolean(id) && isActiveAssignment(id));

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
