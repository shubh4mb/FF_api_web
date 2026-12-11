# Plan: move courier checkout and final payment onto the native Razorpay SDK + shared finalizer

Written 2026-12-09, to be implemented 2026-12-10. Read `../reports/razorpay-upi-checkout.md` §6 first: it says what is already built.

> **Status (2026-12-11):** Backend (`finalizeCourierPayment`, `finalizeFinalPayment`, thin verifies, warehouse courier branch, webhook & status endpoints, unit + local `mongod` E2E checks) and `FlashFitsv2` JS wiring (`payCourier`, `payFinal`, `checkout.tsx`, `order-tracking.tsx`) are **implemented** (uncommitted). Device testing is in progress; see `../reports/razorpay-upi-checkout.md` §7 for the 3-flow test guide.

## State at the end of 2026-12-09
- Upfront Try & Buy payment is fully on the native SDK and the backend finalizer (`Backend/src/helperFns/paymentFinalizer.js`). Committed locally in FF_api_web (dev2) and FlashFitsv2 (production). **Not tested on a device. Nothing pushed except MerchantModule.**
- Courier checkout and final payment already *open* the native SDK (they import `openRazorpayCheckout` from `utils/razorpayCheckout.ts`) but still depend on the client calling verify, plus partial webhook branches. That is the gap this plan closes.
- `components/common/RazorpayWebView.tsx` is unused. **Delete it only after the native flow is tested on a device** (`react-native-webview` stays: `select-location.tsx` uses it).

## What is wrong today (verified by reading the code)

| Flow | Client verify | Webhook branch | Gap |
|---|---|---|---|
| **Courier checkout** (`courierOrder.controllers.js` `verifyCourierOrderPayment`, ~732) | Sets `paid`/`confirmed`, **deducts stock**, clears the cart, notifies, inside a Mongo transaction | `order.controllers.js` webhook: sets `paid`, `razorpayPaymentId`, `confirmed`, sends WhatsApp, audit | Webhook does **not** deduct stock, clear the cart or notify. App killed after paying a UPI app = paid order, no stock deduction, stale cart. Courier carts can hold several orders under one `razorpayOrderId`. |
| **Final payment** (`order.controllers.js` `verifyFinalPayment`, ~1487) | Verifies, updates order, deducts stock (`$inc stock/reservedStock`), records offer usage, runs settlement | Webhook final branch: sets `paid`/`selection_made`/`completed` and fires `settleOrder` | Webhook does **not** deduct stock or record offer usage. It also infers "final" from `finalBilling.totalPayable > 0` and the idempotency check has a precedence bug: `a || b && !c`. |

Both client verifies are also not idempotent under a race (the transaction helps, but a webhook can still land between them).

## Backend work (do this first, it is testable without a device)
1. **`finalizeCourierPayment({ razorpayOrderId, paymentId, userId?, source })`** in `helperFns/paymentFinalizer.js` (or a sibling file, same pattern):
   - Atomic claim per CourierOrder: `findOneAndUpdate({ _id, paymentStatus: { $in: ['pending','failed'] } }, { paymentStatus:'paid', orderStatus:'confirmed', razorpayPaymentId })`. Loop over all orders sharing the `razorpayOrderId`.
   - Only for orders it actually claimed: deduct stock (move the logic from `verifyCourierOrderPayment` steps 3, including the `generateColorVariantId` variant match), clear those merchants' cart items (`merchantIdsToClear` in the current code), notify, WhatsApp, offer usage if the current code records it, audit.
   - Reuse `reconcileWithRazorpay`'s idea: `razorpay.orders.fetchPayments`.
2. **`finalizeFinalPayment({ orderId, paymentId, source })`**: same claim pattern on `paymentStatus` (`delivery_fee_paid` → `paid`) with stock deduction, `recordOfferUsage`, `settleOrder`. Extract from `verifyFinalPayment`; do not copy a third time (the kept-items offer logic is already duplicated 3× — `docs/reports/coupons-and-offers.md` B1/C4, `review-2026-11-29-order-unification.md` R4; **do not make it worse, extract and call**).
3. Make `verifyCourierOrderPayment` and `verifyFinalPayment` thin: verify signature → call the finalizer → respond.
4. Webhook: courier branch → `finalizeCourierPayment`; final branch (order has `finalBilling.totalPayable > 0` and `paymentStatus === 'delivery_fee_paid'`) → `finalizeFinalPayment`. Fix the `||`/`&&` precedence. Keep merchant-registration branch as is.
5. **`payment.failed`**: extend the existing handler to also look up `CourierOrder` by `razorpayOrderId` (and store `paymentFailure` on that model; add the same field to `courierOrder.model.js`).
6. **Status endpoints**: `GET /user/order/:orderId/payment-status` currently handles upfront only (`pending` order). Generalise: add `kind` (`upfront|final|courier`) or a courier twin `GET /courier/orders/:orderId/payment-status`; `state` must be `paid` for the right status per kind. Reuse `reconcileWithRazorpay`.
7. **Sweep**: `orderPendingSweep.js` only handles `Order`. Check whether courier orders also need an abandoned-checkout sweep (does one exist? grep `CourierOrder` in `cron/`); if not, note it, don't invent it.
8. **Tests** (`node --test`, add to `Backend/src/helperFns/`): pure parts only unless a test DB is introduced (see `ecosystem/TESTING.md`). Re-run the webhook end-to-end script pattern from `reports/razorpay-upi-checkout.md` §6 against a local mongod for: courier happy path, duplicate delivery, final payment, stock deducted exactly once.

## App work (FlashFitsv2)
1. `utils/upfrontPayment.ts` already has the pattern. Add `payCourier(options, { orderId?, razorpayOrderId })` and `payFinal(options, orderId)` (or generalise `payUpfront` with a `kind`). Same rules: on SDK cancel, check the server once; on a lost verify call, `waitForPayment` against the right status endpoint.
2. `app/(app)/checkout.tsx` (~366-398, courier branch) → use `payCourier`. Keep `verifyCourierOrderPayment` for the signature round trip.
3. `app/(app)/order-tracking.tsx` (~1650-1700, `submitSelection`) → use `payFinal`; it currently catches `PAYMENT_CANCELLED` silently and shows `paymentErr?.description` otherwise: keep that behaviour.
4. `api/orders.ts`: add the status function(s). `finalPaymentVerify` / `finalpaymentInitiate` stay.
5. `tsc --noEmit` and `npx eslint` on the touched files.

## Release and test order (nothing here is OTA-able; the SDK is native)
1. Backend first (it also improves the 1.1.x WebView builds already in users' hands).
2. EAS **development** build (Android first; iOS needs EAS/macOS and has never been compiled): `eas build --profile development --platform android`.
3. Test matrix on real devices: PhonePe, GPay, Paytm; no UPI app installed (card/netbanking path); cancel in checkout; cancel in the UPI app; kill the app while in the UPI app then return; airplane mode right after paying; duplicate tap on pay; Razorpay **test mode** keys first (`rzp_test_`), then one real ₹1 payment on live.
4. Verify in the Razorpay dashboard that **UPI Intent** is enabled for the account and which apps show.
5. Only then: delete `components/common/RazorpayWebView.tsx`, bump to 1.2.0, store build. Raise Android `versionCode` (currently 6, remote versioning in `eas.json`).
6. iOS: `LSApplicationQueriesSchemes` is already in `app.json` (Razorpay's list). Confirm the Podfile builds with the New Architecture on EAS; this has never been compiled.

## Risks to keep in front of you
- Courier orders share one `razorpayOrderId` across merchants: the finalizer must claim **each** order, not `findOne`.
- Never deduct stock outside the atomic claim (that is how the webhook and verify would double-deduct).
- `verifyFinalPaymentCod` and COD paths are untouched; do not route them through the Razorpay finalizer.
- Warehouse orders: upfront already uses the finalizer; `verifyWarehousePayment` still has its own courier branch, which should move onto `finalizeCourierPayment` in the same change.

## Not part of this plan
SSE (decided against: `reports/razorpay-upi-checkout.md` §6), Turbo UPI, refund-driven order status changes.
