import dotenv from "dotenv";
import mongoose from "mongoose";
import AppConfig from "../src/models/appConfig.model.js";

dotenv.config({ path: new URL("../.env", import.meta.url) });

const TARGET_VERSION = process.argv[2] || "1.1.4";

async function run() {
    if (!process.env.MONGODB_URI) {
        throw new Error("MONGODB_URI is not set in Backend/.env");
    }

    await mongoose.connect(process.env.MONGODB_URI.trim());

    const config = await AppConfig.getConfig();
    const prev = {
        minVersionAndroid: config.customerAppVersion?.minVersionAndroid,
        latestVersionAndroid: config.customerAppVersion?.latestVersionAndroid,
        mandatoryTitle: config.customerAppVersion?.mandatoryTitle,
        mandatoryMessage: config.customerAppVersion?.mandatoryMessage,
    };

    const mandatoryTitle = "Time for a Quick Update!";
    const mandatoryMessage =
        "We've made FlashFits faster, smoother, and even better for your shopping. Grab the latest update to jump right back in!";

    config.customerAppVersion = {
        ...(config.customerAppVersion?.toObject?.() || config.customerAppVersion || {}),
        minVersionAndroid: TARGET_VERSION,
        latestVersionAndroid: TARGET_VERSION,
        mandatoryTitle,
        mandatoryMessage,
    };

    await config.save();

    console.log("Updated AppConfig.customerAppVersion:", {
        previous: prev,
        current: {
            minVersionAndroid: config.customerAppVersion.minVersionAndroid,
            latestVersionAndroid: config.customerAppVersion.latestVersionAndroid,
            mandatoryTitle: config.customerAppVersion.mandatoryTitle,
            mandatoryMessage: config.customerAppVersion.mandatoryMessage,
        },
    });

    await mongoose.disconnect();
}

run().catch(async (err) => {
    console.error("Failed to update AppConfig:", err);
    await mongoose.disconnect().catch(() => {});
    process.exit(1);
});
