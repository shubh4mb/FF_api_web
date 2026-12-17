import mongoose from 'mongoose';
import dotenv from 'dotenv';
import readline from 'readline';

dotenv.config();

const rl = readline.createInterface({
  input: process.stdin,
  output: process.stdout
});

const askQuestion = (query) => new Promise((resolve) => rl.question(query, resolve));

async function cloneDatabase() {
  const sourceUri = process.env.MONGODB_URI;
  if (!sourceUri) {
    console.error("❌ MONGODB_URI is not defined in your .env file!");
    process.exit(1);
  }

  console.log(`Source DB URI: ${sourceUri.replace(/:([^@]+)@/, ':****@')}`);
  
  // Ask user for the Target DB URI or database name
  console.log("\nWhere would you like to duplicate this database?");
  console.log("1. To a new database name on the same MongoDB cluster");
  console.log("2. To a completely different MONGODB_URI string");
  
  const choice = await askQuestion("Enter choice (1 or 2): ");
  let targetUri = "";

  if (choice.trim() === "1") {
    const newDbName = await askQuestion("Enter the new database name (e.g. ff_backup): ");
    if (!newDbName.trim()) {
      console.log("❌ Database name cannot be empty.");
      process.exit(1);
    }
    // Parse source URI and append/replace database name
    const urlObj = new URL(sourceUri);
    urlObj.pathname = `/${newDbName.trim()}`;
    targetUri = urlObj.toString();
  } else if (choice.trim() === "2") {
    targetUri = await askQuestion("Enter target MONGODB_URI connection string: ");
    if (!targetUri.trim()) {
      console.log("❌ Target URI cannot be empty.");
      process.exit(1);
    }
  } else {
    console.log("❌ Invalid choice.");
    process.exit(1);
  }

  console.log(`\nTarget DB URI: ${targetUri.replace(/:([^@]+)@/, ':****@')}`);
  const confirm = await askQuestion("\nAre you sure you want to proceed with the clone? (y/n): ");
  if (confirm.toLowerCase() !== 'y' && confirm.toLowerCase() !== 'yes') {
    console.log("Operation aborted.");
    process.exit(0);
  }

  let sourceConn, targetConn;
  try {
    console.log("\nConnecting to source database...");
    sourceConn = await mongoose.createConnection(sourceUri).asPromise();
    console.log("✅ Connected to source database.");

    console.log("Connecting to target database...");
    targetConn = await mongoose.createConnection(targetUri).asPromise();
    console.log("✅ Connected to target database.");

    // Retrieve collections from the source database
    const collections = await sourceConn.db.listCollections().toArray();
    console.log(`Found ${collections.length} collections in source database.`);

    for (const collInfo of collections) {
      const collName = collInfo.name;
      // Skip system collections
      if (collName.startsWith('system.')) continue;

      console.log(`\nCloning collection: "${collName}"...`);
      const docs = await sourceConn.db.collection(collName).find({}).toArray();

      if (docs.length > 0) {
        // Clear target collection first to avoid duplicate keys
        await targetConn.db.collection(collName).deleteMany({});
        // Insert docs
        await targetConn.db.collection(collName).insertMany(docs);
        console.log(`  └─ Copied ${docs.length} documents.`);
      } else {
        console.log(`  └─ Collection is empty, skipped.`);
      }
    }

    console.log("\n🎉 Database duplication completed successfully!");

  } catch (error) {
    console.error("❌ Error during cloning process:", error);
  } finally {
    if (sourceConn) await sourceConn.close();
    if (targetConn) await targetConn.close();
    rl.close();
  }
}

cloneDatabase();
