import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isConsignmentMerchantNearby,
  splitMerchantsByFulfillment,
  buildGenderVariants,
  buildNearbyMerchantFilter,
  partitionStoreCards,
  resolvePrimaryWarehouseId,
  LIVE_WAREHOUSE_QUERY,
  isWarehouseLive,
  buildWarehouseExclusionConditions,
  rankNearbyStores,
  isMerchantInTryAndBuyRange,
  resolveProductAvailabilityFlags,
} from './nearbyStoreHelper.js';

test('isConsignmentMerchantNearby matches active assigned warehouses in range', () => {
  const wh1 = '65a000000000000000000001';
  const wh2 = '65a000000000000000000002';
  const nearbyWh = new Set([wh1]);

  assert.equal(
    isConsignmentMerchantNearby(
      {
        fulfillmentType: 'warehouse',
        assignedWarehouseIds: [wh1],
        warehouseAssignments: [{ warehouseId: wh1, isActive: true }],
      },
      nearbyWh
    ),
    true
  );

  // Paused in that warehouse -> not nearby
  assert.equal(
    isConsignmentMerchantNearby(
      {
        fulfillmentType: 'warehouse',
        assignedWarehouseIds: [wh1],
        warehouseAssignments: [{ warehouseId: wh1, isActive: false }],
      },
      nearbyWh
    ),
    false
  );

  // Assigned to a different warehouse out of range -> not nearby
  assert.equal(
    isConsignmentMerchantNearby(
      {
        fulfillmentType: 'warehouse',
        assignedWarehouseIds: [wh2],
      },
      nearbyWh
    ),
    false
  );

  // Non-warehouse merchant -> false
  assert.equal(
    isConsignmentMerchantNearby(
      {
        fulfillmentType: 'store',
        assignedWarehouseIds: [wh1],
      },
      nearbyWh
    ),
    false
  );
});

test('splitMerchantsByFulfillment excludes warehouse operators and separates consignment shops', () => {
  const merchants = [
    { _id: '1', accountType: 'warehouse', fulfillmentType: 'warehouse' },
    { _id: '2', accountType: 'merchant', fulfillmentType: 'warehouse', isStoreActive: false },
    { _id: '3', accountType: 'merchant', fulfillmentType: 'store', address: { location: { coordinates: [76.2, 9.9] } } },
    { _id: '4', accountType: 'merchant', fulfillmentType: 'hybrid', address: { location: { coordinates: [76.3, 9.9] } } },
    { _id: '5', accountType: 'merchant', fulfillmentType: 'store' }, // missing coordinates
    { _id: '6', accountType: 'merchant', fulfillmentType: 'store', isStoreActive: false, address: { location: { coordinates: [76.3, 9.9] } } },
  ];

  const { physicalMerchants, consignmentMerchants } = splitMerchantsByFulfillment(merchants);
  assert.deepEqual(physicalMerchants.map((m) => m._id), ['3', '4']);
  assert.deepEqual(consignmentMerchants.map((m) => m._id), ['2']);
});

test('buildNearbyMerchantFilter allows consignment merchants in strict mode and excludes warehouse operators', () => {
  const strictFilter = buildNearbyMerchantFilter({
    isStrict: true,
    nearbyMerchantIds: ['m1'],
    gender: 'WOMEN',
  });

  assert.deepEqual(strictFilter.accountType, { $ne: 'warehouse' });
  assert.deepEqual(strictFilter._id, { $in: ['m1'] });
  assert.deepEqual(strictFilter.$and, [
    {
      $or: [
        { fulfillmentType: 'warehouse' },
        { isStoreActive: { $ne: false } },
      ],
    },
    {
      $or: [
        { fulfillmentType: 'warehouse' },
        { isOnline: true, isZoneLive: true },
      ],
    },
  ]);
  assert.ok(strictFilter.genderCategory.$in.includes('WOMEN'));

  assert.equal(
    buildNearbyMerchantFilter({ isStrict: true, nearbyMerchantIds: [] }),
    null
  );
});

test('partitionStoreCards splits physical/hybrid stores from warehouse partners', () => {
  const { storeCards, warehousePartnerCards } = partitionStoreCards([
    { _id: '1', shopName: 'Shoppe', fulfillmentType: 'hybrid' },
    { _id: '2', shopName: 'Urban', fulfillmentType: 'warehouse' },
    { _id: '3', shopName: 'Local Boutique', fulfillmentType: 'store' },
  ]);

  assert.deepEqual(storeCards.map((m) => m._id), ['1', '3']);
  assert.deepEqual(warehousePartnerCards.map((m) => m._id), ['2']);
});

test('resolvePrimaryWarehouseId prefers active nearby warehouse and skips deactivated ones', () => {
  const wh1 = '65a000000000000000000001';
  const wh2 = '65a000000000000000000002';

  assert.equal(
    resolvePrimaryWarehouseId(
      {
        assignedWarehouseIds: [wh1, wh2],
        warehouseAssignments: [
          { warehouseId: wh1, isActive: false },
          { warehouseId: wh2, isActive: true },
        ],
      },
      new Set([wh1, wh2])
    ),
    wh2
  );

  assert.equal(
    resolvePrimaryWarehouseId(
      { assignedWarehouseIds: [wh1, wh2] },
      new Set([wh2])
    ),
    wh2
  );
});

test('buildGenderVariants expands gender strings with Unisex and Kids sub-genders', () => {
  assert.equal(buildGenderVariants(undefined), null);
  assert.equal(buildGenderVariants('All'), null);

  const men = buildGenderVariants('Men');
  assert.ok(men.includes('MEN'));
  assert.ok(men.includes('Unisex'));
  assert.ok(!men.includes('WOMEN'));

  const kids = buildGenderVariants('Kids');
  assert.ok(kids.includes('KIDS'));
  assert.ok(kids.includes('Boys'));
  assert.ok(kids.includes('GIRLS'));
  assert.ok(kids.includes('UNISEX'));
});

test('isWarehouseLive requires both isActive !== false and isOnline !== false', () => {
  assert.equal(isWarehouseLive(null), false);
  assert.equal(isWarehouseLive(undefined), false);
  assert.equal(isWarehouseLive({ isActive: true, isOnline: true }), true);
  assert.equal(isWarehouseLive({ isActive: true }), true); // legacy docs without isOnline
  assert.equal(isWarehouseLive({ isActive: false, isOnline: true }), false);
  assert.equal(isWarehouseLive({ isActive: true, isOnline: false }), false);
  assert.equal(isWarehouseLive({ isActive: false, isOnline: false }), false);
  assert.deepEqual(LIVE_WAREHOUSE_QUERY, { isActive: true, isOnline: { $ne: false } });
});

test('buildWarehouseExclusionConditions excludes all warehouse products when no warehouses are live', () => {
  const noLiveExclusions = buildWarehouseExclusionConditions([], []);
  assert.deepEqual(noLiveExclusions, [
    { warehouseId: { $exists: true, $ne: null } },
    { source: 'warehouse' },
  ]);

  const someLiveExclusions = buildWarehouseExclusionConditions(
    ['wh1'],
    [{ merchantId: 'm1', warehouseId: 'wh1' }]
  );
  assert.deepEqual(someLiveExclusions, [
    { warehouseId: { $exists: true, $ne: null, $nin: ['wh1'] } },
    { merchantId: 'm1', warehouseId: 'wh1' },
  ]);
});

test('resolvePrimaryWarehouseId excludes offline warehouses when liveWarehouseIdSet is provided', () => {
  const wh1 = '65a000000000000000000001';
  const wh2 = '65a000000000000000000002';

  // wh1 is nearby but offline; wh2 is live
  assert.equal(
    resolvePrimaryWarehouseId(
      { assignedWarehouseIds: [wh1, wh2] },
      new Set([wh1]),
      new Set([wh2])
    ),
    wh2
  );

  // All assigned warehouses are offline -> null
  assert.equal(
    resolvePrimaryWarehouseId(
      { assignedWarehouseIds: [wh1] },
      new Set([wh1]),
      new Set()
    ),
    null
  );
});

test('rankNearbyStores orders Tier 1 recent, Tier 2 nearby online, Tier 3 new online, Tier 4 offline by distance', () => {
  const now = new Date('2026-12-11T12:00:00Z');
  const stores = [
    { _id: 'off_far', shopName: 'Offline Far', isOnline: false, isNearby: true, distanceKm: 5 },
    { _id: 'off_near', shopName: 'Offline Near', isOnline: false, isNearby: true, distanceKm: 1.2 },
    { _id: 'new_online', shopName: 'New Online', isOnline: true, isNearby: false, verifiedAt: '2026-12-08T00:00:00Z', distanceKm: 9 },
    { _id: 'near_2km', shopName: 'Near 2km', isOnline: true, isNearby: true, distanceKm: 2 },
    { _id: 'recent_1', shopName: 'Recent 1', isOnline: true, isNearby: true, distanceKm: 6 },
  ];

  const ranked = rankNearbyStores(stores, {
    recentMerchantIds: ['recent_1', 'off_near'],
    now,
  });

  assert.deepEqual(
    ranked.map((s) => s._id),
    ['recent_1', 'near_2km', 'new_online', 'off_near', 'off_far']
  );
});

test('isMerchantInTryAndBuyRange treats offline in-range live-zone merchants as nearby', () => {
  assert.equal(
    isMerchantInTryAndBuyRange({ isOnline: false, isZoneLive: true, fulfillmentType: 'store' }, true),
    true
  );
  assert.equal(
    isMerchantInTryAndBuyRange({ isOnline: true, isZoneLive: false, fulfillmentType: 'store' }, true),
    false
  );
  assert.equal(
    isMerchantInTryAndBuyRange({ isOnline: false, isZoneLive: false, fulfillmentType: 'warehouse' }, true),
    true
  );
  assert.equal(
    isMerchantInTryAndBuyRange({ isOnline: true, isZoneLive: true, fulfillmentType: 'store' }, false),
    false
  );
});

test('resolveProductAvailabilityFlags keeps isNearby true for offline in-range stores and nearby warehouses', () => {
  const nearbyOffline = resolveProductAvailabilityFlags(
    {
      merchantId: { _id: 'm1', isOnline: false, isZoneLive: true },
      source: 'shop',
    },
    { nearbyMerchantIdSet: new Set(['m1']), nearbyWarehouseIdSet: new Set() }
  );
  assert.equal(nearbyOffline.isNearby, true);
  assert.equal(nearbyOffline.isOnline, false);
  assert.equal(nearbyOffline.isInstantBuyable, false);

  const farMerchantWithNearbyWarehouseStock = resolveProductAvailabilityFlags(
    {
      merchantId: { _id: 'm_far', isOnline: false, isZoneLive: true },
      source: 'warehouse',
      warehouseId: 'wh1',
    },
    { nearbyMerchantIdSet: new Set(), nearbyWarehouseIdSet: new Set(['wh1']) }
  );
  assert.equal(farMerchantWithNearbyWarehouseStock.isWarehouseListing, true);
  assert.equal(farMerchantWithNearbyWarehouseStock.isNearby, true);
  assert.equal(farMerchantWithNearbyWarehouseStock.isOnline, true);
  assert.equal(farMerchantWithNearbyWarehouseStock.isInstantBuyable, true);
});
