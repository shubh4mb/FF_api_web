import Merchant from "../../models/merchant.model.js";
import { isBackendInTestMode, getTestMerchant } from "../../helperFns/testModeHelper.js";
import {
  buildNearbyMerchantFilter,
  partitionStoreCards,
  resolvePrimaryWarehouseId,
  LIVE_WAREHOUSE_QUERY,
  rankNearbyStores,
} from "../../helperFns/nearbyStoreHelper.js";
import { getNextOpeningDisplay } from "../../helperFns/storeScheduleHelper.js";

export const getNearbyMerchants = async (req, res) => {
  try {
    const { gender, strict } = req.query;
    const isStrict = strict === 'true';

    // ── Testing Mode Override (Isolate to SB Fashion in Stores Tab) ──
    const inTestMode = await isBackendInTestMode();
    if (inTestMode) {
      const testMerchant = await getTestMerchant();
      if (testMerchant) {
        const ProductFlat = (await import("../../models/productFlat.model.js")).default;
        const uniqueTestProducts = (await ProductFlat.distinct('styleGroupId', {
          merchantId: testMerchant._id,
          source: { $ne: 'warehouse' },
          isActive: true,
          isDeleted: { $ne: true }
        })).filter(Boolean);
        const count = uniqueTestProducts.length;
        return res.status(200).json({
          merchants: [{
            ...testMerchant,
            status: 'active',
            isActive: true,
            isOnline: true,
            isZoneLive: true,
            isStoreActive: true,
            stats: {
              ...(testMerchant.stats || {}),
              totalProducts: count
            }
          }],
          warehousePartners: [],
        });
      }
    }

    // Include consignment/lent-stock shops (fulfillmentType === 'warehouse') while excluding internal warehouse operator accounts
    const filter = buildNearbyMerchantFilter({
      isStrict,
      nearbyMerchantIds: req.nearbyMerchantIds,
      gender,
      includeOffline: true,
    });
    if (!filter) {
      return res.status(200).json({ merchants: [], warehousePartners: [] });
    }

    const merchants = await Merchant.find(filter)
      .select('shopName logo genderCategory shipsWithinHours isOnline zoneId isZoneLive address backgroundImage rating stats fulfillmentType storeType isMultiBrand assignedWarehouseIds warehouseAssignments verifiedAt createdAt operatingHours')
      .lean();

    const ProductFlat = (await import("../../models/productFlat.model.js")).default;
    const merchantsWithCount = await Promise.all(merchants.map(async (m) => {
      const uniqueProducts = (await ProductFlat.distinct('styleGroupId', { merchantId: m._id, isActive: true, isDeleted: { $ne: true } })).filter(Boolean);
      const count = uniqueProducts.length;
      return {
        ...m,
        stats: {
          ...m.stats,
          totalProducts: count
        }
      };
    }));

    const nearbySet = new Set(req.nearbyMerchantIds?.map(id => id.toString()) || []);
    const nearbyWhSet = new Set(req.nearbyWarehouseIds?.map(id => id.toString()) || []);

    const Warehouse = (await import("../../models/warehouse.model.js")).default;
    const liveWarehouses = await Warehouse.find(LIVE_WAREHOUSE_QUERY).lean();
    const liveWhSet = new Set(liveWarehouses.map(w => w._id.toString()));

    // In store page ..only show try and buy tag to those shop who are in zone (or fulfilled by a nearby warehouse).
    const merchantsWithNearby = merchantsWithCount
      .map(m => {
        const isWhFulfilled = m.fulfillmentType === 'warehouse';
        const primaryWarehouseId = isWhFulfilled
          ? resolvePrimaryWarehouseId(m, nearbyWhSet, liveWhSet)
          : null;
        return {
          ...m,
          isNearby: nearbySet.has(m._id.toString()) && (isWhFulfilled ? Boolean(primaryWarehouseId && nearbyWhSet.has(primaryWarehouseId)) : Boolean(m.isZoneLive)),
          isWarehouseFulfilled: isWhFulfilled,
          primaryWarehouseId,
        };
      })
      .filter(m => !(m.fulfillmentType === 'warehouse' && !m.primaryWarehouseId));

    // ── Include Live FlashFits Warehouses as Virtual Store Cards ──
    const warehouseStores = [];
    try {
      const visibleWarehouses = isStrict
        ? liveWarehouses.filter(wh => nearbyWhSet.has(wh._id.toString()))
        : liveWarehouses;

      for (const wh of visibleWarehouses) {
        const uniqueWh = (await ProductFlat.distinct('styleGroupId', {
          warehouseId: wh._id,
          source: 'warehouse',
          isActive: true,
          isDeleted: { $ne: true }
        })).filter(Boolean);
        warehouseStores.push({
          _id: wh._id.toString(),
          shopName: wh.name || 'FlashFits Warehouse Hub',
          logo: { url: '' },
          backgroundImage: { url: '' },
          genderCategory: ['MEN', 'WOMEN', 'KIDS', 'Unisex'],
          shipsWithinHours: 1,
          isOnline: true,
          isZoneLive: true,
          isNearby: nearbyWhSet.has(wh._id.toString()),
          isWarehouse: true,
          isMultiBrand: true,
          storeType: 'warehouse',
          rating: 4.9,
          address: wh.address || { city: 'FlashFits Hub' },
          stats: { totalProducts: uniqueWh.length }
        });
      }
    } catch (whErr) {
      console.error('Error attaching warehouse store:', whErr.message);
    }

    const { storeCards, warehousePartnerCards } = partitionStoreCards(merchantsWithNearby);

    let recentMerchantIds = [];
    const userId = req.user?.userId || req.user?.id;
    if (userId) {
      try {
        const Order = (await import("../../models/order.model.js")).default;
        const recentOrders = await Order.find({
          userId,
          orderStatus: { $nin: ['cancelled', 'rejected', 'payment_failed'] },
          merchantId: { $ne: null },
        })
          .sort({ createdAt: -1 })
          .limit(10)
          .select('merchantId items')
          .lean();

        const seen = new Set();
        for (const ord of recentOrders) {
          const items = Array.isArray(ord.items) ? ord.items : [];
          const hasKeptOrActiveItem =
            items.length === 0 ||
            items.some((it) => it.tryStatus !== 'returned' && it.tryStatus !== 'return');
          if (!hasKeptOrActiveItem) continue;
          const mid = String(ord.merchantId);
          if (!seen.has(mid)) {
            seen.add(mid);
            recentMerchantIds.push(mid);
            if (recentMerchantIds.length >= 2) break;
          }
        }
      } catch (recentErr) {
        console.warn('Recent store lookup skipped:', recentErr.message);
      }
    }

    const userLat = parseFloat(req.query.lat);
    const userLng = parseFloat(req.query.lng);
    const rankedStoreCards = rankNearbyStores(storeCards, {
      recentMerchantIds,
      userLat: Number.isFinite(userLat) ? userLat : undefined,
      userLng: Number.isFinite(userLng) ? userLng : undefined,
    }).map((m) => ({
      ...m,
      openingInfo: m.isOnline ? null : getNextOpeningDisplay(m),
    }));

    return res.status(200).json({
      merchants: [...warehouseStores, ...rankedStoreCards],
      warehousePartners: warehousePartnerCards,
    });
  } catch (error) {
    console.error('Error fetching nearby merchants:', error);
    res.status(500).json({ message: 'Server error fetching merchants' });
  }
};
