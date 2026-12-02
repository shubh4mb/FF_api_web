import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  activateRelease,
  buildExpoManifest,
  buildMultipartResponse,
  checkMissingBlobs,
  computeSha256,
  deleteRelease,
  getBlobFilePath,
  isValidBlobFilename,
  normalizeChannel,
  publishRelease,
  resolveClientUpdate,
  rollbackToEmbedded,
  saveBlob,
  validateAppSlug,
  validatePlatform,
} from "./otaUpdate.service.js";

function createInMemoryOtaModel(initialDocs = []) {
  const docs = initialDocs.map((d) => ({ ...d }));
  let idCounter = 1;

  const matches = (doc, query) => {
    for (const [key, val] of Object.entries(query)) {
      if (key === "$or") {
        if (!val.some((sub) => matches(doc, sub))) return false;
        continue;
      }
      if (val && typeof val === "object" && "$ne" in val) {
        if (String(doc[key]) === String(val.$ne)) return false;
        continue;
      }
      if (key === "launchAsset.blobFilename") {
        if (doc.launchAsset?.blobFilename !== val) return false;
        continue;
      }
      if (key === "assets.blobFilename") {
        if (!(doc.assets || []).some((a) => a.blobFilename === val)) return false;
        continue;
      }
      if (String(doc[key]) !== String(val)) return false;
    }
    return true;
  };

  const wrapDoc = (doc) => ({
    ...doc,
    async save() {
      const idx = docs.findIndex((d) => String(d._id) === String(this._id));
      if (idx >= 0) docs[idx] = { ...this };
      return this;
    },
  });

  return {
    _docs: docs,
    findOne(query) {
      const found = docs.filter((d) => matches(d, query));
      return {
        sort() {
          return this;
        },
        async lean() {
          return found[found.length - 1] || null;
        },
      };
    },
    async findById(id) {
      const found = docs.find((d) => String(d._id) === String(id));
      return found ? wrapDoc(found) : null;
    },
    async updateMany(query, update) {
      for (const doc of docs) {
        if (matches(doc, query) && update.$set) {
          Object.assign(doc, update.$set);
        }
      }
    },
    async create(payload) {
      const doc = {
        _id: `rel_${idCounter++}`,
        createdAt: new Date(),
        ...payload,
      };
      docs.push(doc);
      return wrapDoc(doc);
    },
    async deleteOne(query) {
      const idx = docs.findIndex((d) => matches(d, query));
      if (idx >= 0) docs.splice(idx, 1);
    },
    async exists(query) {
      return docs.some((d) => matches(d, query));
    },
  };
}

test("computeSha256 produces RFC 4648 base64url without padding", () => {
  const { hex, base64url } = computeSha256(Buffer.from("flashfits-ota-bundle"));
  assert.equal(hex.length, 64);
  assert.ok(!base64url.includes("="));
  assert.ok(!base64url.includes("+"));
  assert.ok(!base64url.includes("/"));
});

test("isValidBlobFilename prevents path traversal and invalid names", () => {
  const { hex } = computeSha256(Buffer.from("sample"));
  assert.equal(isValidBlobFilename(`${hex}.hbc`), true);
  assert.equal(isValidBlobFilename(`${hex}.png`), true);
  assert.equal(isValidBlobFilename(hex), true);
  assert.equal(isValidBlobFilename(`../${hex}.png`), false);
  assert.equal(isValidBlobFilename("not-a-sha256.png"), false);
  assert.equal(isValidBlobFilename(`${hex}.verylongextensionname`), false);
});

test("validateAppSlug, validatePlatform, and normalizeChannel fail closed on invalid input", () => {
  assert.equal(validateAppSlug("Customer"), "customer");
  assert.equal(validatePlatform("Android"), "android");
  assert.equal(normalizeChannel("Production"), "production");
  assert.throws(() => validateAppSlug("unknown"), /Unsupported app slug/);
  assert.throws(() => validatePlatform("windows"), /Unsupported platform/);
  assert.throws(() => normalizeChannel("../bad"), /Invalid channel name/);
});

test("buildExpoManifest and buildMultipartResponse conform to Expo Updates Protocol v1", () => {
  const manifest = buildExpoManifest({
    release: {
      updateId: "11111111-1111-4111-8111-111111111111",
      publishedAt: new Date("2026-12-01T10:00:00.000Z"),
      runtimeVersion: "1.1.3",
      launchAsset: {
        key: "md5launch",
        hash: "sha256launch",
        blobFilename: "a".repeat(64) + ".hbc",
        contentType: "application/javascript",
      },
      assets: [
        {
          key: "md5img",
          hash: "sha256img",
          blobFilename: "b".repeat(64) + ".png",
          contentType: "image/png",
          fileExtension: ".png",
        },
      ],
      metadata: {},
      extra: { expoClient: { name: "FlashFits", slug: "FlashFits" } },
    },
    assetBaseUrl: "https://api.theflashfits.com/api/ota/assets/",
  });

  assert.equal(manifest.id, "11111111-1111-4111-8111-111111111111");
  assert.equal("fileExtension" in manifest.launchAsset, false);
  assert.equal(
    manifest.launchAsset.url,
    `https://api.theflashfits.com/api/ota/assets/${"a".repeat(64)}.hbc`
  );
  assert.equal(manifest.assets[0].fileExtension, ".png");
  assert.equal(manifest.extra.expoClient.name, "FlashFits");

  const { contentType, body } = buildMultipartResponse({
    partName: "manifest",
    payloadObj: manifest,
    extensionsObj: { assetRequestHeaders: {} },
    boundary: "test-boundary",
  });

  assert.equal(contentType, "multipart/mixed; boundary=test-boundary");
  assert.ok(body.includes('--test-boundary\r\nContent-Disposition: form-data; name="manifest"\r\n'));
  assert.ok(body.includes('--test-boundary\r\nContent-Disposition: form-data; name="extensions"\r\n'));
  assert.ok(body.endsWith("--test-boundary--\r\n"));
});

test("blob storage saves, verifies hashes, checks missing blobs, and resolves paths safely", async () => {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "ff-ota-test-"));
  try {
    const buf = Buffer.from("console.log('hello flashfits');");
    const { hex, base64url } = computeSha256(buf);

    await assert.rejects(
      () => saveBlob({ buffer: buf, declaredSha256Hex: "0".repeat(64), ext: ".hbc", storageDir: tempDir }),
      /SHA-256 mismatch/
    );

    const saved = await saveBlob({
      buffer: buf,
      declaredSha256Hex: hex,
      ext: ".hbc",
      storageDir: tempDir,
    });
    assert.equal(saved.hash, base64url);
    assert.equal(saved.blobFilename, `${hex}.hbc`);

    const check = await checkMissingBlobs(
      [
        { sha256Hex: hex, ext: ".hbc" },
        { sha256Hex: "f".repeat(64), ext: ".png" },
      ],
      tempDir
    );
    assert.deepEqual(check.existing, [`${hex}.hbc`]);
    assert.equal(check.missing.length, 1);
    assert.equal(check.missing[0].blobFilename, `${"f".repeat(64)}.png`);

    const resolved = await getBlobFilePath(`${hex}.hbc`, tempDir);
    assert.ok(resolved && resolved.endsWith(`${hex}.hbc`));
    assert.equal(await getBlobFilePath("../secret.txt", tempDir), null);
  } finally {
    await fs.rm(tempDir, { recursive: true, force: true });
  }
});

test("OTA release lifecycle: publish, resolve manifest/noUpdate, rollback, activate, and GC delete", async () => {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "ff-ota-lifecycle-"));
  try {
    const model = createInMemoryOtaModel();

    // 1. No active release -> noUpdateAvailable directive
    const emptyCheck = await resolveClientUpdate({
      appSlug: "customer",
      channel: "production",
      runtimeVersion: "1.1.3",
      platform: "android",
      assetBaseUrl: "https://api.theflashfits.com/api/ota/assets",
      model,
    });
    assert.equal(emptyCheck.partName, "directive");
    assert.deepEqual(emptyCheck.payload, { type: "noUpdateAvailable" });

    // 2. Reject publishing release when blob is missing from disk
    await assert.rejects(
      () =>
        publishRelease({
          appSlug: "customer",
          channel: "production",
          runtimeVersion: "1.1.3",
          platform: "android",
          launchAsset: {
            key: "k1",
            hash: "h1",
            sha256Hex: "a".repeat(64),
            blobFilename: "a".repeat(64) + ".hbc",
          },
          storageDir: tempDir,
          model,
        }),
      /Missing uploaded asset blob/
    );

    // 3. Save shared image + v1 bundle and publish v1
    const sharedImg = await saveBlob({ buffer: Buffer.from("png-bytes"), ext: ".png", storageDir: tempDir });
    const bundleV1 = await saveBlob({ buffer: Buffer.from("bundle-v1"), ext: ".hbc", storageDir: tempDir });

    const rel1 = await publishRelease({
      appSlug: "customer",
      channel: "production",
      runtimeVersion: "1.1.3",
      platform: "android",
      launchAsset: {
        key: "b1",
        hash: bundleV1.hash,
        sha256Hex: bundleV1.sha256Hex,
        blobFilename: bundleV1.blobFilename,
      },
      assets: [
        {
          key: "img1",
          hash: sharedImg.hash,
          sha256Hex: sharedImg.sha256Hex,
          blobFilename: sharedImg.blobFilename,
          fileExtension: ".png",
        },
      ],
      expoClient: { name: "FlashFits", slug: "FlashFits" },
      releaseNotes: "Initial OTA",
      storageDir: tempDir,
      model,
    });
    assert.equal(rel1.isActive, true);

    // 4. Client with no update gets manifest; client already on updateId gets noUpdateAvailable
    const resManifest = await resolveClientUpdate({
      appSlug: "customer",
      channel: "production",
      runtimeVersion: "1.1.3",
      platform: "android",
      assetBaseUrl: "https://api.theflashfits.com/api/ota/assets",
      model,
    });
    assert.equal(resManifest.partName, "manifest");
    assert.equal(resManifest.payload.id, rel1.updateId);

    const resSame = await resolveClientUpdate({
      appSlug: "customer",
      channel: "production",
      runtimeVersion: "1.1.3",
      platform: "android",
      currentUpdateId: rel1.updateId,
      assetBaseUrl: "https://api.theflashfits.com/api/ota/assets",
      model,
    });
    assert.equal(resSame.partName, "directive");
    assert.deepEqual(resSame.payload, { type: "noUpdateAvailable" });

    // 5. Publish v2 sharing the same image -> v1 deactivated, v2 active
    const bundleV2 = await saveBlob({ buffer: Buffer.from("bundle-v2"), ext: ".hbc", storageDir: tempDir });
    const rel2 = await publishRelease({
      appSlug: "customer",
      channel: "production",
      runtimeVersion: "1.1.3",
      platform: "android",
      launchAsset: {
        key: "b2",
        hash: bundleV2.hash,
        sha256Hex: bundleV2.sha256Hex,
        blobFilename: bundleV2.blobFilename,
      },
      assets: [
        {
          key: "img1",
          hash: sharedImg.hash,
          sha256Hex: sharedImg.sha256Hex,
          blobFilename: sharedImg.blobFilename,
          fileExtension: ".png",
        },
      ],
      storageDir: tempDir,
      model,
    });
    assert.equal((await model.findById(rel1._id)).isActive, false);
    assert.equal(rel2.isActive, true);

    // 6. Deleting inactive rel1 deletes bundleV1 from disk but keeps sharedImg (still used by rel2)
    await assert.rejects(() => deleteRelease(rel2._id, { storageDir: tempDir, model }), /Cannot delete an active/);
    const delResult = await deleteRelease(rel1._id, { storageDir: tempDir, model });
    assert.equal(delResult.removedBlobsCount, 1);
    assert.equal(await getBlobFilePath(bundleV1.blobFilename, tempDir), null);
    assert.ok(await getBlobFilePath(sharedImg.blobFilename, tempDir));

    // 7. Rollback to embedded returns rollBackToEmbedded directive, then re-activating rel2 restores it
    await rollbackToEmbedded({
      appSlug: "customer",
      channel: "production",
      runtimeVersion: "1.1.3",
      platform: "android",
      model,
    });
    const rbCheck = await resolveClientUpdate({
      appSlug: "customer",
      channel: "production",
      runtimeVersion: "1.1.3",
      platform: "android",
      currentUpdateId: rel2.updateId,
      embeddedUpdateId: "00000000-0000-4000-8000-000000000000",
      assetBaseUrl: "https://api.theflashfits.com/api/ota/assets",
      model,
    });
    assert.equal(rbCheck.payload.type, "rollBackToEmbedded");
    assert.ok(rbCheck.payload.parameters?.commitTime);

    await activateRelease(rel2._id, { model });
    const restored = await resolveClientUpdate({
      appSlug: "customer",
      channel: "production",
      runtimeVersion: "1.1.3",
      platform: "android",
      assetBaseUrl: "https://api.theflashfits.com/api/ota/assets",
      model,
    });
    assert.equal(restored.partName, "manifest");
    assert.equal(restored.payload.id, rel2.updateId);
  } finally {
    await fs.rm(tempDir, { recursive: true, force: true });
  }
});
