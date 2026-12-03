import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { sanitizeImagesArray, resolveVariantImages } from './productImageHelper.js';

describe('sanitizeImagesArray', () => {
  it('preserves reordered sequence and normalizes entries', () => {
    const id1 = new mongoose.Types.ObjectId().toString();
    const id2 = new mongoose.Types.ObjectId().toString();

    const result = sanitizeImagesArray([
      { url: 'https://cdn.example.com/2.jpg', public_id: 'p2', _id: id2 },
      'https://cdn.example.com/3.jpg',
      { url: 'https://cdn.example.com/1.jpg', public_id: 'p1', _id: id1 },
      { url: '', public_id: 'bad' },
      null,
    ]);

    assert.equal(result.length, 3);
    assert.equal(result[0].url, 'https://cdn.example.com/2.jpg');
    assert.equal(result[0]._id.toString(), id2);
    assert.deepEqual(result[1], { url: 'https://cdn.example.com/3.jpg', public_id: '' });
    assert.equal(result[2].url, 'https://cdn.example.com/1.jpg');
    assert.equal(result[2]._id.toString(), id1);
  });
});

describe('resolveVariantImages', () => {
  it('honors interleaved orderedImages sequence of new files and existing URLs', async () => {
    const uploadFn = async (file, folder) => ({
      url: `https://cdn.example.com/${folder}/${file.originalname}`,
      public_id: `pub_${file.originalname}`,
    });

    const variant = {
      existingImages: [
        { url: 'https://cdn.example.com/existing-1.jpg', public_id: 'ex1' },
        { url: 'https://cdn.example.com/existing-2.jpg', public_id: 'ex2' },
      ],
      imageFields: ['var_0_img_0', 'var_0_img_2'],
      orderedImages: [
        { type: 'file', fieldname: 'var_0_img_0' },
        { type: 'existing', url: 'https://cdn.example.com/existing-2.jpg', public_id: 'ex2' },
        { type: 'file', fieldname: 'var_0_img_2' },
        { type: 'existing', url: 'https://cdn.example.com/existing-1.jpg', public_id: 'ex1' },
      ],
    };

    const files = [
      { fieldname: 'var_0_img_0', originalname: 'new-cover.jpg' },
      { fieldname: 'var_0_img_2', originalname: 'new-back.jpg' },
    ];

    const result = await resolveVariantImages({
      variant,
      files,
      storageFolder: 'products',
      uploadFn,
    });

    assert.deepEqual(result, [
      { url: 'https://cdn.example.com/products/new-cover.jpg', public_id: 'pub_new-cover.jpg' },
      { url: 'https://cdn.example.com/existing-2.jpg', public_id: 'ex2' },
      { url: 'https://cdn.example.com/products/new-back.jpg', public_id: 'pub_new-back.jpg' },
      { url: 'https://cdn.example.com/existing-1.jpg', public_id: 'ex1' },
    ]);
  });

  it('falls back to existingImages then imageFields when orderedImages is absent', async () => {
    const uploadFn = async (file, folder) => ({
      url: `https://cdn.example.com/${folder}/${file.originalname}`,
      public_id: `pub_${file.originalname}`,
    });

    const variant = {
      existingImages: [{ url: 'https://cdn.example.com/existing.jpg', public_id: 'ex' }],
      imageFields: ['var_0_img_1'],
    };

    const files = [{ fieldname: 'var_0_img_1', originalname: 'uploaded.jpg' }];

    const result = await resolveVariantImages({
      variant,
      files,
      storageFolder: 'warehouse-products',
      uploadFn,
    });

    assert.deepEqual(result, [
      { url: 'https://cdn.example.com/existing.jpg', public_id: 'ex' },
      { url: 'https://cdn.example.com/warehouse-products/uploaded.jpg', public_id: 'pub_uploaded.jpg' },
    ]);
  });
});
