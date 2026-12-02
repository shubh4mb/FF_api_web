import crypto from "crypto";
import fs from "fs/promises";
import path from "path";
import { fileURLToPath } from "url";
import OtaRelease, {
  OTA_SUPPORTED_APPS,
  OTA_SUPPORTED_PLATFORMS,
} from "../models/otaRelease.model.js";
import { ApiError } from "../utils/ApiError.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DEFAULT_OTA_STORAGE_DIR = path.resolve(__dirname, "../../ota-releases");

export const OTA_PROTOCOL_VERSION = "1";
export const OTA_SFV_VERSION = "0";

const BLOB_FILENAME_REGEX = /^[a-f0-9]{64}(\.[a-z0-9]{1,10})?$/i;
const SHA256_HEX_REGEX = /^[a-f0-9]{64}$/i;
const SAFE_EXT_REGEX = /^\.[a-z0-9]{1,10}$/i;

const MIME_BY_EXT = {
  ".js": "application/javascript; charset=utf-8",
  ".bundle": "application/javascript; charset=utf-8",
  ".hbc": "application/octet-stream",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
  ".ttf": "font/ttf",
  ".otf": "font/otf",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".mp3": "audio/mpeg",
  ".wav": "audio/wav",
  ".mp4": "video/mp4",
};

export function getOtaStorageDir(customDir) {
  if (customDir) return path.resolve(customDir);
  if (process.env.OTA_STORAGE_DIR) return path.resolve(process.env.OTA_STORAGE_DIR);
  return DEFAULT_OTA_STORAGE_DIR;
}

export function getBlobsDir(customDir) {
  return path.join(getOtaStorageDir(customDir), "blobs");
}

export async function ensureBlobsDir(customDir) {
  const dir = getBlobsDir(customDir);
  await fs.mkdir(dir, { recursive: true });
  return dir;
}

export function normalizeExtension(ext) {
  if (!ext || typeof ext !== "string") return "";
  const trimmed = ext.trim().toLowerCase();
  if (!trimmed) return "";
  const withDot = trimmed.startsWith(".") ? trimmed : `.${trimmed}`;
  if (!SAFE_EXT_REGEX.test(withDot)) {
    throw new ApiError(400, `Invalid asset file extension: ${ext}`);
  }
  return withDot;
}

export function isValidBlobFilename(filename) {
  return typeof filename === "string" && BLOB_FILENAME_REGEX.test(filename);
}

export function buildBlobFilename(sha256Hex, ext = "") {
  if (typeof sha256Hex !== "string" || !SHA256_HEX_REGEX.test(sha256Hex)) {
    throw new ApiError(400, "Invalid SHA-256 hex digest");
  }
  const normalizedExt = normalizeExtension(ext);
  return `${sha256Hex.toLowerCase()}${normalizedExt}`;
}

export function computeSha256(buffer) {
  const hash = crypto.createHash("sha256").update(buffer);
  const digest = hash.digest();
  return {
    hex: digest.toString("hex"),
    base64url: digest.toString("base64url"),
  };
}

export function getContentTypeForExtension(ext, fallback = "application/octet-stream") {
  const normalized = ext ? normalizeExtension(ext) : "";
  return MIME_BY_EXT[normalized] || fallback;
}

export function validateAppSlug(appSlug) {
  const normalized = String(appSlug || "").trim().toLowerCase();
  if (!OTA_SUPPORTED_APPS.includes(normalized)) {
    throw new ApiError(400, `Unsupported app slug "${appSlug}". Expected one of: ${OTA_SUPPORTED_APPS.join(", ")}`);
  }
  return normalized;
}

export function validatePlatform(platform) {
  const normalized = String(platform || "").trim().toLowerCase();
  if (!OTA_SUPPORTED_PLATFORMS.includes(normalized)) {
    throw new ApiError(400, `Unsupported platform "${platform}". Expected ios or android`);
  }
  return normalized;
}

export function normalizeChannel(channel) {
  const normalized = String(channel || "production").trim().toLowerCase();
  if (!/^[a-z0-9][a-z0-9_-]{0,63}$/.test(normalized)) {
    throw new ApiError(400, `Invalid channel name "${channel}"`);
  }
  return normalized;
}

export async function checkMissingBlobs(items = [], storageDir) {
  const blobsDir = await ensureBlobsDir(storageDir);
  const missing = [];
  const existing = [];

  for (const item of items) {
    const blobFilename = buildBlobFilename(item.sha256Hex, item.ext || item.fileExtension || "");
    const targetPath = path.join(blobsDir, blobFilename);
    try {
      await fs.access(targetPath);
      existing.push(blobFilename);
    } catch {
      missing.push({
        sha256Hex: item.sha256Hex.toLowerCase(),
        ext: normalizeExtension(item.ext || item.fileExtension || ""),
        blobFilename,
      });
    }
  }

  return { missing, existing };
}

export async function saveBlob({ buffer, declaredSha256Hex = null, ext = "", storageDir }) {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
    throw new ApiError(400, "Blob buffer is empty");
  }

  const { hex, base64url } = computeSha256(buffer);
  if (declaredSha256Hex && declaredSha256Hex.toLowerCase() !== hex) {
    throw new ApiError(400, `SHA-256 mismatch: expected ${declaredSha256Hex}, computed ${hex}`);
  }

  const blobFilename = buildBlobFilename(hex, ext);
  const blobsDir = await ensureBlobsDir(storageDir);
  const targetPath = path.join(blobsDir, blobFilename);

  try {
    await fs.access(targetPath);
  } catch {
    const tempPath = `${targetPath}.${crypto.randomUUID()}.tmp`;
    await fs.writeFile(tempPath, buffer);
    await fs.rename(tempPath, targetPath);
  }

  return {
    sha256Hex: hex,
    hash: base64url,
    blobFilename,
    sizeBytes: buffer.length,
  };
}

export async function getBlobFilePath(blobFilename, storageDir) {
  if (!isValidBlobFilename(blobFilename)) {
    return null;
  }
  const blobsDir = getBlobsDir(storageDir);
  const resolved = path.resolve(blobsDir, blobFilename);
  if (!resolved.startsWith(blobsDir + path.sep)) {
    return null;
  }
  try {
    await fs.access(resolved);
    return resolved;
  } catch {
    return null;
  }
}

export function buildExpoManifest({ release, assetBaseUrl }) {
  const baseUrl = String(assetBaseUrl || "").replace(/\/+$/, "");
  if (!baseUrl) {
    throw new Error("assetBaseUrl is required to build an Expo manifest");
  }

  const createdAtDate = release.publishedAt || release.createdAt || new Date();
  const createdAt = createdAtDate instanceof Date ? createdAtDate.toISOString() : new Date(createdAtDate).toISOString();

  const launchAsset = {
    hash: release.launchAsset.hash,
    key: release.launchAsset.key,
    contentType: release.launchAsset.contentType || "application/javascript",
    url: `${baseUrl}/${release.launchAsset.blobFilename}`,
  };

  const assets = (release.assets || []).map((asset) => {
    const entry = {
      hash: asset.hash,
      key: asset.key,
      contentType: asset.contentType,
      url: `${baseUrl}/${asset.blobFilename}`,
    };
    if (asset.fileExtension) {
      entry.fileExtension = asset.fileExtension;
    }
    return entry;
  });

  return {
    id: release.updateId,
    createdAt,
    runtimeVersion: release.runtimeVersion,
    launchAsset,
    assets,
    metadata: release.metadata && typeof release.metadata === "object" ? release.metadata : {},
    extra: release.extra && typeof release.extra === "object" ? release.extra : {},
  };
}

export function buildMultipartResponse({ partName, payloadObj, extensionsObj = null, boundary }) {
  const safeBoundary = boundary || `expo-updates-${crypto.randomUUID().replace(/-/g, "")}`;
  const chunks = [];

  chunks.push(
    `--${safeBoundary}\r\n` +
      `Content-Disposition: form-data; name="${partName}"\r\n` +
      `Content-Type: application/json; charset=utf-8\r\n\r\n` +
      `${JSON.stringify(payloadObj)}\r\n`
  );

  if (extensionsObj !== null && extensionsObj !== undefined) {
    chunks.push(
      `--${safeBoundary}\r\n` +
        `Content-Disposition: form-data; name="extensions"\r\n` +
        `Content-Type: application/json; charset=utf-8\r\n\r\n` +
        `${JSON.stringify(extensionsObj)}\r\n`
    );
  }

  chunks.push(`--${safeBoundary}--\r\n`);

  return {
    contentType: `multipart/mixed; boundary=${safeBoundary}`,
    body: chunks.join(""),
  };
}

export async function resolveClientUpdate({
  appSlug,
  channel = "production",
  runtimeVersion,
  platform,
  currentUpdateId = null,
  embeddedUpdateId = null,
  assetBaseUrl,
  model = OtaRelease,
}) {
  const validApp = validateAppSlug(appSlug);
  const validPlatform = validatePlatform(platform);
  const validChannel = normalizeChannel(channel);
  const trimmedRuntime = String(runtimeVersion || "").trim();

  if (!trimmedRuntime) {
    throw new ApiError(400, "Missing expo-runtime-version header");
  }

  const activeRelease = await model
    .findOne({
      appSlug: validApp,
      channel: validChannel,
      runtimeVersion: trimmedRuntime,
      platform: validPlatform,
      isActive: true,
    })
    .sort({ publishedAt: -1, createdAt: -1 })
    .lean();

  if (!activeRelease) {
    return {
      kind: "directive",
      partName: "directive",
      payload: { type: "noUpdateAvailable" },
      extensions: null,
    };
  }

  if (activeRelease.directiveType === "rollBackToEmbedded") {
    if (embeddedUpdateId && currentUpdateId && currentUpdateId === embeddedUpdateId) {
      return {
        kind: "directive",
        partName: "directive",
        payload: { type: "noUpdateAvailable" },
        extensions: null,
      };
    }

    const commitTime = (activeRelease.commitTime || activeRelease.publishedAt || new Date()).toISOString();
    return {
      kind: "directive",
      partName: "directive",
      payload: {
        type: "rollBackToEmbedded",
        parameters: { commitTime },
      },
      extensions: null,
    };
  }

  if (currentUpdateId && currentUpdateId === activeRelease.updateId) {
    return {
      kind: "directive",
      partName: "directive",
      payload: { type: "noUpdateAvailable" },
      extensions: null,
    };
  }

  const manifest = buildExpoManifest({ release: activeRelease, assetBaseUrl });
  return {
    kind: "manifest",
    partName: "manifest",
    payload: manifest,
    extensions: { assetRequestHeaders: {} },
  };
}

async function verifyReleaseBlobsExist(launchAsset, assets, storageDir) {
  const items = [launchAsset, ...(assets || [])];
  for (const item of items) {
    if (!item || !isValidBlobFilename(item.blobFilename)) {
      throw new ApiError(400, `Invalid blobFilename in asset manifest: ${item?.blobFilename}`);
    }
    const resolved = await getBlobFilePath(item.blobFilename, storageDir);
    if (!resolved) {
      throw new ApiError(400, `Missing uploaded asset blob on server: ${item.blobFilename}`);
    }
  }
}

export async function publishRelease({
  appSlug,
  channel = "production",
  runtimeVersion,
  platform,
  launchAsset,
  assets = [],
  expoClient = null,
  metadata = {},
  releaseNotes = "",
  gitCommit = "",
  activate = true,
  adminId = null,
  storageDir,
  model = OtaRelease,
}) {
  const validApp = validateAppSlug(appSlug);
  const validPlatform = validatePlatform(platform);
  const validChannel = normalizeChannel(channel);
  const trimmedRuntime = String(runtimeVersion || "").trim();

  if (!trimmedRuntime) {
    throw new ApiError(400, "runtimeVersion is required");
  }
  if (!launchAsset || !launchAsset.hash || !launchAsset.key || !launchAsset.blobFilename) {
    throw new ApiError(400, "launchAsset with hash, key, and blobFilename is required");
  }

  await verifyReleaseBlobsExist(launchAsset, assets, storageDir);

  const normalizedLaunchAsset = {
    key: String(launchAsset.key),
    hash: String(launchAsset.hash),
    sha256Hex: String(launchAsset.sha256Hex).toLowerCase(),
    blobFilename: String(launchAsset.blobFilename),
    contentType: launchAsset.contentType || "application/javascript",
    sizeBytes: Number(launchAsset.sizeBytes || 0),
  };

  const normalizedAssets = (assets || []).map((a) => ({
    key: String(a.key),
    hash: String(a.hash),
    sha256Hex: String(a.sha256Hex).toLowerCase(),
    blobFilename: String(a.blobFilename),
    contentType: a.contentType || getContentTypeForExtension(a.fileExtension),
    fileExtension: a.fileExtension ? normalizeExtension(a.fileExtension) : undefined,
    sizeBytes: Number(a.sizeBytes || 0),
  }));

  if (activate) {
    await model.updateMany(
      {
        appSlug: validApp,
        channel: validChannel,
        runtimeVersion: trimmedRuntime,
        platform: validPlatform,
        isActive: true,
      },
      { $set: { isActive: false } }
    );
  }

  const extra = expoClient ? { expoClient } : {};
  const release = await model.create({
    appSlug: validApp,
    channel: validChannel,
    runtimeVersion: trimmedRuntime,
    platform: validPlatform,
    updateId: crypto.randomUUID(),
    directiveType: "manifest",
    commitTime: new Date(),
    isActive: Boolean(activate),
    launchAsset: normalizedLaunchAsset,
    assets: normalizedAssets,
    extra,
    metadata: metadata && typeof metadata === "object" ? metadata : {},
    releaseNotes: String(releaseNotes || "").trim(),
    gitCommit: String(gitCommit || "").trim(),
    publishedBy: adminId || null,
    publishedAt: new Date(),
  });

  return release;
}

export async function activateRelease(releaseId, { model = OtaRelease } = {}) {
  const release = await model.findById(releaseId);
  if (!release) {
    throw new ApiError(404, "OTA release not found");
  }

  await model.updateMany(
    {
      appSlug: release.appSlug,
      channel: release.channel,
      runtimeVersion: release.runtimeVersion,
      platform: release.platform,
      isActive: true,
      _id: { $ne: release._id },
    },
    { $set: { isActive: false } }
  );

  release.isActive = true;
  await release.save();
  return release;
}

export async function rollbackToEmbedded({
  appSlug,
  channel = "production",
  runtimeVersion,
  platform,
  releaseNotes = "Rolled back to embedded binary",
  adminId = null,
  model = OtaRelease,
}) {
  const validApp = validateAppSlug(appSlug);
  const validPlatform = validatePlatform(platform);
  const validChannel = normalizeChannel(channel);
  const trimmedRuntime = String(runtimeVersion || "").trim();

  if (!trimmedRuntime) {
    throw new ApiError(400, "runtimeVersion is required");
  }

  await model.updateMany(
    {
      appSlug: validApp,
      channel: validChannel,
      runtimeVersion: trimmedRuntime,
      platform: validPlatform,
      isActive: true,
    },
    { $set: { isActive: false } }
  );

  const now = new Date();
  const rollbackDoc = await model.create({
    appSlug: validApp,
    channel: validChannel,
    runtimeVersion: trimmedRuntime,
    platform: validPlatform,
    updateId: crypto.randomUUID(),
    directiveType: "rollBackToEmbedded",
    commitTime: now,
    isActive: true,
    assets: [],
    extra: {},
    metadata: {},
    releaseNotes: String(releaseNotes || "Rolled back to embedded binary").trim(),
    publishedBy: adminId || null,
    publishedAt: now,
  });

  return rollbackDoc;
}

export async function listReleases(filters = {}, { model = OtaRelease } = {}) {
  const query = {};
  if (filters.appSlug) query.appSlug = validateAppSlug(filters.appSlug);
  if (filters.channel) query.channel = normalizeChannel(filters.channel);
  if (filters.platform) query.platform = validatePlatform(filters.platform);
  if (filters.runtimeVersion) query.runtimeVersion = String(filters.runtimeVersion).trim();

  const limit = Math.min(Math.max(parseInt(filters.limit, 10) || 50, 1), 200);

  return model
    .find(query)
    .populate("publishedBy", "name email")
    .sort({ publishedAt: -1, createdAt: -1 })
    .limit(limit)
    .lean();
}

export async function deleteRelease(releaseId, { storageDir, model = OtaRelease } = {}) {
  const release = await model.findById(releaseId);
  if (!release) {
    throw new ApiError(404, "OTA release not found");
  }
  if (release.isActive) {
    throw new ApiError(400, "Cannot delete an active OTA release. Activate another release or roll back first.");
  }

  const candidateBlobs = new Set();
  if (release.launchAsset?.blobFilename) {
    candidateBlobs.add(release.launchAsset.blobFilename);
  }
  for (const asset of release.assets || []) {
    if (asset?.blobFilename) {
      candidateBlobs.add(asset.blobFilename);
    }
  }

  await model.deleteOne({ _id: release._id });

  const removedBlobs = [];
  if (candidateBlobs.size > 0) {
    const blobsDir = getBlobsDir(storageDir);
    for (const blobFilename of candidateBlobs) {
      if (!isValidBlobFilename(blobFilename)) continue;
      const stillReferenced = await model.exists({
        $or: [
          { "launchAsset.blobFilename": blobFilename },
          { "assets.blobFilename": blobFilename },
        ],
      });
      if (!stillReferenced) {
        const filePath = path.join(blobsDir, blobFilename);
        try {
          await fs.unlink(filePath);
          removedBlobs.push(blobFilename);
        } catch {
          // Ignore if already absent on disk
        }
      }
    }
  }

  return { deletedId: release._id, removedBlobsCount: removedBlobs.length };
}
