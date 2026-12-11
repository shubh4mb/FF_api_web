# Backend Test & Dev Seeds

Consolidated seed utilities for spinning up a fresh dev/test `MONGODB_URI` (without touching production).

## Fresh Dev Database Quickstart

Run from `Backend/` (reads `MONGODB_URI` from `Backend/.env`):

```bash
# 1. Seed categories & subcategories
node seed_categories.js

# 2. Seed minimal Kochi test zone, online merchant (T&B + Courier),
#    valid ObjectId ProductFlat items, AppConfig, and active DeliveryRider
node seeds/seed_dev_test.js

# 3. (Optional) Skip merchant/rider OTP steps on the latest placed T&B order
#    and jump straight to Trial Verified -> Final Payment in order-tracking
node seeds/advance_tb_order.js [orderId]
```

## Optional Offer & Earnings Seeds (at `Backend/` root)

Kept at root for backwards compatibility with existing docs and runbooks:

| Script | Purpose | Caution |
|---|---|---|
| `../seed_categories.js` | Parent + child clothing/footwear categories | Deletes existing `categories` first |
| `../seedOffer.js` | First-time-user free delivery offer | — |
| `../seedFreeDeliveryOffer.js` | Auto-applied `FREEDELIVERY` offer (`minCartValue: 0`) | Makes T&B upfront ₹0 (`isFreeOrder`), which skips Razorpay unless tipped or disabled |
| `../seedFree100Offer.js` | Public `FREE100` ₹100-off coupon (10-year validity) | **Dev only** — never run against prod (`security-findings.md` S6) |
| `../seedRiderEarnings.js` | Sample rider earnings data | Dev only |

## Notes

* `ProductFlat.styleGroupId` **must** be a valid 24-character hex ObjectId string because `Cart` and `CourierCart` store `productId` as `Schema.Types.ObjectId`.
* To copy real catalog data from prod into a dev cluster via MongoDB Compass, export collections as **Extended JSON (EJSON)** (not plain JSON) for non-PII collections (`zones`, `categories`, `brands`, `warehouses`, `merchants`, `productflats`, `offers`, `collections`, `banners`).
