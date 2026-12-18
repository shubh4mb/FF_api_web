# Product, UX & Platform Backlog (Captured 2026-12-11)

Captured verbatim/structured from device testing feedback on `2026-12-11` so nothing is lost across sessions. Work through these after Razorpay device verification (Flow B — Courier) and Spruce PR merging are complete.

---

## 1. Silent JWT Refresh & `TokenExpiredError` Investigation (`FF_api_web` + `FlashFitsv2`) — `[DONE]`
- **Symptom:** Backend logged `TokenExpiredError: jwt expired` (`jwtAuth.js:15`, printed by `console.log(err)` on line 50).
- **What to check & fix:**
  1. Verify whether **all** auth paths (Phone OTP, Email OTP, Google Sign-In, Apple Sign-In) return and persist `refreshToken` in `SecureStore` (`PhoneLogin.tsx` / `AuthContext.tsx`) and that `POST /api/auth/refresh` (`auth.controllers.js:241`) issues a fresh `token` + `refreshToken` properly.
  2. Check `FlashFitsv2/api/axiosConfig.ts` lines 111-166: when `401` occurs, `axiosConfig.ts` refreshes via `/api/auth/refresh` and retries the failed request — confirm why it appeared to fail (e.g., missing `refreshToken` from email login, or race/stale `authToken` header, or expired refresh token).
  3. In `Backend/src/middleware/jwtAuth.js:50`, avoid noisy full-stack logging on routine `TokenExpiredError` (which is expected before a client triggers `/api/auth/refresh`).

## 2. Cart Tabs Naming & Convert Try & Buy → Courier (`FlashFitsv2` + `FF_api_web`) — `[DONE]`
- **Current behavior (`app/(app)/cart.tsx`):**
  - Tab 1 (`activeTab === 'instant'`) is labeled **"Try & Buy"** (badge = number of T&B merchant carts).
  - Tab 2 (`activeTab === 'standard'`) is currently labeled **"Cart"** (badge = `courierItems.length`), which actually holds the **Standard / Courier Cart** — confusing inside the Shopping Cart screen.
  - `handleMoveToCourier` (`cart.tsx:1118`) currently only appears inside the out-of-range/ineligible warning banner, not as a normal option for eligible T&B items.
- **Todo:**
  - Rename the 2nd tab clearly (e.g. **"Standard Delivery"** or **"Courier"** instead of **"Cart"**), and clarify multi-merchant vs courier distinction.
  - Add an explicit option on Try & Buy cart items / merchant card to move/convert items to Courier Checkout when the merchant supports courier delivery.

## 3. Cart "See more products from {{merchant}}" Text Overflow (`FlashFitsv2`) — `[DONE]`
- **Bug:** On the Cart screen's "other products from the same merchant" section (`MerchantMoreProducts.tsx` / `cart.tsx` merchant more-products header), long merchant names cause `"See more products from {{merchant name}}"` to overflow over the **"Visit Store"** / action button instead of wrapping or truncating cleanly.
- **Todo:** Add `flex: 1, minWidth: 0` on the left text container and `flexShrink: 0` on the button (`numberOfLines={2}` or clean wrap), mirroring the layout fix in `CouponOffersModal`.

## 4. First-Run Gender Selection Onboarding + Sticky/Adaptive Default (`FlashFitsv2` + `FF_api_web`?) — `[DONE]`
- **Requirement:**
  - Right after the initial 4–5 onboarding feature screens (whether the user swipes through or taps Skip), show a gender selection step: **"Male"**, **"Female"**, **"Prefer not to say"**.
  - Set the top nav gender filter default to that choice and show a confirmation popup/toast letting the user know that is their default from now on.
  - **Special rule for `"Prefer not to say"`:** Default to **Female** initially (and inform the user it's set as default), **but** adaptively remember and restore whichever gender tab they used last across sessions in local app storage (`AsyncStorage` / `SecureStore`) instead of locking back to Female.
  - Also allow changing the saved gender preference from **Profile** (`app/(app)/profile.tsx`).

## 5. Merchant Store Online/Offline Scheduling & Location-Based Status + Rider Closed-Shop Handling (`FF_api_web` + `MerchantModule` + `FlashFits-Delivery-App`) — `[DONE]`
- **Needed NOW (Time-based store scheduling across `FF_api_web`, `MerchantModule`, `FlashFitsv2`):**
  - Merchants (especially physical shops) can choose how store online/offline status is managed; implement **time-based scheduling** first.
  - Allow merchants to configure **open and close times per day of the week** with a UX-friendly schedule editor supporting **repeat options** (e.g. Every day / Mon–Fri / Weekends) **with per-day overrides**.
  - Automatically transition store `isOnline` / storefront availability based on the shop's schedule in **IST**.
- **Noted for FUTURE ENHANCEMENT (not needed now):**
  - **Location-based auto-online:** Show a physical shop as Online automatically when the merchant's device reaches within the shop's geofence/coordinates.
  - **Rider closed-shop fallback:** Handle the edge case where a shop showed Online and received an order, but the rider arrives and finds the shop physically closed — give the delivery partner app (`FlashFits-Delivery-App`) an action to report "Shop Closed" and notify/communicate with the customer cleanly (and cancel/refund without penalizing customer).

## 6. Offline Store Card Display & Default Opening Time (`FlashFitsv2` + `FF_api_web`) — `[DONE]`
- **Requirement:**
  - Grey out offline shops in store lists/cards (`CompactStoreCard` / `stores.tsx` / "Stores near you").
  - Show opening time on offline stores:
    - If the merchant has **not** configured a custom schedule/opening time: show default **10:00 AM** with **"mostly"** (e.g. *"Opens ~10:00 AM (mostly)"*).
    - If the merchant **has** specified exact open/close times for that day: show the **exact opening time without "mostly"** (e.g. *"Opens at 10:30 AM"*).

## 7. Product Detail Page: "Go to Cart" & Inline Quantity (`+` / `-`) (`FlashFitsv2`) — `[DONE]`
- **Requirement (`app/(app)/product/[id].tsx`):**
  - When the selected product/variant/size is already in the cart, change the CTA from "Add to Cart" to **"Go to Cart"** / **"View Cart"**.
  - Also show inline **`-` / `+` quantity stepper** controls directly on the product page for the item already in the cart (syncing with `CartContext` / `CourierCartContext` stock limits).

## 8. Order Tracking "Help" Dialog Back Gesture & App Theming (`FlashFitsv2`) — `[DONE]`
- **Bugs (`app/(app)/order-tracking.tsx`):**
  - When **Help** is tapped on the order placed / tracking page, the Android back button / back gesture does not close the dialog (`Modal` missing `onRequestClose` or using raw `Alert` / non-themed modal).
  - The Help dialog UI looks raw and is not styled with the app theme (`useTheme()` / `useThemedStyles()`).
- **Todo:** Replace/upgrade it into a properly themed bottom sheet or modal that closes on hardware back / backdrop tap / close button.

## 9. "Stores Near You" 2×3 Grid + 4-Tier Store Ranking (`FlashFitsv2` + `FF_api_web`) — `[DONE]`
- **Design confirmed:** Tier 4 offline stores sort strictly by distance (no Tiers 1–3 sub-sorting among offline stores).
- **UI Layout (`FlashFitsv2` home Try & Buy page):**
  - Display **"Stores near you"** as a **maximum 2 rows × 3 columns grid** (up to 6 visible stores, with "View All" for more) to increase store visibility on the home screen.
- **Ranking / Priority Logic (`FF_api_web` nearby stores endpoint):**
  1. **Tier 1:** 1–2 latest stores the customer **recently purchased from** (excluding orders where all items were returned).
  2. **Tier 2:** Stores physically nearest to the user (distance-sorted).
  3. **Tier 3:** Recently verified & newly listed stores (short-term boost window).
  4. **Tier 4:** Offline stores.
  - **Open design question noted to confirm with user:** Should Tiers 1–3 also be sub-sorted inside Tier 4 (offline stores)? (e.g. recently purchased offline store before other offline stores, vs. strictly distance-sorted offline stores.)

## 10. Branded, Admin-Manageable & Festival-Synced Email Templates (`FF_api_web` + `FF_api_web/website/FFmanagement` Admin Panel) — `[DONE]`
- **Requirement:**
  - Redesign backend transactional email templates (`services/mail.service.js`, invoice/OTP/order emails) so their visual identity matches the app's default theme (brand cyan `#00C2E8`, matte black `#111418`, clean typography/layout).
  - Make templates **configurable/editable from the Admin Panel (`FF_api_web/website/FFmanagement`)** rather than hardcoded HTML strings.
  - **Auto-sync email styling with the active festival/seasonal theme** (e.g. Spruce during Christmas) from the same theme/campaign config.

## 11. Top Nav Spacing, Kids Filter Deduplication & Gliding Gender Pill (`FlashFitsv2/components/layout/MainHeader.tsx`) — `[DONE]`
- **Requirement:**
  - Add bottom breathing room below the `MEN | WOMEN | KIDS` switcher when the category strip is hidden (Stores, Categories, and Kids mode) so the header gradient doesn't end abruptly against the switcher.
  - Remove the duplicate `ALL KIDS | BOYS | GIRLS` sub-selector inside `MainHeader` (keep the redesigned centered pill in `KidsComingSoonSection`).
  - Smooth out the height transition when switching to/from `Kids` so the category strip collapse/expand doesn't cause an abrupt layout jump.
  - Add a gliding indicator animation (`transform: translateX` on native/UI thread) when switching between `MEN`, `WOMEN`, and `KIDS`.

## 12. Bottom Sheet Backdrop Fade (`FlashFitsv2`) — `[DONE]`
- **Requirement:**
  - Stop bottom sheet darkened backdrops from sliding up/down with `Modal animationType="slide"`. Fade the backdrop in/out in place while only the sheet content slides vertically.

## 13. Smooth 60fps Marquee Banners & Animations (`FlashFitsv2`) — `[DONE]`
- **Requirement:**
  - Move `MainHeader` category auto-glide off JS `scrollTo` timers (which stutter on the JS thread) to UI-thread `Animated`/`Reanimated` `translateX` with `useNativeDriver: true` (matching `SlimFreeDeliveryBanner`), and verify `SlimFreeDeliveryBanner` avoids unnecessary re-renders during loop.

## 14. Categories Page Gliding Selection & Auto-Scroll (`FlashFitsv2/app/(app)/(tabs)/categories.tsx`) — `[DONE]`
- **Requirement:**
  - Add a gliding active indicator on the left category rail when switching categories.
  - Auto-scroll the left category rail to bring the pre-selected category (when navigated from the top category strip) into view.

## 15. Right-Edge Screen Transition Gap/Stutter on Main Tabs (`FlashFitsv2`) — `[DONE]`
- **Symptom:** Navigating away from any of the 5 main tabs and returning briefly shows a white vertical gap/shift along the right edge before snapping into place (visible in screenshot `media_1797137062382_5b6f1631.jpg`).
- **Todo:** Inspect `(app)/_layout.tsx` Stack transition / `react-native-screens` (`detachInactiveScreens`, `contentStyle: { backgroundColor }`, `animation`) and tab screen layout width so returning from pushed screens never flashes a right-edge gap.

## 16. Preserve Manual Location Across Background Resume (`FlashFitsv2/context/AddressContext.tsx`) — `[DONE]`
- **Symptom & Requirement:** `AppState` resume already checks `isManualLocationRef.current`, yet switching away and returning still reverts to current GPS location in some cases (e.g. when selecting a saved address or when `isManualLocationRef` resets/races).
- **Todo:** Ensure any user-chosen address/manual location stays pinned across background/foreground resumes, only reverting to live GPS on fresh cold app launch (or after an extended inactivity window if desired).

## 17. "Send a gift anywhere in India" Courier Info Card (`FlashFitsv2/app/(app)/(tabs)/explore.tsx`) — `[DONE (Removed for now; admin-wired Courier/Gift banner deferred)]`
- **Finding:** Currently a static info banner (`explore.tsx:253-271`) with hardcoded `"Flat ₹40 delivery"` copy — it is not interactive and does not read an admin-configured offer.
- **Todo:** Make it actionable (navigate to Courier / Gift-friendly collection or open a brief Courier info modal explaining how Pan-India delivery works) and sync delivery fee text with server config/offers rather than hardcoding.

## 18. Gender Switcher Gliding Pill Lag (`FlashFitsv2/components/layout/MainHeader.tsx`) — `[DONE]`
- **Finding:** `genderGliderX` updates inside `useEffect([selectedGender])` *after* React commits `setSelectedGender(g)` and all home/tab sections re-render simultaneously, delaying the glider animation.
- **Todo:** Drive `genderGliderX` immediately in `onPress` (before/alongside `startTransition(() => setSelectedGender(g))`) so the pill glides instantaneously while heavy tab content updates asynchronously.

## 19. Category Marquee Stuttering in Production Builds (`FlashFitsv2/components/layout/MainHeader.tsx` + `babel.config.js`) — `[DONE]`
- **Findings:**
  - `babel.config.js` only lists `babel-preset-expo` and `nativewind/babel` (check Reanimated Babel plugin + worklet compilation).
  - `MainHeader` updates `keywordIndex` every few seconds via `setState`, triggering a full re-render of `displayCategories.map(...)` + `expo-image` nodes inside the Reanimated track, causing periodic frame drops even in prod builds.
- **Todo:** Isolate the rotating search keyword into its own tiny child component (`React.memo`) and memoize the category strip items (`React.memo`) so `MainHeader` never re-renders the marquee track during typing/keyword ticks.

## 20. Kids "Notify Me When Drops Go Live" Persistence & Admin Visibility (`FlashFitsv2` + `FF_api_web` + `FFmanagement`) — `[DONE]`
- **Finding:** `KidsComingSoonSection.tsx:35-40` only toggles local React state `isNotified` — it is NOT saved to MongoDB and has no backend endpoint or Admin Panel list.
- **Todo:** Add a `KidsWaitlist` / `LaunchNotify` endpoint + model in `FF_api_web`, persist user/guest notification opt-ins from `KidsComingSoonSection`, and display waitlist signups in `FF_api_web/website/FFmanagement`.

## 21. Admin Web (`FFmanagement`) PWA + Pull-to-Refresh / Header Refresh (`FF_api_web/website/FFmanagement` + `MerchantModule`) — `[DONE]`
- **Findings:**
  - `FF_api_web/website/FFmanagement/vite.config.js` does **not** currently configure `VitePWA` (unlike `MerchantModule/vite.config.ts`).
  - Neither `MerchantModule` nor `FFmanagement` has a global pull-to-refresh or persistent header refresh button for standalone PWA mode.
- **Todo:** Add `vite-plugin-pwa` manifest/service worker to `FFmanagement` and add clean pull-to-refresh (or header refresh control) for standalone PWA users in both `FFmanagement` and `MerchantModule`.

## 22. Inventory Search Input Overlap & Cut-Off Status Select (`MerchantModule/src/components/Products/ProductTable.tsx`) — `[DONE]`
- **Findings:**
  - On mobile, the search `<input type="text">` inside the `h-7` flex wrapper is sized/styled larger than the wrapper (global CSS `input[type="text"]` / `font-size: 16px`), causing a white input box to overflow/overlap the search bar.
  - The `"Status: All (10)"` `<select>` pill (`h-7.5`) clips the bottom half of the text on mobile WebKit/Chromium.
- **Todo:** Fix the search wrapper/input sizing and `<select>` height/padding/line-height so both controls render cleanly without overlap or text clipping.

## 23. Fullscreen Product Image Lightbox Close `'x'` Button Hidden Under iOS Safe Area (`MerchantModule/src/components/Products/ProductDetailsModal.tsx`) — `[DONE]`
- **Finding:** The fullscreen `previewImageVisible` overlay (`fixed inset-0 z-[2200] p-3`) places its top `'x'` close button inside `p-3` without `env(safe-area-inset-top)`, so on iOS standalone PWA (`black-translucent`) it sits underneath the iOS status bar / Dynamic Island and cannot be tapped.
- **Todo:** Add `env(safe-area-inset-top)` / `env(safe-area-inset-bottom)` padding to the fullscreen lightbox container (and audit other `fixed inset-0` overlays in `MerchantModule`).

## 24. iOS PWA Swipe-Back Returning to Dashboard Instead of History (`MerchantModule`) — `[DONE]`
- **Finding:** iOS users swiping back in the Merchant PWA are routed to `/merchant/dashboard` instead of the previous route in history.
- **Todo:** Audit `App.tsx`, `Sidebar.tsx`, `Navbar.tsx`, and page-level `navigate(...)` / `<Navigate>` calls for missing `replace` on redirects or unintended navigation to `/merchant/dashboard`.

## 25. iOS PWA Safe Area Insets Across MerchantModule (`MerchantModule/src/components/layout/Navbar/Navbar.tsx`, `Sidebar.tsx`, etc.) — `[DONE]`
- **Finding:** `MerchantModule/index.html` uses `viewport-fit=cover` + `apple-mobile-web-app-status-bar-style="black-translucent"`, and `MobileTabBar` handles `env(safe-area-inset-bottom)`, but `Navbar.tsx` `<header>` (`height: 56px; top: 0`) and other fixed/sticky headers/drawers lack `env(safe-area-inset-top)`, causing content to sit under the iOS status bar.
- **Todo:** Apply `env(safe-area-inset-top/bottom/left/right)` to `Navbar.tsx`, `Sidebar.tsx` mobile drawer, and any other fixed overlays/modals in `MerchantModule`.

## 26. Admin Web (`FFmanagement`) iOS PWA Safe Area Insets (`FF_api_web/website/FFmanagement`) — `[DONE]`
- **Findings:**
  - `FF_api_web/website/FFmanagement/index.html` is missing `viewport-fit=cover`, `apple-mobile-web-app-capable`, `apple-mobile-web-app-status-bar-style`, `apple-touch-icon`, and proper title.
  - `AdminLayout.jsx` sticky header (`h-14 lg:h-16`) and `Sidebar.jsx` mobile drawer lack `env(safe-area-inset-top)` / `env(safe-area-inset-bottom)` padding.
- **Todo:** Add iOS PWA meta tags + `viewport-fit=cover` to `FFmanagement/index.html` and safe-area padding to `AdminLayout.jsx` and `Sidebar.jsx`.

## 27. "You May Like" Personalized Feed (Shopping & Search History) (`FF_api_web` + `FlashFitsv2`) — `[DONE]`
- **Current State:**
  - `getYouMayLikeProducts` (`Backend/src/controllers/userControllers/product.controllers.js:1405-1467`) requires a single `subCategoryId` and only returns similar items for one product.
  - `recommendedProducts` (`product.controllers.js:568-810`) only uses wishlist/cart anchor items and ignores past orders and search queries.
- **Planned Architecture (High-Concurrency Safe):**
  1. **Compact User Preference Profile:** Store a small capped `preferenceProfile` on `User` (or `UserPreference` doc): top 5 `subCategoryId`s, top 5 `brandId`s, recent 5–10 search keywords/categories, and preferred gender/price band.
  2. **Async / Non-Blocking Signal Updates:** Update profile asynchronously on order completion (`order.controllers.js`) and search submit (never on keystrokes; debounced/fire-and-forget so checkout & search stay fast).
  3. **Indexed `ProductFlat` Query:** Fetch candidates from denormalized `ProductFlat` via indexed `$in` on top `subCategoryId`s / `brandId`s / tags + `activeCatalogQuery` + nearby merchant filter + `.limit(...)` (no cross-collection order scans or unindexed `$regex` on read).
  4. **Caching & Graceful Fallback:** Cache personalized feed per `(userId, zoneId, gender)` for 5–15 min (Redis / bounded LRU). For guests, cold-start users, or timeout fallback, serve cached `trendingProducts` / zone popular items.

## 28. "Trending Now" Admin & Merchant Curation + Nearby Merchant Priority (`FF_api_web` + `MerchantModule` + `FFmanagement`) — `[DONE]`
- **Current State:** `trendingProducts` (`Backend/src/controllers/userControllers/product.controllers.js:538-565`) sorts `ProductFlat` solely by `{ numReviews: -1, ratings: -1 }` after `buildNearbyTAndBFilter(req)` — no admin or merchant curation flags exist.
- **Recommended Hybrid Design:**
  1. **Data Model (`Product` / `ProductFlat`):**
     - `isMerchantTrending: Boolean` (merchant-nominated)
     - `isAdminTrending: Boolean` (admin-featured)
     - `isTrendingBlocked: Boolean` (admin kill-switch so admin can remove/block any merchant-nominated item without the merchant immediately re-enabling it)
     - `trendingPriority: Number` (optional admin boost/pin order)
  2. **Merchant UX (Both Places):**
     - Toggle `"Feature in Trending Now"` on **Add/Edit Product** (shows remaining quota, e.g. `2/5 slots used`).
     - Dedicated **Trending Products** view/filter in `MerchantModule` (e.g. under Inventory / Promotions) so merchants can manage all their nominated SKUs in one place without opening products one by one.
  3. **Slot Quota + Organic Backfill (Never Empty):**
     - Cap each merchant to **3–5 active Trending slots** (prevents one store from flooding the rail).
     - **Ranking in `trendingProducts`:** Tier 1: Nearby curated items (`isAdminTrending` / `isMerchantTrending && !isTrendingBlocked`, nearby shops first by distance) → Tier 2: Non-nearby/courier curated items (if needed) → Tier 3: Organic backfill (`numReviews`, `ratings`, recent order velocity) so the rail is always full.
  4. **Admin Control (`FFmanagement`):** Dedicated **Trending Now Manager** to view all curated items, pin/add any merchant's product, or remove/block (`isTrendingBlocked: true`) any item.

## 29. Admin Web (`FFmanagement`) Mobile Responsiveness Fixes (`FF_api_web/website/FFmanagement`) — `[DONE]`
- **Spotted Issues:**
  - **Tables overflowing mobile viewports (missing `overflow-x-auto` wrapper):** `src/pages/admin/AttributeManagement.jsx:395`, `Hubs.jsx:145`, `ReturnIssues.jsx:388`, `ZipCoverRequests.jsx:97`, `Zones.jsx:104`, and `src/components/admin/ProductDetailsModal.jsx:305`.
  - **Fixed large element widths clipping on 360px–430px screens:** `src/components/admin/Table.jsx:143` (`min-w-[240px]`), `MerchantStatus.jsx:507` (`min-w-[260px]`), `SupportTickets.jsx:554` (`w-[260px]`), `ZipCoverRequests.jsx:119` (`w-[250px]`), and `Category.jsx:196` (`w-[240px]`).
  - **Excessive nested padding & toolbar crowding on mobile:** `AdminLayout.jsx` (`p-3` outer + `p-4` inner card wrapper shrinks usable width on phones); filter bars and page headers across admin pages need responsive `flex-wrap`, full-width mobile inputs/selects (`w-full sm:w-[...]`), and card-list fallbacks for dense tables.

## 30. Product Variant Architecture Normalization (`FF_api_web` + `MerchantModule` + `FlashFitsv2`) — `[NOT VERIFIED / PENDING REVIEW]`
> **Note:** Findings documented only — **not verified or approved for implementation yet.**
- **Current Findings (`ProductFlat` + `variantAdapter.js`):**
  - Every `(Color, Size)` combination is stored as its own flat document in `ProductFlat`, grouped only by a shared `styleGroupId` string.
  - Product-level metadata (`name`, `description`, `categoryId`, `brandId`, `gender`, `attributes`, `tags`, `images`, `isTriable`, `isActive`, `isMerchantTrending`) is duplicated across every `(Color, Size)` document, requiring `updateMany({ styleGroupId }, ...)` fan-outs and risking sibling drift.
  - `variant._id` is computed deterministically by MD5-hashing `${styleGroupId}_${colorName}` (`generateColorVariantId`), so renaming a color silently changes `variant._id`.
  - Listing/feed endpoints over-fetch (`limit * 5`) and deduplicate in JS instead of paginating 1 canonical product document directly.
- **Industry-Standard Pattern Noted:**
  - Split into canonical `Product` (parent/style holding shared metadata & color-level media) + `ProductVariant` / `SKU` (immutable `_id`, `productId`, `sku`, `options: { color, size }`, `price`, `mrp`, `stock`, `reservedStock`).
  - Needs explicit verification, migration plan, and backward-compatibility strategy before any implementation.

## 31. iOS Dynamic Island / Live Activities & Android Live Updates Notifications (`FlashFitsv2`) — `[PLANNED - Requires Native Build]`
- **Requirement:** Display Zomato-style live order ETA, status progress bar, and rider status on iOS Lock Screen / Dynamic Island (`ActivityKit`) and Android 16/17+ Live Updates / ongoing notifications (`Notification.ProgressStyle` / OEM lock-screen capsules).
- **Implementation Notes:**
  - Cannot be shipped via JS-only OTA updates; requires native Expo config plugin + iOS `WidgetKit` / `ActivityKit` Swift extension + Android native foreground/ongoing notification service and APNs/FCM live-update push payloads.
  - Trigger updates from existing `acceptOrder`, `reachedPickupLocation`, `verifyOtp`, `reachedCustomerLocation`, and `endTrialPhase` lifecycle hooks.
