import mongoose from 'mongoose';
import dotenv from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
dotenv.config({ path: path.resolve(__dirname, '../.env') });

import Zone from '../src/models/zone.model.js';
import Merchant from '../src/models/merchant.model.js';
import Category from '../src/models/category.model.js';
import ProductFlat from '../src/models/productFlat.model.js';
import DeliveryRider from '../src/models/deliveryRider.model.js';
import AppConfig from '../src/models/appConfig.model.js';

const KOCHI_LNG = 76.2891;
const KOCHI_LAT = 10.0072;

// styleGroupId must be a 24-hex ObjectId string because Cart/CourierCart store productId as ObjectId.
const DEV_STYLE_TEE_ID = '6b1b00000000000000000001';
const DEV_STYLE_HOODIE_ID = '6b1b00000000000000000002';

async function main() {
  const uri = process.env.MONGODB_URI || process.env.MONGO_URI;
  if (!uri) {
    console.error('MONGODB_URI is not set in Backend/.env');
    process.exit(1);
  }
  if (process.env.NODE_ENV === 'production' && !process.argv.includes('--force')) {
    console.error('Refusing to seed when NODE_ENV=production without --force');
    process.exit(1);
  }

  await mongoose.connect(uri);
  console.log(`Connected to DB: ${mongoose.connection.db.databaseName}`);

  const cfg = await AppConfig.getConfig();
  if (cfg.isOrderPlacementEnabled !== true) {
    cfg.isOrderPlacementEnabled = true;
    await cfg.save();
  }

  // Clean up legacy non-ObjectId dev fixtures if an earlier run inserted them
  await ProductFlat.deleteMany({
    styleGroupId: { $in: ['DEV-STYLE-TEE-01', 'DEV-STYLE-HOODIE-01'] },
  });

  // 1. Active Zone covering Kochi test coordinates
  const boundaryBox = [[
    [76.15, 9.85],
    [76.45, 9.85],
    [76.45, 10.15],
    [76.15, 10.15],
    [76.15, 9.85],
  ]];

  const zone = await Zone.findOneAndUpdate(
    { zoneName: 'Kochi Dev Zone' },
    {
      $set: {
        zoneName: 'Kochi Dev Zone',
        city: 'Kochi',
        state: 'Kerala',
        status: 'Active',
        maxPendingOrders: 10,
        centerCoordinates: { type: 'Point', coordinates: [KOCHI_LNG, KOCHI_LAT] },
        boundary: { type: 'Polygon', coordinates: boundaryBox },
        deliveryBoundary: { type: 'Polygon', coordinates: boundaryBox },
      },
    },
    { upsert: true, new: true }
  );

  // 2. Verified, online test Merchant (supports both Try & Buy and Courier)
  const merchant = await Merchant.findOneAndUpdate(
    { email: 'dev.store@flashfits.test' },
    {
      $set: {
        shopName: 'FlashFits Dev Studio',
        ownerName: 'Dev Owner',
        email: 'dev.store@flashfits.test',
        phoneNumber: '+919999900002',
        pickupContactNumber: '+919999900002',
        isOnline: true,
        isVerified: true,
        isActive: true,
        isStoreActive: true,
        isZoneLive: true,
        isRegistrationFeePaid: true,
        status: 'active',
        enableCourierDelivery: true,
        shipsWithinHours: 24,
        acceptsReturns: true,
        fulfillmentType: 'store',
        storeType: 'single_brand',
        accountType: 'merchant',
        genderCategory: ['Men', 'Women'],
        zoneId: zone._id,
        zoneName: zone.zoneName,
        address: {
          street: 'MG Road, Kaloor',
          city: 'Kochi',
          state: 'Kerala',
          postalCode: '682017',
          latitude: KOCHI_LAT,
          longitude: KOCHI_LNG,
          location: { type: 'Point', coordinates: [KOCHI_LNG, KOCHI_LAT] },
        },
        operatingHours: {
          open: '00:00',
          close: '23:59',
          daysOpen: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'],
        },
      },
    },
    { upsert: true, new: true }
  );

  // 3. Categories (from ../seed_categories.js)
  const topwear = await Category.findOne({ slug: 'topwear' });
  const tshirt = await Category.findOne({ slug: 'topwear-t-shirt' });
  const hoodie = await Category.findOne({ slug: 'topwear-hoodie' });

  // 4. Test ProductFlat items (triable tee + courier/standard hoodie)
  const sampleProducts = [
    {
      styleGroupId: DEV_STYLE_TEE_ID,
      name: 'Dev Classic Cotton Tee',
      description: 'Seeded test product for local Try & Buy and Razorpay checkout testing.',
      merchantId: merchant._id,
      soldBy: merchant.shopName,
      categoryId: topwear?._id,
      subCategoryId: tshirt?._id,
      gender: ['MEN', 'WOMEN'],
      isTriable: true,
      isActive: true,
      isVerified: true,
      isDeleted: false,
      color: { name: 'Black', hex: '#111418' },
      size: 'M',
      stock: 25,
      reservedStock: 0,
      mrp: 799,
      price: 499,
      images: [{ url: 'https://images.unsplash.com/photo-1521572163474-6864f9cf17ab?auto=format&fit=crop&w=800&q=80' }],
    },
    {
      styleGroupId: DEV_STYLE_HOODIE_ID,
      name: 'Dev Spruce Zip Hoodie',
      description: 'Seeded test hoodie for courier & Try & Buy checkout testing.',
      merchantId: merchant._id,
      soldBy: merchant.shopName,
      categoryId: topwear?._id,
      subCategoryId: hoodie?._id,
      gender: ['MEN', 'WOMEN'],
      isTriable: false,
      isActive: true,
      isVerified: true,
      isDeleted: false,
      color: { name: 'Spruce', hex: '#0B4F4A' },
      size: 'L',
      stock: 25,
      reservedStock: 0,
      mrp: 1299,
      price: 899,
      images: [{ url: 'https://images.unsplash.com/photo-1556821840-3a63f95609a7?auto=format&fit=crop&w=800&q=80' }],
    },
  ];

  for (const item of sampleProducts) {
    const existing = await ProductFlat.findOne({
      styleGroupId: item.styleGroupId,
      'color.name': item.color.name,
      size: item.size,
    });
    if (existing) {
      Object.assign(existing, item);
      await existing.save();
    } else {
      await ProductFlat.create(item);
    }
  }

  // 5. Active test DeliveryRider in Kochi zone
  const rider = await DeliveryRider.findOneAndUpdate(
    { phone: '+919999900001' },
    {
      $set: {
        fullName: 'Dev Test Rider',
        email: 'dev.rider@flashfits.test',
        phone: '+919999900001',
        city: 'Kochi',
        area: 'Kaloor',
        pincode: '682017',
        isAvailable: true,
        isBusy: false,
        status: 'active',
        isVerified: true,
        onboardingFeePaid: true,
        zoneId: zone._id,
        zoneName: zone.zoneName,
        location: { coordinates: [KOCHI_LNG, KOCHI_LAT], updatedAt: new Date() },
      },
    },
    { upsert: true, new: true }
  );

  console.log('✅ Minimal dev test seed ready:');
  console.log(`   Zone:     ${zone.zoneName} (${zone._id})`);
  console.log(`   Merchant: ${merchant.shopName} (${merchant._id})`);
  console.log(`   Products: ${sampleProducts.map((p) => `${p.name} [${p.styleGroupId}]`).join(', ')}`);
  console.log(`   Rider:    ${rider.fullName} (${rider._id})`);

  await mongoose.disconnect();
}

main().catch((err) => {
  console.error('❌ Dev seed error:', err);
  process.exit(1);
});
