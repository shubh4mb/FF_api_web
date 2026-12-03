#!/usr/bin/env node
/**
 * FlashFits Self-Hosted Expo OTA Publisher
 *
 * Run from any FlashFits Expo app directory (e.g. flashfits-refactor):
 *   node "../FF Project/Backend/scripts/publish-ota.mjs" --notes "Fix checkout button"
 */

import { execFileSync, spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import readline from "node:readline";
import { parseArgs } from "node:util";

const MIME_BY_EXT = {
  ".js": "application/javascript",
  ".bundle": "application/javascript",
  ".hbc": "application/javascript",
  ".json": "application/json",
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

function ask(question, hidden = false) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({
      input: process.stdin,
      output: process.stdout,
    });
    if (hidden && process.stdout.isTTY) {
      const origWrite = rl._writeToOutput;
      rl._writeToOutput = function (str) {
        if (str.includes(question)) {
          origWrite.call(rl, question);
        } else if (str === "\r\n" || str === "\n") {
          origWrite.call(rl, "\n");
        } else {
          origWrite.call(rl, "*");
        }
      };
    }
    rl.question(question, (answer) => {
      rl.close();
      resolve(answer.trim());
    });
  });
}

function runCommand(cmd, args, cwd) {
  const result = spawnSync(cmd, args, {
    cwd,
    stdio: "inherit",
    shell: process.platform === "win32",
  });
  if (result.status !== 0) {
    throw new Error(`Command failed (${cmd} ${args.join(" ")}) with exit code ${result.status}`);
  }
}

function getGitCommit(cwd) {
  try {
    return execFileSync("git", ["rev-parse", "--short", "HEAD"], { cwd, encoding: "utf8" }).trim();
  } catch {
    return "";
  }
}

function resolvePublicExpoConfig(cwd, fallbackExpo) {
  try {
    const res = spawnSync("npx", ["expo", "config", "--type", "public", "--json"], {
      cwd,
      encoding: "utf8",
      shell: process.platform === "win32",
      stdio: ["ignore", "pipe", "ignore"],
    });
    if (res.status === 0 && res.stdout) {
      return JSON.parse(res.stdout);
    }
    return fallbackExpo;
  } catch {
    return fallbackExpo;
  }
}

function resolveRuntimeVersion(expoConfig, override) {
  if (override) return override;
  const rv = expoConfig?.runtimeVersion;
  if (typeof rv === "string" && rv.trim()) return rv.trim();
  if (rv && typeof rv === "object") {
    if (rv.policy === "appVersion" && expoConfig.version) return String(expoConfig.version);
    if (rv.policy === "sdkVersion" && expoConfig.sdkVersion) return `exposdk:${expoConfig.sdkVersion}`;
  }
  if (expoConfig?.version) return String(expoConfig.version);
  throw new Error("Could not determine runtimeVersion from app.json. Pass --runtime <version>.");
}

function inferAppSlug(expoConfig, override) {
  if (override) return override.toLowerCase();
  const url = expoConfig?.updates?.url || "";
  const match = url.match(/\/api\/ota\/([a-z0-9_-]+)\/manifest/i);
  if (match) return match[1].toLowerCase();
  const slug = String(expoConfig?.slug || "").toLowerCase();
  if (slug.includes("delivery")) return "delivery";
  if (slug.includes("merchant")) return "merchant";
  return "customer";
}

function hashBuffer(buffer) {
  const sha = crypto.createHash("sha256").update(buffer).digest();
  const md5Hex = crypto.createHash("md5").update(buffer).digest("hex");
  return {
    md5Hex,
    sha256Hex: sha.toString("hex"),
    hash: sha.toString("base64url"),
  };
}

async function readAssetFile(absPath, ext) {
  const buffer = await fs.readFile(absPath);
  const { md5Hex, sha256Hex, hash } = hashBuffer(buffer);
  const normalizedExt = ext ? (ext.startsWith(".") ? ext.toLowerCase() : `.${ext.toLowerCase()}`) : "";
  return {
    buffer,
    key: md5Hex,
    hash,
    sha256Hex,
    ext: normalizedExt,
    blobFilename: `${sha256Hex}${normalizedExt}`,
    contentType: MIME_BY_EXT[normalizedExt] || "application/octet-stream",
    sizeBytes: buffer.length,
  };
}

async function loginAdmin(baseUrl, email, password) {
  const res = await fetch(`${baseUrl}/api/auth/admin/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok || !json?.data?.token) {
    throw new Error(json?.message || `Admin login failed (${res.status})`);
  }
  return json.data.token;
}

async function checkMissingBlobs(baseUrl, token, blobs) {
  const res = await fetch(`${baseUrl}/api/admin/ota/blobs/check`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({
      blobs: blobs.map((b) => ({ sha256Hex: b.sha256Hex, ext: b.ext })),
    }),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(json?.message || `Blob check failed (${res.status})`);
  }
  return new Set((json?.data?.missing || []).map((m) => m.blobFilename));
}

async function uploadMissingBlobs(baseUrl, token, missingItems) {
  if (missingItems.length === 0) {
    console.log("All asset blobs already exist on VPS (0 bytes to upload).");
    return;
  }

  const MAX_BATCH_FILES = 15;
  const MAX_BATCH_BYTES = 8 * 1024 * 1024;
  let batch = [];
  let batchBytes = 0;
  let uploadedCount = 0;

  const flushBatch = async () => {
    if (batch.length === 0) return;
    const form = new FormData();
    const hashes = {};
    for (const item of batch) {
      const uploadName = `${item.sha256Hex}${item.ext}`;
      hashes[uploadName] = item.sha256Hex;
      form.append("files", new Blob([item.buffer]), uploadName);
    }
    form.append("hashes", JSON.stringify(hashes));

    const res = await fetch(`${baseUrl}/api/admin/ota/blobs`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
      body: form,
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(json?.message || `Blob upload failed (${res.status})`);
    }
    uploadedCount += batch.length;
    console.log(`Uploaded ${uploadedCount}/${missingItems.length} blobs...`);
    batch = [];
    batchBytes = 0;
  };

  for (const item of missingItems) {
    if (
      batch.length >= MAX_BATCH_FILES ||
      (batch.length > 0 && batchBytes + item.sizeBytes > MAX_BATCH_BYTES)
    ) {
      await flushBatch();
    }
    batch.push(item);
    batchBytes += item.sizeBytes;
  }
  await flushBatch();
}

async function main() {
  const { values } = parseArgs({
    options: {
      app: { type: "string" },
      channel: { type: "string" },
      platform: { type: "string", default: "all" },
      runtime: { type: "string" },
      notes: { type: "string", default: "" },
      url: { type: "string" },
      email: { type: "string" },
      password: { type: "string" },
      token: { type: "string" },
      "out-dir": { type: "string", default: "dist-ota" },
      "max-workers": { type: "string" },
      clear: { type: "boolean", default: false },
      "no-export": { type: "boolean", default: false },
      "no-activate": { type: "boolean", default: false },
    },
    allowPositionals: true,
  });

  const cwd = process.cwd();
  const appJsonPath = path.join(cwd, "app.json");
  const appJson = JSON.parse(await fs.readFile(appJsonPath, "utf8"));
  const rawExpo = appJson.expo || appJson;

  const appSlug = inferAppSlug(rawExpo, values.app);
  const channel = (
    values.channel ||
    rawExpo?.updates?.requestHeaders?.["expo-channel-name"] ||
    "production"
  ).toLowerCase();
  const baseUrl = (
    values.url ||
    process.env.OTA_BACKEND_URL ||
    rawExpo?.extra?.BACKEND_URL ||
    "https://api.theflashfits.com"
  ).replace(/\/+$/, "");
  const outDir = path.resolve(cwd, values["out-dir"]);
  const activate = !values["no-activate"];
  const targetPlatform = values.platform.toLowerCase();

  if (!["all", "ios", "android"].includes(targetPlatform)) {
    throw new Error(`Invalid --platform "${values.platform}". Use all, ios, or android.`);
  }

  console.log(`\nFlashFits OTA Publisher`);
  console.log(`  App:      ${appSlug}`);
  console.log(`  Channel:  ${channel}`);
  console.log(`  Platform: ${targetPlatform}`);
  console.log(`  Server:   ${baseUrl}`);

  if (!values["no-export"]) {
    await fs.rm(outDir, { recursive: true, force: true });
    const platformArgs =
      targetPlatform === "all"
        ? ["--platform", "ios", "--platform", "android"]
        : ["--platform", targetPlatform];
    const maxWorkers = values["max-workers"] || (process.platform === "win32" ? "1" : undefined);
    const extraArgs = [
      ...(maxWorkers ? ["--max-workers", String(maxWorkers)] : []),
      ...(values.clear ? ["--clear"] : []),
    ];
    console.log(`\nRunning npx expo export ${[...platformArgs, ...extraArgs].join(" ")}...`);
    runCommand("npx", ["expo", "export", ...platformArgs, ...extraArgs, "--output-dir", outDir], cwd);
  }

  const metadataPath = path.join(outDir, "metadata.json");
  const exportMeta = JSON.parse(await fs.readFile(metadataPath, "utf8"));
  const expoClient = resolvePublicExpoConfig(cwd, rawExpo);
  const runtimeVersion = resolveRuntimeVersion(expoClient, values.runtime);
  const gitCommit = getGitCommit(cwd);

  const exportedPlatforms = Object.keys(exportMeta.fileMetadata || {}).filter((p) =>
    targetPlatform === "all" ? p === "ios" || p === "android" : p === targetPlatform
  );
  if (exportedPlatforms.length === 0) {
    throw new Error(`No exported platforms found in ${metadataPath}`);
  }

  const blobMap = new Map();
  const platformBundles = {};

  for (const plat of exportedPlatforms) {
    const platMeta = exportMeta.fileMetadata[plat];
    const bundleAbs = path.join(outDir, platMeta.bundle);
    const bundleExt = path.extname(platMeta.bundle) || ".hbc";
    const launchAsset = await readAssetFile(bundleAbs, bundleExt);
    launchAsset.contentType = "application/javascript";
    blobMap.set(launchAsset.blobFilename, launchAsset);

    const assets = [];
    const seenAssetKeys = new Set();
    for (const a of platMeta.assets || []) {
      const assetAbs = path.join(outDir, a.path);
      const assetInfo = await readAssetFile(assetAbs, a.ext || path.extname(a.path));
      blobMap.set(assetInfo.blobFilename, assetInfo);
      if (seenAssetKeys.has(assetInfo.key)) continue;
      seenAssetKeys.add(assetInfo.key);
      assets.push({
        key: assetInfo.key,
        hash: assetInfo.hash,
        sha256Hex: assetInfo.sha256Hex,
        blobFilename: assetInfo.blobFilename,
        contentType: assetInfo.contentType,
        fileExtension: assetInfo.ext,
        sizeBytes: assetInfo.sizeBytes,
      });
    }

    platformBundles[plat] = {
      launchAsset: {
        key: launchAsset.key,
        hash: launchAsset.hash,
        sha256Hex: launchAsset.sha256Hex,
        blobFilename: launchAsset.blobFilename,
        contentType: "application/javascript",
        sizeBytes: launchAsset.sizeBytes,
      },
      assets,
    };
  }

  let token = values.token || process.env.OTA_ADMIN_TOKEN;
  if (!token) {
    const email = values.email || process.env.OTA_ADMIN_EMAIL || (await ask("Admin email: "));
    const password =
      values.password || process.env.OTA_ADMIN_PASSWORD || (await ask("Admin password: ", true));
    console.log("Authenticating with FlashFits backend...");
    token = await loginAdmin(baseUrl, email, password);
  }

  const allBlobs = Array.from(blobMap.values());
  const missingSet = await checkMissingBlobs(baseUrl, token, allBlobs);
  const missingBlobs = allBlobs.filter((b) => missingSet.has(b.blobFilename));
  console.log(
    `\nBlobs summary: ${allBlobs.length} total, ${allBlobs.length - missingBlobs.length} cached on VPS, ${missingBlobs.length} to upload.`
  );
  await uploadMissingBlobs(baseUrl, token, missingBlobs);

  for (const plat of exportedPlatforms) {
    const bundle = platformBundles[plat];
    const res = await fetch(`${baseUrl}/api/admin/ota/releases`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        appSlug,
        channel,
        runtimeVersion,
        platform: plat,
        launchAsset: bundle.launchAsset,
        assets: bundle.assets,
        expoClient,
        releaseNotes: values.notes,
        gitCommit,
        activate,
      }),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(json?.message || `Failed to publish ${plat} release (${res.status})`);
    }
    const rel = json?.data?.release;
    console.log(
      `Published ${plat.toUpperCase()} release: updateId=${rel?.updateId} runtime=${runtimeVersion} active=${rel?.isActive}`
    );
  }

  if (!values["no-export"]) {
    await fs.rm(outDir, { recursive: true, force: true });
  }

  console.log(`\nDone! OTA manifest URL: ${baseUrl}/api/ota/${appSlug}/manifest\n`);
}

main().catch((err) => {
  console.error(`\nOTA Publish Error: ${err.message}`);
  process.exit(1);
});
