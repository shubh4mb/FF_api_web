# Dependency vulnerability fixes, 2026-12-09

`npm audit` totals before → after, using only fixes that need no major upgrade of a framework we depend on. Nothing committed.

| Repo | Before | After | What was done |
|---|---|---|---|
| `website/FFmanagement` (admin) | 28 | **0** | `npm audit fix`, plus `ws` override for `engine.io-client`. Build passes. |
| `Backend` | 27 | 7 (2 critical) | `npm audit fix`; `nodemailer` 7 → 10.6.5 (only `createTransport`/`sendMail` are used); `mongodb` driver forced to 6.22.0 under mongoose. 72 tests pass; booted against MongoDB. |
| `MerchantModule` | 26 | 10 (all moderate) | `npm audit fix`, `ws` override. Typecheck, 44 tests, build pass. |
| `FlashFitsv2` (customer) | 59 | 51 | `axios` and some transitive packages updated, `ws` override. Typecheck passes. |
| `FlashFits-Delivery-App` | 51 | 47 | Lockfile only (axios, `ws` override). Not built here. |
| `MerchantApp` | 56 | 52 | Lockfile only. Not built here. |

## Why not zero everywhere
- **Expo apps (customer, delivery, merchant):** nearly everything left sits inside Expo, React Native and expo-router (metro, `@expo/cli`, `query-string` → `decode-uri-component`, `postcss`, `tar`, `node-forge`…), mostly build-time tooling. The only fix `npm` offers is Expo SDK 58 / React Native 0.89, a multi-SDK jump. **Do not run `npm audit fix` or `--force` in these repos:** `audit fix` added a second, nested `react-native@0.89.0` to the customer app, which breaks native builds (reverted). Plan an SDK upgrade as its own task.
- **Backend:** the remaining critical is the `mongodb` driver advisory about SRV validation, fixed only in driver 7.8+, which needs **mongoose 9** (major). The other driver advisory (timeout can expose other users' replies) is fixed by the 6.22.0 override. `nodemailer` needs Node 20+.
- **MerchantModule:** the 10 moderate ones come from `vite-plugin-pwa`; the fix is its 1.x major.

## Things to know
- Several `package.json` files gained an `overrides` block (`ws` under `engine.io-client`; `mongodb` under `mongoose`). Remove the override when the parent package ships the fix itself.
- `FlashFitsv2` now pins `react-native-razorpay` at exactly `3.0.0` (native module: no surprise minor bumps).
