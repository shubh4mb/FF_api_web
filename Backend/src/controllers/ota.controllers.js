import path from "path";
import { asyncHandler } from "../utils/asyncHandler.js";
import { ApiError } from "../utils/ApiError.js";
import {
  OTA_PROTOCOL_VERSION,
  OTA_SFV_VERSION,
  buildMultipartResponse,
  getBlobFilePath,
  getContentTypeForExtension,
  resolveClientUpdate,
} from "../services/otaUpdate.service.js";

function resolvePublicOrigin(req) {
  const configured = process.env.OTA_PUBLIC_BASE_URL?.trim().replace(/\/+$/, "");
  if (configured) return configured;

  const host = req.get("x-forwarded-host") || req.get("host");
  if (!host) {
    throw new ApiError(500, "Unable to determine public host for OTA assets");
  }

  const forwardedProto = req.get("x-forwarded-proto")?.split(",")[0]?.trim();
  const isLocalHost = /^(localhost|127\.0\.0\.1|192\.168\.|10\.|172\.)/i.test(host);
  const protocol = forwardedProto || (isLocalHost ? req.protocol : "https");

  return `${protocol}://${host}`;
}

/**
 * GET /api/ota/:appSlug/manifest (and GET /api/ota/manifest?app=customer)
 * Public Expo Updates Protocol v1 manifest & directive endpoint.
 */
export const getOtaManifest = asyncHandler(async (req, res) => {
  const appSlug = req.params.appSlug || req.query.app || "customer";
  const protocolVersion = req.get("expo-protocol-version");

  if (protocolVersion && protocolVersion !== OTA_PROTOCOL_VERSION) {
    throw new ApiError(400, `Unsupported expo-protocol-version "${protocolVersion}". Expected "${OTA_PROTOCOL_VERSION}".`);
  }

  const platform = req.get("expo-platform") || req.query.platform;
  const runtimeVersion = req.get("expo-runtime-version") || req.query.runtimeVersion;
  const channel = req.get("expo-channel-name") || req.query.channel || "production";
  const currentUpdateId = req.get("expo-current-update-id") || null;
  const embeddedUpdateId = req.get("expo-embedded-update-id") || null;

  const assetBaseUrl = `${resolvePublicOrigin(req)}/api/ota/assets`;

  const outcome = await resolveClientUpdate({
    appSlug,
    channel,
    runtimeVersion,
    platform,
    currentUpdateId,
    embeddedUpdateId,
    assetBaseUrl,
  });

  const { contentType, body } = buildMultipartResponse({
    partName: outcome.partName,
    payloadObj: outcome.payload,
    extensionsObj: outcome.extensions,
  });

  res.status(200);
  res.setHeader("expo-protocol-version", OTA_PROTOCOL_VERSION);
  res.setHeader("expo-sfv-version", OTA_SFV_VERSION);
  res.setHeader("cache-control", "private, max-age=0");
  res.setHeader("content-type", contentType);
  return res.send(body);
});

/**
 * GET /api/ota/assets/:blobFilename
 * Public immutable content-addressed asset server for Expo Updates.
 */
export const serveOtaAsset = asyncHandler(async (req, res) => {
  const { blobFilename } = req.params;
  const filePath = await getBlobFilePath(blobFilename);

  if (!filePath) {
    throw new ApiError(404, "OTA asset not found");
  }

  const ext = path.extname(blobFilename);
  const contentType = getContentTypeForExtension(ext);

  res.setHeader("Content-Type", contentType);
  res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
  return res.sendFile(filePath);
});
