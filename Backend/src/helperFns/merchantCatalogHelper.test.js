import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  filterAndPaginateMerchantCatalog,
  extractAvailableGenders,
  buildGroupedShelves,
} from './merchantCatalogHelper.js';

const makeCard = (overrides = {}) => ({
  _id: 'sg-1',
  name: 'Classic Tee',
  gender: ['MEN'],
  price: 999,
  ratings: 4.5,
  brandId: { _id: 'b1', name: 'Nike', logo: { url: 'https://cdn/nike.png' } },
  categoryId: { _id: 'c1', name: 'Topwear' },
  subCategoryId: { _id: 'sc1', name: 'T-Shirts', logo: { url: 'https://cdn/tees.png' } },
  images: [{ url: 'https://cdn/p1.jpg' }],
  ...overrides,
});

describe('merchantCatalogHelper', () => {
  it('extracts available genders in canonical MEN, WOMEN, KIDS order', () => {
    const cards = [
      makeCard({ _id: '1', gender: ['BOYS'] }),
      makeCard({ _id: '2', gender: ['WOMEN'] }),
      makeCard({ _id: '3', gender: ['MEN'] }),
    ];
    assert.deepEqual(extractAvailableGenders(cards), ['MEN', 'WOMEN', 'KIDS']);
  });

  it('paginates products while returning full-catalog facets and featuredProducts on page 1', () => {
    const cards = Array.from({ length: 25 }, (_, idx) =>
      makeCard({
        _id: `sg-${idx + 1}`,
        name: idx < 15 ? `Tee ${idx + 1}` : `Jeans ${idx + 1}`,
        price: 500 + idx * 100,
        gender: idx % 5 === 0 ? ['WOMEN'] : ['MEN'],
        brandId: idx < 12
          ? { _id: 'b1', name: 'Nike' }
          : { _id: 'b2', name: 'Puma' },
        subCategoryId: idx < 15
          ? { _id: 'sc1', name: 'T-Shirts' }
          : { _id: 'sc2', name: 'Jeans' },
      })
    );

    const page1 = filterAndPaginateMerchantCatalog(cards, {
      gender: 'MEN',
      page: 1,
      limit: 10,
    });

    assert.equal(page1.products.length, 10);
    assert.equal(page1.pagination.totalCount, 20);
    assert.equal(page1.pagination.totalPages, 2);
    assert.equal(page1.pagination.hasMore, true);
    assert.equal(page1.featuredProducts.length, 6);
    assert.deepEqual(page1.facets.availableGenders, ['MEN', 'WOMEN']);
    assert.deepEqual(
      page1.facets.brands.map((b) => b.name),
      ['Nike', 'Puma']
    );
    assert.deepEqual(
      page1.facets.subCategories.map((s) => s.name),
      ['T-Shirts', 'Jeans']
    );

    const page2 = filterAndPaginateMerchantCatalog(cards, {
      gender: 'MEN',
      page: 2,
      limit: 10,
    });
    assert.equal(page2.products.length, 10);
    assert.equal(page2.pagination.hasMore, false);
    assert.equal(page2.featuredProducts, undefined);
  });

  it('filters by brand, category, priceRange, and sorts accurately', () => {
    const cards = [
      makeCard({ _id: '1', name: 'Cheap Nike Tee', price: 799, brandId: { _id: 'b1', name: 'Nike' } }),
      makeCard({ _id: '2', name: 'Mid Nike Tee', price: 1500, brandId: { _id: 'b1', name: 'Nike' } }),
      makeCard({ _id: '3', name: 'Puma Hoodie', price: 1800, brandId: { _id: 'b2', name: 'Puma' }, subCategoryId: { _id: 'sc2', name: 'Hoodies' } }),
    ];

    const res = filterAndPaginateMerchantCatalog(cards, {
      gender: 'MEN',
      brandId: 'b1',
      priceRange: '1000_1999',
      sortBy: 'price_high_low',
      page: 1,
      limit: 20,
    });

    assert.equal(res.products.length, 1);
    assert.equal(res.products[0]._id, '2');
    // Brands facet stays populated for the gender even when one brand is selected
    assert.deepEqual(res.facets.brands.map((b) => b.name), ['Nike', 'Puma']);
    // Subcategories facet reflects the selected brand
    assert.deepEqual(res.facets.subCategories.map((s) => s.name), ['T-Shirts']);
  });

  it('groups shelves for single-brand view and caps each shelf preview', () => {
    const cards = Array.from({ length: 14 }, (_, i) =>
      makeCard({ _id: `tee-${i}`, subCategoryId: { _id: 'sc1', name: 'T-Shirts' } })
    ).concat([
      makeCard({ _id: 'jean-1', subCategoryId: { _id: 'sc2', name: 'Jeans' } }),
    ]);

    const shelves = buildGroupedShelves(cards, { maxPerShelf: 10 });
    assert.equal(shelves.length, 2);
    assert.equal(shelves[0].name, 'T-Shirts');
    assert.equal(shelves[0].totalCount, 14);
    assert.equal(shelves[0].products.length, 10);
    assert.equal(shelves[1].name, 'Jeans');
    assert.equal(shelves[1].totalCount, 1);
  });

  it('falls back to first available gender if requested gender has no items in the store', () => {
    const cards = [
      makeCard({ _id: 'm1', gender: ['MEN'] }),
      makeCard({ _id: 'm2', gender: ['MEN'] }),
    ];

    const res = filterAndPaginateMerchantCatalog(cards, {
      gender: 'WOMEN',
      page: 1,
      limit: 20,
    });

    assert.equal(res.facets.activeGender, 'MEN');
    assert.deepEqual(res.facets.availableGenders, ['MEN']);
    assert.equal(res.products.length, 2);
  });
});
