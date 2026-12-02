import express from "express";
import { getOtaManifest, serveOtaAsset } from "../controllers/ota.controllers.js";

const router = express.Router();

// Public Expo Updates Protocol v1 routes
router.get("/assets/:blobFilename", serveOtaAsset);
router.get("/:appSlug/manifest", getOtaManifest);
router.get("/manifest", getOtaManifest);

export default router;
