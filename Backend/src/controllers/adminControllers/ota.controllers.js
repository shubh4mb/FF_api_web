import path from "path";
import { asyncHandler } from "../../utils/asyncHandler.js";
import { ApiError } from "../../utils/ApiError.js";
import { ApiResponse } from "../../utils/ApiResponse.js";
import {
  activateRelease,
  checkMissingBlobs,
  deleteRelease,
  listReleases,
  publishRelease,
  rollbackToEmbedded,
  saveBlob,
} from "../../services/otaUpdate.service.js";

/**
 * POST /api/admin/ota/blobs/check
 * Body: { blobs: [{ sha256Hex, ext }] }
 */
export const checkOtaBlobs = asyncHandler(async (req, res) => {
  const { blobs } = req.body;
  if (!Array.isArray(blobs)) {
    throw new ApiError(400, "blobs array is required");
  }

  const result = await checkMissingBlobs(blobs);
  return res.status(200).json(new ApiResponse(200, result, "Blob availability checked"));
});

/**
 * POST /api/admin/ota/blobs
 * Multipart upload (field: files). Optional JSON map `hashes` keyed by originalname -> sha256Hex.
 */
export const uploadOtaBlobs = asyncHandler(async (req, res) => {
  const files = req.files;
  if (!Array.isArray(files) || files.length === 0) {
    throw new ApiError(400, "No asset files uploaded");
  }

  let declaredHashes = {};
  if (req.body?.hashes) {
    try {
      declaredHashes =
        typeof req.body.hashes === "string" ? JSON.parse(req.body.hashes) : req.body.hashes;
    } catch {
      throw new ApiError(400, "Invalid hashes JSON payload");
    }
  }

  const uploaded = [];
  for (const file of files) {
    const ext = path.extname(file.originalname || "").toLowerCase();
    const declared = declaredHashes?.[file.originalname] || null;
    const saved = await saveBlob({
      buffer: file.buffer,
      declaredSha256Hex: declared,
      ext,
    });
    uploaded.push({
      originalname: file.originalname,
      ...saved,
    });
  }

  return res.status(201).json(new ApiResponse(201, { uploaded }, "OTA blobs uploaded"));
});

/**
 * POST /api/admin/ota/releases
 */
export const createOtaRelease = asyncHandler(async (req, res) => {
  const {
    appSlug,
    channel,
    runtimeVersion,
    platform,
    launchAsset,
    assets,
    expoClient,
    metadata,
    releaseNotes,
    gitCommit,
    activate,
  } = req.body;

  const release = await publishRelease({
    appSlug,
    channel,
    runtimeVersion,
    platform,
    launchAsset,
    assets,
    expoClient,
    metadata,
    releaseNotes,
    gitCommit,
    activate: activate !== undefined ? Boolean(activate) : true,
    adminId: req.adminId,
  });

  return res.status(201).json(new ApiResponse(201, { release }, "OTA release published"));
});

/**
 * GET /api/admin/ota/releases
 */
export const getOtaReleases = asyncHandler(async (req, res) => {
  const releases = await listReleases({
    appSlug: req.query.appSlug,
    channel: req.query.channel,
    platform: req.query.platform,
    runtimeVersion: req.query.runtimeVersion,
    limit: req.query.limit,
  });

  return res.status(200).json(new ApiResponse(200, { releases }, "OTA releases fetched"));
});

/**
 * PATCH /api/admin/ota/releases/:id/activate
 */
export const activateOtaRelease = asyncHandler(async (req, res) => {
  const release = await activateRelease(req.params.id);
  return res.status(200).json(new ApiResponse(200, { release }, "OTA release activated"));
});

/**
 * POST /api/admin/ota/rollback
 */
export const rollbackOtaRelease = asyncHandler(async (req, res) => {
  const { appSlug, channel, runtimeVersion, platform, releaseNotes } = req.body;
  const rollback = await rollbackToEmbedded({
    appSlug,
    channel,
    runtimeVersion,
    platform,
    releaseNotes,
    adminId: req.adminId,
  });

  return res
    .status(201)
    .json(new ApiResponse(201, { release: rollback }, "Rollback to embedded binary activated"));
});

/**
 * DELETE /api/admin/ota/releases/:id
 */
export const deleteOtaRelease = asyncHandler(async (req, res) => {
  const result = await deleteRelease(req.params.id);
  return res.status(200).json(new ApiResponse(200, result, "OTA release deleted"));
});
