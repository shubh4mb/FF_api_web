/**
 * Storefront catalog filtering, faceting, shelf grouping, and pagination
 * for `GET /user/products/merchant/:merchantId`.
 *
 * Pure functions only — no DB or network calls — so store pagination and
 * facet metadata stay consistent and easy to unit test.
 */

const GENDER_ORDER = ['MEN', 'WOMEN', 'KIDS'];

function toIdString(val) {
  if (!val) return '';
  if (typeof val === 'object' && val._id) return String(val._id);
  return String(val);
}

function isWarehouseLabel(name) {
  const lower = String(name || '').toLowerCase();
  return lower.includes('warehouse') || lower.includes('kaloor') || lower.includes('hub');
}

export function matchesGenderToken(rawGender, targetGender) {
  if (!targetGender || String(targetGender).toUpperCase() === 'ALL') return true;
  const gList = Array.isArray(rawGender)
    ? rawGender.map((g) => String(g).toUpperCase())
    : [String(rawGender || '').toUpperCase()];

  if (gList.includes('UNISEX') || gList.includes('ALL')) return true;

  const targetUpper = String(targetGender).toUpperCase();
  if (targetUpper === 'KIDS') {
    return gList.some((g) => ['KIDS', 'BOYS', 'GIRLS'].includes(g));
  }
  return gList.includes(targetUpper);
}

export function extractAvailableGenders(cards = []) {
  const present = new Set();
  for (const p of cards) {
    const pGenders = Array.isArray(p?.gender)
      ? p.gender.map((g) => String(g).toUpperCase())
      : [String(p?.gender || '').toUpperCase()];
    for (const g of pGenders) {
      if (g === 'MEN' || g === 'WOMEN') present.add(g);
      if (['KIDS', 'BOYS', 'GIRLS'].includes(g)) present.add('KIDS');
      if (g === 'UNISEX' || g === 'ALL') {
        present.add('MEN');
        present.add('WOMEN');
      }
    }
  }
  return GENDER_ORDER.filter((g) => present.has(g));
}

export function matchesBrandFilter(card, { brandId, brandName, merchantInfoById } = {}) {
  if (!brandId && !brandName) return true;
  const bId = toIdString(card?.brandId);
  const mId = toIdString(card?.merchantId);
  const sId = toIdString(card?.sourceMerchantId);
  const merchantInfo = merchantInfoById?.get?.(mId);

  const bName = String(card?.brandId?.name || card?.brand || card?.brandName || '').trim().toLowerCase();
  const sName = String(
    card?.sourceMerchantId?.shopName ||
    card?.merchantId?.shopName ||
    merchantInfo?.shopName ||
    ''
  ).trim().toLowerCase();

  if (brandId) {
    const targetId = String(brandId);
    if (bId === targetId || mId === targetId || sId === targetId) return true;
  }

  const targetName = String(brandName || '').trim().toLowerCase();
  if (targetName && (bName === targetName || sName === targetName)) {
    return true;
  }

  return false;
}

export function extractBrandFacets(genderCards = [], { whMerchants = [], targetGender = null, merchantInfoById } = {}) {
  const brandsMap = new Map();
  const activeIds = new Set();
  const activeNames = new Set();

  for (const p of genderCards) {
    const bId = toIdString(p?.brandId);
    const mId = toIdString(p?.merchantId);
    const sId = toIdString(p?.sourceMerchantId);
    const merchantInfo = merchantInfoById?.get?.(mId);
    const bName = String(p?.brandId?.name || p?.brand || p?.brandName || '').trim().toLowerCase();
    const sName = String(
      p?.sourceMerchantId?.shopName ||
      p?.merchantId?.shopName ||
      merchantInfo?.shopName ||
      ''
    ).trim().toLowerCase();

    if (bId) activeIds.add(bId);
    if (mId) activeIds.add(mId);
    if (sId) activeIds.add(sId);
    if (bName) activeNames.add(bName);
    if (sName) activeNames.add(sName);
  }

  for (const m of whMerchants) {
    const name = String(m?.shopName || m?.name || '').trim();
    const mId = toIdString(m?._id || m?.id || name);
    if (!name || isWarehouseLabel(name)) continue;

    if (targetGender) {
      const hasGenderCategory = Array.isArray(m?.genderCategory) && m.genderCategory.length > 0;
      if (hasGenderCategory && !matchesGenderToken(m.genderCategory, targetGender)) {
        continue;
      }
      if (genderCards.length > 0) {
        const normName = name.toLowerCase();
        if (!activeIds.has(mId) && !activeNames.has(normName)) {
          continue;
        }
      }
    }

    const normKey = name.toLowerCase();
    if (!brandsMap.has(normKey)) {
      brandsMap.set(normKey, {
        id: mId,
        name,
        logo: m?.logo?.url || undefined,
      });
    }
  }

  for (const p of genderCards) {
    const bId = toIdString(p?.brandId);
    const bName = String(p?.brandId?.name || p?.brand || p?.brandName || '').trim();
    if (bName && !isWarehouseLabel(bName)) {
      const normKey = bName.toLowerCase();
      if (!brandsMap.has(normKey)) {
        brandsMap.set(normKey, {
          id: bId || normKey,
          name: bName,
          logo: p?.brandId?.logo?.url || undefined,
        });
      }
      continue;
    }

    const mId = toIdString(p?.sourceMerchantId || p?.merchantId);
    const merchantInfo = merchantInfoById?.get?.(mId);
    const sName = String(
      p?.sourceMerchantId?.shopName ||
      p?.merchantId?.shopName ||
      merchantInfo?.shopName ||
      ''
    ).trim();

    if (sName && !isWarehouseLabel(sName)) {
      const normKey = sName.toLowerCase();
      if (!brandsMap.has(normKey)) {
        brandsMap.set(normKey, {
          id: mId || normKey,
          name: sName,
          logo: p?.merchantId?.logo?.url || merchantInfo?.logo?.url || undefined,
        });
      }
    }
  }

  return Array.from(brandsMap.values());
}

export function extractSubCategoryFacets(brandCards = [], genderKey = '') {
  const subCatMap = new Map();
  const upperGender = String(genderKey || '').toUpperCase();

  for (const p of brandCards) {
    const subName = String(p?.subCategoryId?.name || p?.subCategory || '').trim();
    if (!subName) continue;

    const normKey = subName.toLowerCase();
    const subId = toIdString(p?.subCategoryId) || normKey;
    const catLogo =
      (upperGender && p?.subCategoryId?.logos?.[upperGender]?.url) ||
      p?.subCategoryId?.logo?.url ||
      p?.subCategoryId?.image?.url ||
      undefined;
    const firstProdImg =
      typeof p?.images?.[0] === 'string' ? p.images[0] : p?.images?.[0]?.url || undefined;

    const existing = subCatMap.get(normKey);
    if (existing) {
      existing.count += 1;
      if (!existing.imageUrl && (catLogo || firstProdImg)) {
        existing.imageUrl = catLogo || firstProdImg;
      }
    } else {
      subCatMap.set(normKey, {
        id: subId,
        name: subName,
        imageUrl: catLogo || firstProdImg,
        count: 1,
      });
    }
  }

  return Array.from(subCatMap.values()).sort((a, b) => {
    if (b.count !== a.count) return b.count - a.count;
    return a.name.localeCompare(b.name);
  });
}

export function extractCategoryTags(brandCards = []) {
  const cats = new Set();
  for (const p of brandCards) {
    const cName = p?.subCategoryId?.name || p?.subCategory || p?.categoryId?.name || p?.category?.name || p?.category;
    if (cName && typeof cName === 'string' && cName.trim()) {
      cats.add(cName.trim());
    }
  }
  return ['All Items', ...Array.from(cats).slice(0, 10)];
}

export function buildGroupedShelves(brandCards = [], { maxPerShelf = 10 } = {}) {
  const rawGroups = {};
  for (const p of brandCards) {
    const subCatId = toIdString(p?.subCategoryId) || 'others';
    const subCatName = p?.subCategoryId?.name || p?.subCategory || 'Others';
    const catId = toIdString(p?.categoryId) || undefined;
    if (!rawGroups[subCatId]) {
      rawGroups[subCatId] = {
        subCatId,
        name: subCatName,
        categoryId: catId,
        totalCount: 0,
        products: [],
      };
    }
    rawGroups[subCatId].totalCount += 1;
    if (rawGroups[subCatId].products.length < maxPerShelf) {
      rawGroups[subCatId].products.push(p);
    }
  }

  return Object.values(rawGroups).sort((a, b) => {
    const countDiff = b.totalCount - a.totalCount;
    if (countDiff !== 0) return countDiff;
    if (a.subCatId === 'others') return 1;
    if (b.subCatId === 'others') return -1;
    return (a.name || '').localeCompare(b.name || '');
  });
}

function getCardPrice(p) {
  if (p?.price !== undefined && p?.price !== null) return Number(p.price);
  if (p?.discountPrice !== undefined && p?.discountPrice !== null) return Number(p.discountPrice);
  if (p?.variants?.[0]?.price !== undefined) return Number(p.variants[0].price);
  if (p?.minPrice !== undefined) return Number(p.minPrice);
  return 0;
}

/**
 * Filter, sort, facet, and paginate a merchant/warehouse product card list.
 */
export function filterAndPaginateMerchantCatalog(allCards = [], options = {}) {
  const {
    gender,
    brandId,
    brandName,
    category,
    priceRange,
    sortBy = 'relevance',
    page: rawPage = 1,
    limit: rawLimit = 20,
    whMerchants = [],
    merchantInfoById,
  } = options;

  const page = Math.max(1, parseInt(rawPage, 10) || 1);
  const limit = Math.min(50, Math.max(1, parseInt(rawLimit, 10) || 20));

  const availableGenders = extractAvailableGenders(allCards);

  const requestedGender =
    gender && String(gender).toUpperCase() !== 'ALL'
      ? String(gender).toUpperCase()
      : null;

  const normalizedGender =
    requestedGender && (availableGenders.length === 0 || availableGenders.includes(requestedGender))
      ? requestedGender
      : (availableGenders[0] || null);

  const genderCards = normalizedGender
    ? allCards.filter((p) => matchesGenderToken(p?.gender, normalizedGender))
    : allCards;

  const featuredProducts = genderCards.slice(0, 6);
  const brands = extractBrandFacets(genderCards, {
    whMerchants,
    targetGender: normalizedGender,
    merchantInfoById,
  });

  const brandCards = (brandId || brandName)
    ? genderCards.filter((p) => matchesBrandFilter(p, { brandId, brandName, merchantInfoById }))
    : genderCards;

  const subCategories = extractSubCategoryFacets(brandCards, normalizedGender || '');
  const categoryTags = extractCategoryTags(brandCards);
  const shelves = buildGroupedShelves(genderCards);

  let filteredCards = [...brandCards];

  if (category && category !== 'All Items') {
    const searchLower = String(category).toLowerCase();
    filteredCards = filteredCards.filter((item) => {
      const title = String(item?.title || item?.name || '').toLowerCase();
      const catName = String(
        typeof item?.category === 'string'
          ? item.category
          : item?.category?.name || item?.categoryId?.name || ''
      ).toLowerCase();
      const subCat = String(
        typeof item?.subCategory === 'string'
          ? item.subCategory
          : item?.subCategoryId?.name || ''
      ).toLowerCase();
      return title.includes(searchLower) || catName.includes(searchLower) || subCat.includes(searchLower);
    });
  }

  if (priceRange) {
    filteredCards = filteredCards.filter((item) => {
      const price = getCardPrice(item);
      if (priceRange === 'under_999') return price < 1000;
      if (priceRange === '1000_1999') return price >= 1000 && price <= 1999;
      if (priceRange === '2000_2999') return price >= 2000 && price <= 2999;
      if (priceRange === 'above_3000') return price >= 3000;
      return true;
    });
  }

  if (sortBy === 'price_low_high') {
    filteredCards.sort((a, b) => getCardPrice(a) - getCardPrice(b));
  } else if (sortBy === 'price_high_low') {
    filteredCards.sort((a, b) => getCardPrice(b) - getCardPrice(a));
  } else if (sortBy === 'rating') {
    filteredCards.sort((a, b) => (Number(b?.ratings || b?.rating) || 0) - (Number(a?.ratings || a?.rating) || 0));
  }

  const totalCount = filteredCards.length;
  const totalPages = Math.max(1, Math.ceil(totalCount / limit));
  const skip = (page - 1) * limit;
  const products = filteredCards.slice(skip, skip + limit);

  return {
    products,
    featuredProducts: page === 1 ? featuredProducts : undefined,
    shelves: page === 1 ? shelves : undefined,
    pagination: {
      page,
      limit,
      totalCount,
      totalPages,
      hasMore: page < totalPages,
    },
    facets: {
      availableGenders,
      activeGender: normalizedGender,
      brands,
      subCategories,
      categoryTags,
    },
  };
}
