import multer from "multer";
import path from "path";

const ALLOWED_OTA_EXTENSIONS = new Set([
  ".js",
  ".bundle",
  ".hbc",
  ".json",
  ".png",
  ".jpg",
  ".jpeg",
  ".gif",
  ".webp",
  ".svg",
  ".ttf",
  ".otf",
  ".woff",
  ".woff2",
  ".mp3",
  ".wav",
  ".mp4",
  ".bin",
]);

const otaFileFilter = (req, file, cb) => {
  const ext = path.extname(file.originalname || "").toLowerCase();
  if (!ext || ALLOWED_OTA_EXTENSIONS.has(ext)) {
    cb(null, true);
  } else {
    cb(new Error(`Unsupported OTA asset extension: ${ext}`), false);
  }
};

const otaUpload = multer({
  storage: multer.memoryStorage(),
  fileFilter: otaFileFilter,
  limits: {
    fileSize: 25 * 1024 * 1024, // 25 MB per single asset file
    files: 100, // Batch limit per request
  },
});

export const handleOtaUploadError = (err, req, res, next) => {
  if (err instanceof multer.MulterError) {
    return res.status(400).json({
      success: false,
      message: `OTA upload error: ${err.message}`,
    });
  }
  if (err) {
    return res.status(400).json({
      success: false,
      message: err.message || "Invalid OTA upload",
    });
  }
  next();
};

export default otaUpload;
