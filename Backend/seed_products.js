import mongoose from 'mongoose';
import dotenv from 'dotenv';
import fs from 'fs';
import Merchant from './src/models/merchant.model.js';
import Category from './src/models/category.model.js';
import Product from './src/models/product.model.js';
import Brand from './src/models/brand.model.js';
import Collection from './src/models/collection.model.js';
import Attribute from './src/models/attribute.model.js';

dotenv.config();

// Cloudinary images to reuse
const cloudinaryImages = [
  {
    public_id: "category/image/obgihzf7itfpeiy3tjj8",
    url: "https://res.cloudinary.com/dpmliygpg/image/upload/v1777047165/category/image/obgihzf7itfpeiy3tjj8.jpg"
  },
  {
    public_id: "category/image/azdp6lcrye7traoniryz",
    url: "https://res.cloudinary.com/dpmliygpg/image/upload/v1777047002/category/image/azdp6lcrye7traoniryz.jpg"
  },
  {
    public_id: "category/image/zxecnk8ot8wgszb2navk",
    url: "https://res.cloudinary.com/dpmliygpg/image/upload/v1777360999/category/image/zxecnk8ot8wgszb2navk.jpg"
  },
  {
    public_id: "category/image/h1hdyxysplqpjhw9l4cw",
    url: "https://res.cloudinary.com/dpmliygpg/image/upload/v1777367500/category/image/h1hdyxysplqpjhw9l4cw.jpg"
  },
  {
    public_id: "category/image/vdzxnewncxpjapaybp0b",
    url: "https://res.cloudinary.com/dpmliygpg/image/upload/v1777367894/category/image/vdzxnewncxpjapaybp0b.jpg"
  },
  {
    public_id: "merchant_logos/g7xnzhmoxqtdgjxhtduh",
    url: "https://res.cloudinary.com/dpmliygpg/image/upload/v1773083218/merchant_logos/g7xnzhmoxqtdgjxhtduh.jpg"
  }
];

const colorsList = [
  { name: "Navy Blue", hex: "#000080" },
  { name: "Olive Green", hex: "#808000" },
  { name: "Crimson Red", hex: "#DC143C" },
  { name: "Classic White", hex: "#FFFFFF" },
  { name: "Charcoal Black", hex: "#36454F" },
  { name: "Beige", hex: "#F5F5DC" },
  { name: "Mustard Yellow", hex: "#FFDB58" }
];

const sizesList = ["S", "M", "L", "XL", "XXL"];

async function seedProducts() {
  try {
    const mongoUri = process.env.MONGODB_URI;
    if (!mongoUri) {
      throw new Error("MONGODB_URI not found in .env");
    }

    console.log(`Connecting to: ${mongoUri.replace(/:([^@]+)@/, ':****@')}`);
    await mongoose.connect(mongoUri);
    console.log("Connected to MongoDB successfully.");

    // 1. Create a dummy Brand if none exists
    let brand = await Brand.findOne({ name: "FlashFits Classic" });
    if (!brand) {
      brand = new Brand({
        name: "FlashFits Classic",
        createdByType: "Admin",
        isActive: true,
        isVerified: true
      });
      await brand.save();
      console.log(`✅ Created default Brand: "${brand.name}"`);
    } else {
      console.log(`ℹ️ Brand already exists.`);
    }

    // 2. Create standard collections if none exist
    let trendingCol = await Collection.findOne({ name: "Trending Now" });
    if (!trendingCol) {
      trendingCol = new Collection({ name: "Trending Now", description: "Most popular choices this week" });
      await trendingCol.save();
    }
    let newArrivalsCol = await Collection.findOne({ name: "New Arrivals" });
    if (!newArrivalsCol) {
      newArrivalsCol = new Collection({ name: "New Arrivals", description: "Just added fashion favorites" });
      await newArrivalsCol.save();
    }

    // 3. Create dummy Attributes if none exist
    let fabricAttr = await Attribute.findOne({ name: "Fabric" });
    if (!fabricAttr) {
      const topwearCat = await Category.findOne({ slug: "topwear" });
      fabricAttr = new Attribute({
        name: "Fabric",
        categoryId: topwearCat ? topwearCat._id : new mongoose.Types.ObjectId(),
        inputType: "select",
        isFilterable: true,
        values: [
          { label: "Cotton", value: "cotton" },
          { label: "Polyester", value: "polyester" },
          { label: "Linen", value: "linen" }
        ]
      });
      await fabricAttr.save();
    }

    // 4. Fetch all merchants
    const merchants = await Merchant.find({ isActive: true });
    if (merchants.length === 0) {
      console.log("❌ No active merchants found in DB. Run seed_merchants.js first.");
      process.exit(1);
    }
    console.log(`Fetched ${merchants.length} active merchants.`);

    // 5. Fetch categories
    const categories = await Category.find({ isActive: true });
    console.log(`Fetched ${categories.length} active categories.`);

    // Map keywords to DB Category IDs (Level 0 and Level 1)
    // We will helper function to find category pair (L0 and L1)
    const getCategoryDetails = (productType) => {
      let l0 = null;
      let l1 = null;

      productType = productType.toLowerCase();

      if (productType.includes("shirt") || productType.includes("polo")) {
        l0 = categories.find(c => c.slug === "topwear");
        l1 = categories.find(c => c.slug === "shirt" || c.slug === "t-shirt" || c.slug === "polo-t-shirts");
      } else if (productType.includes("skirt")) {
        l0 = categories.find(c => c.slug === "bottomwear");
        l1 = categories.find(c => c.slug === "skirts");
      } else if (productType.includes("kurta") || productType.includes("ethnic")) {
        l0 = categories.find(c => c.slug === "ethnic-wear");
        l1 = categories.find(c => c.slug === "kurta");
      } else if (productType.includes("hoodie") || productType.includes("winter") || productType.includes("jacket") || productType.includes("coat")) {
        l0 = categories.find(c => c.slug === "winter-wear");
        l1 = categories.find(c => c.slug === "hoodies");
      } else if (productType.includes("athleisure") || productType.includes("activewear") || productType.includes("trackpants")) {
        l0 = categories.find(c => c.slug === "athleisure");
      } else if (productType.includes("sleepwear")) {
        l0 = categories.find(c => c.slug === "sleepwear");
      } else if (productType.includes("innerwear")) {
        l0 = categories.find(c => c.slug === "innerwear");
      } else if (productType.includes("jeans") || productType.includes("trousers")) {
        l0 = categories.find(c => c.slug === "bottomwear");
      }

      // Fallback to topwear & t-shirt if not matched
      if (!l0) {
        l0 = categories.find(c => c.slug === "topwear") || categories[0];
      }
      return {
        categoryId: l0._id,
        subCategoryId: l1 ? l1._id : undefined
      };
    };

    // 6. Delete all existing products to prevent duplicates
    console.log("Clearing existing products...");
    await Product.deleteMany({});

    const productsToSeed = [];

    // 7. Loop over merchants and generate 10 products for each
    for (const merchant of merchants) {
      console.log(`Generating products for merchant: ${merchant.shopName}`);

      // Get allowed genders for this merchant (default to MEN and WOMEN if empty)
      const allowedGenders = (merchant.genderCategory && merchant.genderCategory.length > 0)
        ? merchant.genderCategory.map(g => g.toUpperCase())
        : ["MEN", "WOMEN"];

      // Get merchant product categories or use standard categories list
      const merchantCategories = (merchant.category && merchant.category.length > 0)
        ? merchant.category
        : ["T-Shirts", "Shirts", "Jeans", "Jackets", "Hoodies"];

      for (let i = 0; i < 10; i++) {
        // Round robin pick a merchant category
        const mCat = merchantCategories[i % merchantCategories.length];
        
        // Pick a gender supported by the merchant
        const gender = allowedGenders[i % allowedGenders.length];

        // Resolve Category L0/L1 from DB
        const catDetails = getCategoryDetails(mCat);

        // Generate product details
        const productName = `${gender === "KIDS" ? "Kids" : gender === "MEN" ? "Men's" : "Women's"} ${mCat} - Spec ${i + 1}`;
        const description = `This is a premium high-quality ${mCat.toLowerCase()} designed for maximum comfort and styling. Crafted with premium materials, this item from ${merchant.shopName} represents the ultimate combination of elegance and durability. Perfect for both casual outings and daily wear.`;
        
        // Random ratings & reviews
        const ratings = Number((Math.random() * (4.9 - 3.8) + 3.8).toFixed(1));
        const numReviews = Math.floor(Math.random() * 145) + 5;

        // Is triable? Majority (80%) is true
        const isTriable = Math.random() < 0.8;

        // Make variants (1-2 colors)
        const variantsCount = Math.floor(Math.random() * 2) + 1;
        const variants = [];

        for (let v = 0; v < variantsCount; v++) {
          const colorObj = colorsList[(i + v) % colorsList.length];
          const mrp = Math.floor(Math.random() * (1999 - 999) + 999);
          const discount = Math.random() < 0.7 ? Math.floor(Math.random() * 40) + 10 : 0; // 10% to 50% discount or 0
          const price = Math.round(mrp * (1 - discount / 100));

          // Generate sizes
          const sizes = sizesList.map(sz => ({
            size: sz,
            stock: Math.floor(Math.random() * 30) + 5
          }));

          // Pick 2 different images from Cloudinary list
          const img1 = cloudinaryImages[(i + v) % cloudinaryImages.length];
          const img2 = cloudinaryImages[(i + v + 1) % cloudinaryImages.length];
          const images = [img1, img2];

          variants.push({
            color: colorObj,
            sizes,
            mrp,
            price,
            discount,
            images
          });
        }

        // Features
        const features = new Map([
          ["Material", "100% Premium Cotton"],
          ["Fit", "Slim Fit"],
          ["Sleeve", mCat.toLowerCase().includes("shirt") ? "Long Sleeve" : "Short Sleeve"],
          ["Washing", "Machine Wash Cold"]
        ]);

        // Attributes
        const attributes = [
          {
            attributeId: fabricAttr._id,
            value: "cotton"
          }
        ];

        // Tags
        const tags = [
          mCat.toLowerCase(),
          gender.toLowerCase(),
          "fashion",
          "premium",
          merchant.shopName.toLowerCase().replace(/ /g, "-")
        ];

        // Collections
        const collectionIds = [
          (i % 2 === 0) ? trendingCol._id : newArrivalsCol._id
        ];

        const productData = {
          name: productName,
          merchantId: merchant._id,
          brandId: brand._id,
          categoryId: catDetails.categoryId,
          subCategoryId: catDetails.subCategoryId,
          gender: [gender],
          soldBy: merchant.shopName,
          styleName: `FF-${1000 + i}`,
          description,
          features,
          attributes,
          tags,
          collectionIds,
          variants,
          isTriable,
          ratings,
          numReviews,
          isActive: true,
          isDeleted: false
        };

        productsToSeed.push(productData);
      }
    }

    // 8. Insert into Database
    console.log(`\nInserting ${productsToSeed.length} products to database...`);
    const seededProducts = await Product.insertMany(productsToSeed);
    console.log(`✅ Successfully seeded ${seededProducts.length} products.`);

    // 9. Write to JSON file for local reference/persistence
    console.log("Writing seeded products to dummy_products.json...");
    fs.writeFileSync('./dummy_products.json', JSON.stringify(seededProducts, null, 2));
    console.log("✅ Successfully wrote dummy_products.json.");

  } catch (err) {
    console.error("❌ Seeding products failed:", err);
  } finally {
    await mongoose.disconnect();
    console.log("Disconnected from database.");
  }
}

seedProducts();
