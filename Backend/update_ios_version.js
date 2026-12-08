import mongoose from "mongoose";
import dotenv from "dotenv";
import AppConfig from "./src/models/appConfig.model.js";

dotenv.config();

const TARGET_VERSION = "1.1.4";

const updateIosVersion = async () => {
    try {
        if (!process.env.MONGODB_URI) {
            console.error("MONGODB_URI is not defined in .env");
            process.exit(1);
        }

        await mongoose.connect(process.env.MONGODB_URI);
        console.log("Connected to MongoDB.");

        const config = await AppConfig.getConfig();

        console.log("Before update:", {
            minVersionIos: config.customerAppVersion?.minVersionIos,
            latestVersionIos: config.customerAppVersion?.latestVersionIos,
            minVersionAndroid: config.customerAppVersion?.minVersionAndroid,
            latestVersionAndroid: config.customerAppVersion?.latestVersionAndroid,
        });

        config.customerAppVersion.minVersionIos = TARGET_VERSION;
        config.customerAppVersion.latestVersionIos = TARGET_VERSION;
        await config.save();

        const updated = await AppConfig.getConfig();
        console.log("After update:", {
            minVersionIos: updated.customerAppVersion?.minVersionIos,
            latestVersionIos: updated.customerAppVersion?.latestVersionIos,
            minVersionAndroid: updated.customerAppVersion?.minVersionAndroid,
            latestVersionAndroid: updated.customerAppVersion?.latestVersionAndroid,
        });

        await mongoose.disconnect();
        process.exit(0);
    } catch (error) {
        console.error("Failed to update iOS version:", error);
        process.exit(1);
    }
};

updateIosVersion();
