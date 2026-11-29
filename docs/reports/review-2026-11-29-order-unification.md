# Review: the order-unification change (`4970460..ae20910`)

**Last Updated:** 2026-11-29
**Author of the change:** shubh4mb · **Reviewed:** 2026-11-29 · **Branch:** `dev2`
**Scope:** 50 non-documentation files, +3,229 / −1,400 — sockets, rider controller, settlement, offer engine, partner
finance ledger, a data migration, admin finance UI.

## Verdict

**A well-structured change with four things to fix before it is deployed.** The design is good: one `Order`
model instead of two, a single access policy, idempotent rider endpoints, a careful migration, and 26 new tests.
The problems are in what the design did *not* reach — the sockets still send what the HTTP layer now withholds,
one ledger change breaks existing data, and the cutover order is written down nowhere.

| # | Severity | Finding | Evidence |
|---|---|---|---|
| R1 | 🔴 | Socket order updates send the **OTP** and **every brand's items** to every room — [security-findings S8](../security-findings.md) | **Reproduced** |
| R2 | 🟠 | Existing partner-expense splits that were fully settled now show as **unpaid** | **Reproduced** |
| R3 | 🟠 | Deploying before running the migration hides warehouse orders and **clears riders' active assignments** | Read |
| R4 | 🟠 | Rider path **caps** the discount at the kept subtotal; it does not **recompute** it | **Executed** |
| R5 | 🟠 | The new per-brand settlement has **no test** and three unfunded-money edge cases | Read — not executed |
| R6 | 🟡 | The developer's offer doc says same-scope offers never stack; **the engine stacks two admin offers and the cart comes out free** | **Reproduced** |
| R7 | 🟡 | Minor: write-on-GET, OTP logging, non-atomic idempotency, uncapped `paidAmount` | Read |

**Evidence levels.** *Reproduced* = I ran the real code and saw the result. *Executed* = I ran the real function
on constructed input. *Read* = traced in the source, not run. Where a finding rests on reading alone it says so.

---

## What the change does well

Worth stating plainly, because most of it is the right direction and should be kept.

- **One access policy, written as a pure function** ([`orderAccessHelper.js`](../../Backend/src/helperFns/orderAccessHelper.js)):
  brand merchants are read-only on warehouse-fulfilled orders, ownership is checked, the OTP is stripped for
  non-operators and multi-brand lists are filtered to the requesting brand. It has role-boundary tests.
- **Rider endpoints are now safe to retry.** Terminal-state guards and idempotent re-entry on `verifyOtp`,
  `handOutProducts`, `endTrialPhase`, `confirmCashCollection` and `verifyMerchantReturnOtp` — which matters on a
  flaky mobile connection, where a double-tap is the normal case, not the edge case.
- **Ownership checks added where there were none.** `verifyOtp`, `handOutProducts` and `endTrialPhase` previously
  authorised on the OTP alone.
- **`sanitizeOrderForRider()`** on rider responses, and the return-photo upload moved out of a 70-line inline route
  into a controller *with* its auth, an ownership check and a terminal-state guard, and with `itemId` and `caption`
  now validated against an allow-list.
- **The migration** ([`scripts/migrate_warehouse_orders.js`](../../Backend/scripts/migrate_warehouse_orders.js)) is
  idempotent, has `--dry-run` and `--verify`, preserves `_id`, **never drops the source collection**, and rewrites
  ledger discriminators with `arrayFilters`. I diffed the deleted model against it: **all 54 fields are carried
  over** (a few, such as `otp` and `packingPhotos`, only for try-and-buy orders, which looks intentional).
- **Per-brand payout buckets** in `settleOrder` — the right model for a multi-brand warehouse order.
- **Tests, on the repo's own runner.** 26 new tests, `node --test`, no new dependency. All 31 in the suite pass.
- **Smaller:** `/download` redirects only to fixed store URLs (not an open redirect); the finance router is behind
  `router.use(verifyAdmin)`; `getActiveOrder` self-heals a stale `currentOrderId`.

---

## R1 🔴 The socket layer contradicts the HTTP policy

Raised in full as **S8–S12** in [security-findings.md](../security-findings.md). In one line: `emitOrderUpdate`
builds one payload and sends it unchanged to ten rooms, so on a two-brand order both brands receive each other's
items and the OTP, and so do the rider and admin rooms. The OTP is one field reused for three codes the rider is
meant to get from someone else (store, customer, merchant). **Reproduced by running the function.**

---

## R2 🟠 Fully settled partner splits now read as unpaid

`FinanceEntry.splits[].paidAmount` was added with `default: 0`. Rows saved before the change have no such field.
`getFinanceOverview` reads with `FinanceEntry.find(...)` — hydrated, not `.lean()` — and Mongoose applies the default
on load, so the controller's fallback

```js
const paid = split.paidAmount !== undefined ? split.paidAmount : (split.isSettled ? split.shareAmount : 0);
```

never runs. **Reproduced with the real model**, one legacy fully settled ₹500 split:

```
raw document in Mongo has paidAmount? false
hydrated  split.paidAmount = 0          -> overview shows {"settled":0,   "pending":500}   ← what the app does
lean      split.paidAmount = undefined  -> overview shows {"settled":500, "pending":0}     ← what the code assumed
```

Every historical settled split flips to pending in the overview, and `FinanceManagement.jsx` repeats the same
`undefined` fallback against API JSON that also contains `0`. There is no backfill.

**Fix (recommended):** a one-off `updateMany` setting `paidAmount = shareAmount` on every split where
`isSettled: true` and `paidAmount` is absent — then the stored data matches the code's assumption and neither the
default nor the fallbacks need to change. Add it to the same runbook as R3.

**Also, same area:** `createFinanceEntry` does not clamp a client-supplied `paidAmount` to `shareAmount`
(`toggleSplitSettlement` and the UI both do), so `paidAmount: 5000` on a ₹100 share is stored and inflates the
"settled" total by ₹4,900. Admin-only input, low severity, one `Math.min`.

---

## R3 🟠 Deploy order: the migration must run first, and nothing says so

The new code reads **only** `Order`. Warehouse orders that exist today live in `warehouseorders`, which nothing
reads any more. If the code ships before `migrate_warehouse_orders.js` has run:

- warehouse orders disappear from merchants, riders, customers and admin;
- a rider with an active warehouse delivery reconnects, `registerRider` calls `Order.findById(keepOrder)`, gets
  `null`, treats that as *"completed or cancelled"*, **clears `assignedOrderId` and `isBusy`, and emits
  `orderCancelled` to the rider.** *(Read, from the diff of `deliveryRider.socket.js`.)*

No document in the repository mentions the script. **Suggested cutover**, for the PR description and a runbook:

1. Back up. Note that `warehouseorders` is never dropped by the script, so it *is* the rollback for the order data.
2. Pause warehouse order creation, or let in-flight orders finish.
3. `node scripts/migrate_warehouse_orders.js --dry-run`, read the counts.
4. Run it for real, then `--verify` and require `clean: true`.
5. Run the R2 backfill.
6. **Then** deploy. Re-run the migration once more after deploy — it is idempotent and picks up anything created
   in the gap.

Not tested by me: the script against real data. Rollback of the **ledger** rewrite is one-way (discriminators
change `WarehouseOrder → Order` in place), though ids are preserved so the data stays resolvable.

---

## R4 🟠 The rider path caps the discount; it does not recompute it

`endTrialPhase` now uses

```js
discountToApply = appliedOffers.length > 0
  ? (hasSelectionMade ? Math.min(appliedOfferDiscount, acceptedSubtotal) : appliedOfferDiscount)
  : finalBilling.discount;
```

This is a real improvement on `finalBilling.discount` (the stale full-cart figure, bug **B1** in
[coupons-and-offers.md](coupons-and-offers.md)): the discount can no longer exceed what the customer kept. But a
cap is not the recomputation the customer-side path performs (`recalculatedDiscount`). **Executed** with the real
`calculateFinalBilling`, customer orders three ₹500 items and keeps one:

| Offer | The cap gives | Customer pays | Should pay |
|---|---|---|---|
| **20% off** (₹300 on ₹1,500) | ₹300 | ₹200 | **₹400** (20% of the ₹500 kept) |
| Flat ₹300, minimum ₹999 | ₹300 | ₹200 | ₹500 *(if the minimum is re-tested — [offer-use-cases.md](offer-use-cases.md) Case 8, awaiting confirmation)* |

The percentage row is unambiguous whatever is decided about minimums. **Fix:** call the same recalculation the
customer path uses, rather than a second approximation of it. This is also the only place left where B1 is live.

---

## R5 🟠 Per-brand settlement: untested, and three ways money goes unfunded

`settleOrder` has no test — none of the five new test files touches it — and it moves money. It cannot easily be
tested on a plain local MongoDB because it opens a transaction (needs a replica set), so I read it rather than ran
it. Three concerns, **none executed**; each should become a test:

1. **The order and the ledger can disagree.** The order-level discount is capped against the *combined* merchant
   payout; each bucket is capped against *its own*. The per-bucket caps sum to less than or equal to the order
   cap, so the ledger credits the merchants **more** than `order.merchantPayout` records.
2. **A merchant offer can be billed to the customer and funded by nobody.** Brand A's offer was earned on A's items.
   If the customer returns all of A's items, A's bucket payout is 0 so A's discount is capped to 0 — but the rider
   path (R4) still subtracts A's `discountApplied` from the bill for B's *kept* items. The difference is neither
   charged to A nor to FlashFits' commission line; it just disappears from the cash. This is the multi-brand form of
   the attribution leak in [coupons-and-offers.md §7.2](coupons-and-offers.md).
3. **An item whose merchant cannot be resolved gets no bucket** (`ensureBucket(null)` returns `null`), so its payout
   is counted in the order total and never written to any ledger.

Settlement itself is idempotent (`settlementStatus === "settled"` returns early) — that part is fine.

---

## R6 🟡 The developer's offer document and the engine disagree

[`COUPON_AND_OFFER_SYSTEM_EXPLAINED.md`](../../COUPON_AND_OFFER_SYSTEM_EXPLAINED.md) §4 step 3 says *"multiple admin
offers do not stack against each other."* **Reproduced with the real `findBestOffers`**, two admin offers and one
merchant offer on a ₹1,000 cart, every flag left at its schema default:

```
[admin   ] ADMIN-A  flat ₹300                   -₹300
[merchant] STORE-C  20% off (merchant)          -₹200
[admin   ] ADMIN-B  flat ₹500 + free delivery   -₹500  + free delivery/return/waiting
admin offers applied together: 2   (doc says: at most 1)
raw sum ₹1000  ->  totalDiscount ₹1000  ->  customer pays ₹0 for goods
```

The cause is the finding called S4 in [coupons-and-offers.md §9.5](coupons-and-offers.md): any offer carrying
`freeDelivery` is routed to the delivery pool and stacked *on top of* the discount contest, so ADMIN-B competes with
nothing. The rest of the document is an accurate description of the engine as it is. The engine's selection logic
was **not** changed by this commit (only eligibility and `recordOfferUsage`), so S1–S5 in that report still stand.

---

## R7 🟡 Smaller items

- **Write on GET.** `getActiveOrder` now sets `isAvailable: true` on the rider when it cleans up a stale
  `currentOrderId`. A rider who went offline and whose last order left a stale id is made available by opening the app.
- **OTP logged.** `verifyOtp` logs `orderId, otp` and then the entire order document. The diff removed two of the
  four such `console.log`s; two remain. Same family as S7.
- **Bundling hard-wired in a third place.** `endTrialPhase` now treats any applied offer with `freeDelivery` as
  `freeWaiting`. See [offer-use-cases.md](offer-use-cases.md) Case 16.1 — if admins are to grant the three
  benefits separately, this line must change as well as the two in `offerEngine.js`.
- **`recordOfferUsage` idempotency is check-then-write** (`findOne`, then `create`) with no unique index on
  `(userId, offerId, orderId)`, so two concurrent calls still double-count. It fixes the sequential retry (B6), not
  the race (B4/B5). Principle 7.
- **`deletePartner`** with a malformed id returns 500, not 400 (CastError). It correctly refuses to delete a partner
  that appears in any entry or split.
- **`seedFree100Offer.js`** — see S6.

---

## What I did not review

Said plainly, because *"reviewed"* should not be read as *"all of it"*:

- `merchantController/order.controllers.js`, `adminControllers/order.controllers.js`,
  `adminControllers/warehouseOrder.controllers.js`, `userControllers/order.controllers.js` and
  `userControllers/warehouseOrder.controllers.js` — roughly 1,800 changed lines. I scanned all added lines in the
  whole diff for identity-from-request-input, secret logging, injection operators and `innerHTML`: **nothing found**
  apart from the map CORS header. That is a pattern scan, not a read.
- `LiveOrders.jsx` and `WarehouseOrders.jsx` (67 changed lines).
- The migration against real data; `settleOrder` under a transaction.

## Suggested order

| # | Do | Why |
|---|---|---|
| 1 | R1 / S8: remove `otp` from the shared socket payload, filter `items` per brand | small, and stops the OTP handshakes being bypassable |
| 2 | R3: write the cutover runbook **before** anyone deploys | the one failure here that is hard to undo |
| 3 | R2: backfill `paidAmount` | one `updateMany`, and it is wrong for every existing split today |
| 4 | R4: reuse the customer-side recalculation | closes B1 for real |
| 5 | R5: three settlement tests | it moves money and nothing covers it |
| 6 | R6: correct the document, or fix S4 | partners are deciding stacking rules from it |
