import mongoose from 'mongoose';
import dotenv from 'dotenv';
import fs from 'fs';
import Zone from './src/models/zone.model.js';
import Merchant from './src/models/merchant.model.js';

dotenv.config();

const zonesToSeed = [
  {
    _id: new mongoose.Types.ObjectId("693a802547a90f3057e66607"),
    zoneName: "Kaloor",
    city: "Kochi",
    state: "Kerala",
    status: "Active",
    centerCoordinates: {
      type: "Point",
      coordinates: [76.289116, 10.007209]
    },
    boundary: {
      type: "Polygon",
      coordinates: [[
        [76.265, 9.970],
        [76.315, 9.970],
        [76.315, 10.015],
        [76.265, 10.015],
        [76.265, 9.970]
      ]]
    },
    deliveryBoundary: {
      type: "Polygon",
      coordinates: [[
        [76.250, 9.950],
        [76.330, 9.950],
        [76.330, 10.030],
        [76.250, 10.030],
        [76.250, 9.950]
      ]]
    }
  },
  {
    _id: new mongoose.Types.ObjectId("693a802547a90f3057e66608"),
    zoneName: "Edapally",
    city: "Kochi",
    state: "Kerala",
    status: "Active",
    centerCoordinates: {
      type: "Point",
      coordinates: [76.3101, 10.0242]
    },
    boundary: {
      type: "Polygon",
      coordinates: [[
        [76.290, 10.010],
        [76.325, 10.010],
        [76.325, 10.035],
        [76.290, 10.035],
        [76.290, 10.010]
      ]]
    },
    deliveryBoundary: {
      type: "Polygon",
      coordinates: [[
        [76.270, 9.990],
        [76.345, 9.990],
        [76.345, 10.055],
        [76.270, 10.055],
        [76.270, 9.990]
      ]]
    }
  },
  {
    _id: new mongoose.Types.ObjectId("693a802547a90f3057e66609"),
    zoneName: "Kadavanthra",
    city: "Kochi",
    state: "Kerala",
    status: "Active",
    centerCoordinates: {
      type: "Point",
      coordinates: [76.2990, 9.9670]
    },
    boundary: {
      type: "Polygon",
      coordinates: [[
        [76.280, 9.950],
        [76.310, 9.950],
        [76.310, 9.980],
        [76.280, 9.980],
        [76.280, 9.950]
      ]]
    },
    deliveryBoundary: {
      type: "Polygon",
      coordinates: [[
        [76.260, 9.930],
        [76.330, 9.930],
        [76.330, 10.000],
        [76.260, 10.000],
        [76.260, 9.930]
      ]]
    }
  }
];

async function seedData() {
  try {
    const mongoUri = process.env.MONGODB_URI;
    if (!mongoUri) {
      throw new Error("MONGODB_URI not found in .env");
    }

    console.log(`Connecting to: ${mongoUri.replace(/:([^@]+)@/, ':****@')}`);
    await mongoose.connect(mongoUri);
    console.log("Connected to MongoDB successfully.");

    // 1. Seed Zones first
    console.log("\nSeeding zones...");
    for (const zoneData of zonesToSeed) {
      // Check if zone already exists by ID
      const existingZone = await Zone.findById(zoneData._id);
      if (!existingZone) {
        const newZone = new Zone(zoneData);
        await newZone.save();
        console.log(`✅ Created Zone: "${zoneData.zoneName}"`);
      } else {
        console.log(`ℹ️ Zone "${zoneData.zoneName}" already exists, skipping.`);
      }
    }

    // 2. Read merchants from JSON file
    console.log("\nReading dummy_merchants.json...");
    const rawMerchants = JSON.parse(fs.readFileSync('./dummy_merchants.json', 'utf-8'));
    console.log(`Loaded ${rawMerchants.length} merchants from file.`);

    // 3. Insert Merchants
    console.log("\nSeeding merchants...");
    for (const merchantRaw of rawMerchants) {
      // Convert ID strings to ObjectIds
      const merchantData = {
        ...merchantRaw,
        _id: new mongoose.Types.ObjectId(merchantRaw._id),
        zoneId: new mongoose.Types.ObjectId(merchantRaw.zoneId)
      };

      // Delete existing merchant with this ID or email to prevent duplicates
      await Merchant.deleteMany({
        $or: [
          { _id: merchantData._id },
          { email: merchantData.email }
        ]
      });

      const newMerchant = new Merchant(merchantData);
      await newMerchant.save();
      console.log(`✅ Seeded Merchant: "${merchantData.shopName}" (${merchantData.zoneName})`);
    }

    console.log("\n🎉 Seeding of zones and merchants completed successfully!");

  } catch (error) {
    console.error("❌ Seeding failed:", error);
  } finally {
    await mongoose.disconnect();
    console.log("Disconnected from database.");
  }
}

seedData();
