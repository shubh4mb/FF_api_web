import express from "express";
import { verifyAdmin } from "../middleware/adminAuth.middleware.js";
import otaUpload, { handleOtaUploadError } from "../middleware/otaUpload.middleware.js";
import {
  activateOtaRelease,
  checkOtaBlobs,
  createOtaRelease,
  deleteOtaRelease,
  getOtaReleases,
  rollbackOtaRelease,
  uploadOtaBlobs,
} from "../controllers/adminControllers/ota.controllers.js";

const router = express.Router();

router.use(verifyAdmin);

router.post("/blobs/check", checkOtaBlobs);
router.post("/blobs", otaUpload.array("files", 100), handleOtaUploadError, uploadOtaBlobs);
router.get("/releases", getOtaReleases);
router.post("/releases", createOtaRelease);
router.patch("/releases/:id/activate", activateOtaRelease);
router.post("/rollback", rollbackOtaRelease);
router.delete("/releases/:id", deleteOtaRelease);

export default router;
