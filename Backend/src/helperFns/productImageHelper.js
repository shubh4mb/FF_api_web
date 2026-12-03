import mongoose from 'mongoose';

/**
 * Normalize and sanitize an array of product image entries for storage in ProductFlat.
 * Preserves array order and valid ObjectId _id values.
 */
export function sanitizeImagesArray(images) {
  if (!Array.isArray(images)) return [];
  return images
    .filter((img) => img && (img.url || typeof img === 'string'))
    .map((img) => {
      if (typeof img === 'string') {
        return { url: img, public_id: '' };
      }
      return {
        url: img.url,
        public_id: img.public_id || '',
        ...(img._id && mongoose.Types.ObjectId.isValid(String(img._id))
          ? { _id: new mongoose.Types.ObjectId(String(img._id)) }
          : {}),
      };
    });
}

/**
 * Resolve final ordered images for a product variant during creation.
 * Honors `variant.orderedImages` (interleaved existing URLs and uploaded file fieldnames)
 * when provided, and falls back to `existingImages`/`images` followed by `imageFields`.
 */
export async function resolveVariantImages({ variant, files = [], storageFolder = 'products', uploadFn }) {
  const finalImages = [];
  const usedUrls = new Set();
  const usedFieldnames = new Set();

  const pushNormalizedImage = (img) => {
    if (!img) return;
    const url = typeof img === 'string' ? img : img.url;
    if (!url) return;
    const public_id = typeof img === 'string' ? '' : (img.public_id || '');
    finalImages.push({ url, public_id });
    usedUrls.add(url);
  };

  if (Array.isArray(variant?.orderedImages) && variant.orderedImages.length > 0) {
    for (const item of variant.orderedImages) {
      if (!item) continue;
      if (item.type === 'file' && item.fieldname) {
        usedFieldnames.add(item.fieldname);
        const file = Array.isArray(files) ? files.find((f) => f.fieldname === item.fieldname) : null;
        if (file) {
          const uploadRes = await uploadFn(file, storageFolder);
          if (uploadRes) finalImages.push(uploadRes);
        }
      } else {
        pushNormalizedImage(item);
      }
    }
  }

  // Append any existing images not already placed via orderedImages
  const remainingExisting = Array.isArray(variant?.existingImages)
    ? variant.existingImages
    : (Array.isArray(variant?.images) ? variant.images : []);
  for (const img of remainingExisting) {
    const url = typeof img === 'string' ? img : img?.url;
    if (url && !usedUrls.has(url)) {
      pushNormalizedImage(img);
    }
  }

  // Append any uploaded imageFields not already placed via orderedImages
  if (Array.isArray(variant?.imageFields) && Array.isArray(files)) {
    for (const field of variant.imageFields) {
      if (usedFieldnames.has(field)) continue;
      usedFieldnames.add(field);
      const file = files.find((f) => f.fieldname === field);
      if (file) {
        const uploadRes = await uploadFn(file, storageFolder);
        if (uploadRes) finalImages.push(uploadRes);
      }
    }
  }

  return finalImages;
}
