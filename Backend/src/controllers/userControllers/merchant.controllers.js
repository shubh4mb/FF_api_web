import Merchant from "../../models/merchant.model.js";
import { isBackendInTestMode, getTestMerchant } from "../../helperFns/testModeHelper.js";
import {
  buildNearbyMerchantFilter,
  partitionStoreCards,
  resolvePrimaryWarehouseId,
} from "../../helperFns/nearbyStoreHelper.js";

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
    });
    if (!filter) {
      return res.status(200).json({ merchants: [], warehousePartners: [] });
    }

    const merchants = await Merchant.find(filter)
      .select('shopName logo genderCategory shipsWithinHours isOnline zoneId isZoneLive address backgroundImage rating stats fulfillmentType storeType isMultiBrand assignedWarehouseIds warehouseAssignments')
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

    // In store page ..only show try and buy tag to those shop who are in zone (or fulfilled by a nearby warehouse).
    const merchantsWithNearby = merchantsWithCount.map(m => ({
      ...m,
      isNearby: nearbySet.has(m._id.toString()) && (m.fulfillmentType === 'warehouse' ? true : Boolean(m.isZoneLive)),
      isWarehouseFulfilled: m.fulfillmentType === 'warehouse',
      primaryWarehouseId: m.fulfillmentType === 'warehouse'
        ? resolvePrimaryWarehouseId(m, nearbyWhSet)
        : null,
    }));

    // ── Include FlashFits Warehouse as a Virtual Store Card ──
    const warehouseStores = [];
    try {
      const Warehouse = (await import("../../models/warehouse.model.js")).default;
      const activeWarehouses = await Warehouse.find({ isActive: true }).lean();
      const uniqueWarehouseProducts = (await ProductFlat.distinct('styleGroupId', {
        $or: [{ source: 'warehouse' }, { warehouseId: { $exists: true, $ne: null } }],
        isActive: true,
        isDeleted: { $ne: true }
      })).filter(Boolean);
      const totalWarehouseProducts = uniqueWarehouseProducts.length;

      if (activeWarehouses.length > 0) {
        for (const wh of activeWarehouses) {
          const uniqueWh = (await ProductFlat.distinct('styleGroupId', {
            $or: [{ warehouseId: wh._id }, { source: 'warehouse' }],
            isActive: true,
            isDeleted: { $ne: true }
          })).filter(Boolean);
          const whCount = uniqueWh.length;
          warehouseStores.push({
            _id: wh._id.toString(),
            shopName: wh.name || 'FlashFits Warehouse Hub',
            logo: { url: '' },
            backgroundImage: { url: '' },
            genderCategory: ['MEN', 'WOMEN', 'KIDS', 'Unisex'],
            shipsWithinHours: 1,
            isOnline: true,
            isZoneLive: true,
            isNearby: true,
            isWarehouse: true,
            isMultiBrand: true,
            storeType: 'warehouse',
            rating: 4.9,
            address: wh.address || { city: 'FlashFits Hub' },
            stats: { totalProducts: whCount > 0 ? whCount : totalWarehouseProducts }
          });
        }
      } else if (totalWarehouseProducts > 0) {
        warehouseStores.push({
          _id: 'ff-warehouse-hub',
          shopName: 'FlashFits Warehouse Hub',
          logo: { url: '' },
          backgroundImage: { url: '' },
          genderCategory: ['MEN', 'WOMEN', 'KIDS', 'Unisex'],
          shipsWithinHours: 1,
          isOnline: true,
          isZoneLive: true,
          isNearby: true,
          isWarehouse: true,
          isMultiBrand: true,
          storeType: 'warehouse',
          rating: 4.9,
          address: { city: 'FlashFits Hub' },
          stats: { totalProducts: totalWarehouseProducts }
        });
      }
    } catch (whErr) {
      console.error('Error attaching warehouse store:', whErr.message);
    }

    const { storeCards, warehousePartnerCards } = partitionStoreCards(merchantsWithNearby);

    return res.status(200).json({
      merchants: [...warehouseStores, ...storeCards],
      warehousePartners: warehousePartnerCards,
    });
  } catch (error) {
    console.error('Error fetching nearby merchants:', error);
    res.status(500).json({ message: 'Server error fetching merchants' });
  }
};
