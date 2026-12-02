import mongoose from "mongoose";

export const OTA_SUPPORTED_APPS = ["customer", "delivery", "merchant"];
export const OTA_SUPPORTED_PLATFORMS = ["ios", "android"];
export const OTA_DIRECTIVE_TYPES = ["manifest", "rollBackToEmbedded"];

const otaAssetSchema = new mongoose.Schema(
  {
    key: { type: String, required: true },
    hash: { type: String, required: true }, // Base64URL-encoded SHA-256 (RFC 4648 §5, no padding)
    sha256Hex: { type: String, required: true },
    blobFilename: { type: String, required: true },
    contentType: { type: String, required: true },
    fileExtension: { type: String, default: undefined }, // Leading dot (e.g. ".png"); omitted for launchAsset
    sizeBytes: { type: Number, default: 0 },
  },
  { _id: false }
);

const otaReleaseSchema = new mongoose.Schema(
  {
    appSlug: {
      type: String,
      enum: OTA_SUPPORTED_APPS,
      required: true,
      index: true,
    },
    channel: {
      type: String,
      required: true,
      default: "production",
      trim: true,
      lowercase: true,
    },
    runtimeVersion: {
      type: String,
      required: true,
      trim: true,
    },
    platform: {
      type: String,
      enum: OTA_SUPPORTED_PLATFORMS,
      required: true,
    },
    updateId: {
      type: String,
      required: true,
      unique: true,
      trim: true,
    },
    directiveType: {
      type: String,
      enum: OTA_DIRECTIVE_TYPES,
      default: "manifest",
    },
    commitTime: {
      type: Date,
      default: Date.now,
    },
    isActive: {
      type: Boolean,
      default: false,
      index: true,
    },
    launchAsset: {
      type: otaAssetSchema,
      required: function () {
        return this.directiveType === "manifest";
      },
    },
    assets: {
      type: [otaAssetSchema],
      default: [],
    },
    extra: {
      type: mongoose.Schema.Types.Mixed,
      default: {},
    },
    metadata: {
      type: mongoose.Schema.Types.Mixed,
      default: {},
    },
    releaseNotes: {
      type: String,
      default: "",
      trim: true,
      maxlength: 2000,
    },
    gitCommit: {
      type: String,
      default: "",
      trim: true,
      maxlength: 64,
    },
    publishedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Admin",
      default: null,
    },
    publishedAt: {
      type: Date,
      default: Date.now,
    },
  },
  { timestamps: true }
);

otaReleaseSchema.index({
  appSlug: 1,
  channel: 1,
  runtimeVersion: 1,
  platform: 1,
  isActive: 1,
});

otaReleaseSchema.index({
  appSlug: 1,
  channel: 1,
  runtimeVersion: 1,
  platform: 1,
  publishedAt: -1,
});

const OtaRelease = mongoose.model("OtaRelease", otaReleaseSchema);

export default OtaRelease;
