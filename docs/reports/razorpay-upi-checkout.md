# Razorpay in the customer app: why UPI is hard, and how to make it Zomato-smooth

Written 2026-12-09 as analysis; **updated the same day with the decisions and what was built** (section 6). Not committed, not released. Repo: `FlashFitsv2`. Sources are Razorpay's own docs (listed at the end).

## 1. What the app does today

You were right: it is **web Razorpay inside a WebView**.

- `FlashFitsv2/components/common/RazorpayWebView.tsx` loads `checkout.js` from an inline HTML page in a `react-native-webview`. Success comes back by `postMessage({type:'SUCCESS'})` from `options.handler`; close by `modal.ondismiss`; failure by `payment.failed`.
- Used by `app/(app)/cart.tsx`, `checkout.tsx` and `order-tracking.tsx` (final payment). Dismiss rejects with `PAYMENT_CANCELLED` ("Payment cancelled.").
- UPI handling is a patch: `handleShouldStartLoadWithRequest` catches `upi://`, `phonepe://`, `tez://`, `paytmmp://`, `bhim://`, `credpay://` and calls `Linking.openURL`. If that fails, the toast says "No application found to handle this payment method."
- Backend: `verifyPayment` (HMAC check, Mongo transaction, clears cart) is the only reliable finaliser. `razorpayWebhook` handles `payment.captured` only. It neither clears the cart nor handles `payment.failed`, `order.paid` or refunds.

**Why the user is asked for a UPI ID.** Checkout inside a WebView cannot see which UPI apps are installed and cannot launch an Android intent chooser. Razorpay documents this: the WebView route is *not recommended*, and Android intent flows in a WebView need native code. So Checkout falls back to "enter a VPA / scan QR", which is the collect flow. That is the pain you describe, and it is a limit of the integration, not a setting we missed.

Second problem: after the user pays in a UPI app, nothing reliably brings them back and tells the app. Today success depends on the WebView still being alive when the handler fires. If the OS kills the app while the user is in PhonePe, the payment can succeed and the order stay unpaid until the webhook (which does not finalise) catches up.

## 2. Options

| | What | UPI app picker | Return to app | Release cost | Verdict |
|---|---|---|---|---|---|
| **A. Native SDK** `react-native-razorpay` v3.0.0 | Razorpay's native Checkout (Android/iOS), not a WebView | **Yes**: shows installed UPI apps (UPI Intent) | SDK returns success/error to JS | **New store build** (native module; Expo needs a dev build / prebuild; no config plugin, so a small custom one) | **Recommended** |
| B. Keep WebView, add `callback_url` + `redirect:true`, deep link back | Razorpay hosted page opens UPI apps via intents it controls | Partial; behaviour differs by device and browser | Via our deep link; fragile | OTA-able (JS only) | Stopgap only |
| C. Open Checkout in the system browser / Custom Tab | Hosted checkout outside the WebView | Better than WebView, still not an in-app picker | Deep link back | OTA-able | Acceptable fallback if A slips |
| D. Turbo UPI (in-app UPI) | Razorpay-handled UPI inside our UI, no redirect to a UPI app | Native; closest to Zomato's one-tap | In-app | Needs onboarding with Razorpay (Axis partner), contract and approval | Later, if volume justifies |

### Why A

- It is what Razorpay supports for React Native. UPI Intent in the native SDK is what gives the "pick your installed app, jump to it, come back" behaviour.
- It keeps card, netbanking and wallets in the same flow. We keep the Orders API and signature check we already have.
- Cost: `expo-updates` OTA cannot ship it. Version 1.1.4 is on the Play Store, so this needs a **new native build** (1.2.0) through EAS and store review, and a dev client for testing (Expo Go will not run it). `react-native-razorpay` 3.0.0 targets the New Architecture, and the app is on SDK 54, so confirm it builds before committing to dates.
- Platform setup the SDK needs:
  - iOS: `LSApplicationQueriesSchemes` for the UPI app schemes (`phonepe`, `tez`, `paytmmp`, `bhim`, `credpay`, ...) so the picker can show installed apps.
  - Android: package-visibility `<queries>` for UPI intents; Razorpay's own docs list the entries.

## 3. Whatever we choose: the backend must be the source of truth

This is the real fix for "after success it should redirect back and we verify through a webhook". The app must not be the only thing that can complete an order.

1. **Create the Razorpay order on the server** and store `razorpayOrderId` against our pending order *before* opening any UI.
2. **Webhook is authoritative.** Verify `X-Razorpay-Signature` over the **raw body** (`req.rawBody` is already stored in `app.js`). Handle `payment.captured`, `order.paid`, `payment.failed`. Make finalisation **idempotent** (same function whether called from `verifyPayment` or the webhook; unique key on payment id) and dedupe on `x-razorpay-event-id`. Razorpay retries for 24h, delivers at-least-once and can deliver out of order.
3. **Move cart clearing and order confirmation into that one finaliser**, so principle 1 ("one way in") holds: `verifyPayment` and the webhook both call it.
4. **App returns → poll.** After the SDK returns (success, cancel, or the app is foregrounded again), call `GET /orders/:id/payment-status`. The server answers from its own state, and if still `pending` after a few seconds it reconciles by asking Razorpay (`GET /orders/:razorpayOrderId/payments`). The user sees "Confirming payment..." instead of a false "cancelled".
5. **Cancel is not failure.** The user backing out of the UPI app must leave the order recoverable (retry payment), not dead.
6. **Reconciliation job** for pending orders older than N minutes, same Razorpay call as above.
7. Do not trust the client's `payment_id` alone; only the signature or Razorpay's API response.

## 4. Suggested sequence

1. Backend hardening (section 3). Ships to the API without an app release, and improves the current WebView flow too. **Do first.**
2. Native SDK integration behind a feature flag, in a dev build; test on real devices with PhonePe, GPay, Paytm and no-UPI-app cases, plus the "app killed while in the UPI app" case.
3. App 1.2.0 store release. Keep the WebView path as the fallback for one release.
4. Only then evaluate Turbo UPI, which needs a Razorpay commercial and onboarding conversation.

## 5. Open questions for you

- Is a new store build acceptable for this? It is the only route to a true app picker (A or D).
- Do we need the same flow in the Delivery app (COD / final payment)? `order-tracking.tsx` has the final-payment path.
- Razorpay account: is UPI Intent enabled, and is the account eligible for Turbo UPI?

## Sources (Razorpay docs, fetched 2026-12-09)

Standard Checkout in WebView (not recommended); `callback_url` and redirect; UPI Intent on Android and iOS; React Native SDK (Android and iOS setup); Webhooks (retries, signature validation, event ids); Orders and Payments APIs; Turbo UPI. Local copies in the session scratchpad only.

## 6. Decisions and what was built (2026-12-09)

**Decision:** use the native SDK (option A), then publish a new store build. The WebView stays removed from the three payment screens.

### Does `react-native-razorpay` 3.0.0 work with Expo SDK 54? Yes, no SDK upgrade needed
- Peer range is `react >=16.8`, `react-native >=0.66`; it ships a New Architecture (TurboModule) path and the app has `newArchEnabled: true`.
- **Verified by building it:** an Expo prebuild of the app (RN 0.81.5, SDK 54) and a Gradle compile of the native module succeeded (`BUILD SUCCESSFUL`; only a harmless warning that its manifest still has a `package=` attribute).
- **Not verified:** iOS (needs macOS/EAS), and a real payment on a device. Do both on the first EAS dev build before release.
- No config plugin exists, so nothing is auto-wired. Android autolinks. iOS needs `LSApplicationQueriesSchemes`; the full list from Razorpay's docs is now in `FlashFitsv2/app.json`.
- It adds a native module, so it ships only in a new store build (1.2.0). OTA cannot carry it. `runtimeVersion` is `appVersion`, so 1.1.x users keep getting 1.1.x OTA updates and are not broken by it.

### App changes (FlashFitsv2)
- `utils/razorpayCheckout.ts` (native open + error normalisation, still throws `{code:'PAYMENT_CANCELLED'}` so the screens' existing handling works), `utils/upfrontPayment.ts` (`payUpfront`), `getPaymentStatus` / `waitForPayment` in `api/orders.ts`.
- `cart.tsx`, `checkout.tsx`, `order-tracking.tsx` no longer hold WebView state. `components/common/RazorpayWebView.tsx` is now unused; delete it once the native flow is verified on a device (`react-native-webview` is still used by `select-location.tsx`).
- After the payment screen closes, the app asks the server before declaring failure: a "cancelled" from a UPI app is checked against the server, and a verify call lost to the network is retried against the payment-status endpoint for up to 20 s.
- **Not yet moved to the shared finalizer:** courier checkout (`verifyCourierOrderPayment`) and the final payment (`verifyFinalPayment`). They open the native SDK now but still rely on the client verify call plus the existing webhook branches.

### Backend changes (FF_api_web), already running the same code path for every trigger
- New `helperFns/paymentFinalizer.js`: one atomic claim (`findOneAndUpdate` on `paymentStatus`), then cart clear, merchant/warehouse socket notify, customer "order placed", WhatsApp, ledger and audit. Called by `verifyPayment`, the webhook, the status endpoint and the sweep, so the first to arrive wins and the rest are no-ops.
- `razorpayWebhook`: now handles `payment.captured` **and** `order.paid` (upfront orders go through the finalizer), `payment.failed` (stores `paymentFailure` on the order, audit entry, order stays payable because Razorpay lets the customer retry), `refund.processed` / `refund.failed` (audit only for now). Any exception returns 500 so Razorpay retries (before, it was swallowed).
- `GET /user/order/:orderId/payment-status`: answers from our state; if still unpaid it asks Razorpay (`fetchPayments`, throttled to once per 3 s per order) and finalizes if captured. Returns `state: paid | pending | failed | cancelled` and the failure reason.
- Abandoned-order sweep now asks Razorpay before cancelling a 30-minute-old unpaid order, so a paid order is never cancelled; if Razorpay cannot be reached it skips that order until the next run.
- A payment that lands **after** the sweep cancelled the order revives it (and re-reserves stock). A payment on an order cancelled for any other reason is not revived: it writes a `PAYMENT_ON_CANCELLED_ORDER` audit entry for a manual refund.
- `verifyWarehousePayment` no longer sets the order to `failed` on a bad signature (anyone knowing an order id could have failed someone else's order), and uses the finalizer for Try & Buy warehouse orders.
- Checked end to end against a local database: failed then captured, duplicate delivery (one audit entry), `order.paid`, late payment on a swept order, payment on a user-cancelled order, bad signature (400). 72 backend tests pass.
- **Not done:** de-duplication by `x-razorpay-event-id` (the atomic claim makes repeats harmless, so it is not needed for correctness), and refunds are logged but do not change the order.

### Was cart clearing working before?
Only by luck. The cart was cleared in `verifyPayment`, which runs only if the app is still alive to call it after payment. The webhook path (`payment.captured`) did not clear the cart, notify the merchant or warehouse, or send the "order placed" notification; it only saved the order and sent WhatsApp. So if the customer's app was killed, backgrounded or lost network after paying in a UPI app, the order was paid but the merchant never got the socket alert, and the cart stayed full. That is exactly the case the UPI-app flow creates, so it had to be fixed first; it now clears from whichever path lands first.

### SSE instead of polling? No, not worth it here
- The wait is a few seconds and happens once per payment. The app polls at 1 s growing to 4 s, only after the payment screen closes, for at most 20 s, and most payments finish on the first call. That is a handful of cheap requests per order, nothing compared to normal browsing traffic.
- SSE would hold one open connection per waiting user. Node handles thousands of idle connections, but it adds: a React Native EventSource polyfill (React Native has none), auth over a long-lived stream, proxies/load balancers that buffer or time out streams, mobile OSes that kill connections when the app is backgrounded (the usual state during a UPI app handover), and reconnect logic. The backend is also single-instance today, so a second instance would break SSE just as it breaks sockets.
- It also still needs polling as a fallback, so it would be extra code, not less.
- The app already has Socket.IO, but it is unauthenticated and leaks order payloads (security findings S1, S8-S10), so it should not carry payment state either.
- Revisit only if payment confirmation ever needs more than ~20 s or the order volume makes the polling visible in metrics.

## 7. All 3 Native Razorpay Flows & Device Test Guide (updated 2026-12-11)

All three online checkout flows now use `openRazorpayCheckout` (`react-native-razorpay` 3.0.0) paired with atomic, idempotent backend finalizers (`Backend/src/helperFns/paymentFinalizer.js`) and server reconcile polling (`api/orders.ts` + `utils/upfrontPayment.ts`):

| Flow | App Entry & Helper | Backend Finalizer & Verify | Status / Reconcile Endpoint |
|---|---|---|---|
| **1. Upfront Try & Buy** | `app/(app)/cart.tsx` & `checkout.tsx` → `payUpfront` | `finalizeUpfrontPayment` (`verifyPayment`, `verifyWarehousePayment`, webhook) | `GET /user/order/:orderId/payment-status?kind=upfront` |
| **2. Courier Checkout** | `app/(app)/checkout.tsx?type=courier` → `payCourier` | `finalizeCourierPayment` (`verifyCourierOrderPayment`, `verifyWarehousePayment` courier branch, webhook; claims each `CourierOrder` sharing one `razorpayOrderId`) | `GET /courier/orders/:orderId/payment-status` (or `?kind=courier`) |
| **3. Post-Trial Final Payment** | `app/(app)/order-tracking.tsx` (`handleSubmitSelection`) → `payFinal` | `finalizeFinalPayment` (`verifyFinalPayment`, webhook via `isFinalOrderPayment`) | `GET /user/order/:orderId/payment-status?kind=final` |

### Local / Device Test Matrix
- **Precondition:** For Flow 1, ensure `upfrontPayable > ₹0` (add a tip or deactivate auto-applied `FREEDELIVERY` in dev DB so `isFreeOrder` is false). With `rzp_test_` keys, Razorpay runs in Test Mode (`success@razorpay`); real UPI app-switch (PhonePe/GPay/Paytm) requires `rzp_live_` keys with UPI Intent enabled on the Razorpay account.
- **Per-flow checks:**
  1. **Cancel / dismiss:** Backing out of Razorpay (or inside a UPI app) leaves the order recoverable (`pending` / `delivery_fee_paid`) with no false error popup.
  2. **Success:** Verify updates state once, clears only the paid merchant's/warehouse's items from `Cart` / `CourierCart`, deducts stock once (kept items only on final payment), and settles/notifies once.
  3. **Race & app-kill recovery:** Webhook arriving before or after client verify is a safe no-op; killed/offline verify recovers via `waitForPayment` polling.
- **Cleanup after device testing passes:** Delete `FlashFitsv2/components/common/RazorpayWebView.tsx`, bump version to `1.2.0`, and cut store builds.
