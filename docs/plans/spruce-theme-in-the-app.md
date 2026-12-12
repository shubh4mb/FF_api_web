# Plan: build the Spruce (Christmas) theme into the customer app, and make theming switchable

Written 2026-12-09 for work on 2026-12-10, possibly by another agent (Antigravity). Read this, then `../design/README.md` and `../design/canvas/src/tokens.css`. Customer app only (`FlashFitsv2`). **Nothing of this is started.**

## Decisions already made
1. **Direction: Spruce.** It keeps the brand cyan as the top bar and the thread through the app, with blue-spruce green body surfaces, cranberry as a small accent and gold only as a spark. It was chosen over Evergreen and Frost because it keeps the app's blue identity (user requirement: "don't lose the identity of our app"). The final pick is still listed as an open decision in `../design/README.md`; confirm with the user before shipping.
2. **Design source of truth is the canvas** (`docs/design/canvas`). The app must match its tokens, not the other way round. The canvas audit (`#audit=1`) already passes contrast for Spruce on all 60 screens.
3. **Build it as a token system, not a one-off re-skin**, so later seasons (or a new brand direction) are a new token block, not another codebase-wide edit.
4. **Status colours are not themed** (success, error, warning/amber, info). They carry meaning and have contrast rules. Only brand, neutrals, header, CTA, strip, hero, nav and decorative art change per theme.
5. **Local only, nothing published** (shared Claude account rule).

## What the code looks like today (counted 2026-12-09)
- `constants/theme.ts`: `BrandColors`, `Palette`, `GenderThemes` (Men/Women/Kids). **All three genders carry the same colours**, so `GenderThemes` is 45 files' worth of indirection with no variation.
- **~3,200 hex literals in 81 files** (`app/` 2,221 across 32 files, `components/` 1,010 across 48, `context/` 5). The most common are slate neutrals, not brand colours: `#0F172A` ×378, `#FFFFFF` ×348, `#64748B` ×322, `#F1F5F9` ×214, `#E2E8F0` ×186, `#FFF` ×180, `#F8FAFC` ×160, `#94A3B8` ×156, `#475569` ×99; then status colours (`#16A34A` ×91, `#EF4444` ×67, `#10B981` ×60, `#DC2626` ×47, `#B45309` ×45, ...). Brand cyan appears via `theme.ts`, not literals.
- `tailwind.config.js` (NativeWind 4 + Tailwind 3) **duplicates the brand colours as literals** (`brand`, `primary`, `accent`, `background`, `surface`, `men/women/kids`...). Only one file uses `className=`, so Tailwind is barely used; most styling is `StyleSheet` / inline.
- **No theme provider.** `components/common/themed-view.tsx` and `themed-text.tsx` come from the Expo template and are used by 7 files. `GenderContext` picks a gender; `CampaignContext` already receives a **server-driven `CampaignTheme`** (`bgGradientStart`, `primaryColor`, ... from a campaign `Collection`).
- **Icons:** 541 `<Ionicons name=...>` usages, all `@expo/vector-icons` (Ionicons). No icon abstraction. Gradients are done with `expo-linear-gradient` (`BrandColors.heroGradient` etc.).
- `expo-alternate-app-icons` is already a dependency and `assets/images/xmas-icon.png` exists; check whether the plugin is configured in `app.json` before assuming it works.
- Light theme only (`userInterfaceStyle: automatic` is declared but dark mode is not designed).

## Canvas token → app token map
The canvas variables (`tokens.css`, `.ph{...}`) are the contract. Create **semantic** names in the app, not raw colour names:

| Canvas var(s) | App semantic token | Notes |
|---|---|---|
| `--brand`, `--brand-2`, `--brand-electric`, `--brand-dark`, `--brand-deep`, `--brand-soft`, `--brand-soft-line`, `--on-brand` | `brand.*` | brand family; stays cyan in every theme |
| `--ink`, `--ink-matte`, `--text-2`, `--muted`, `--faint` | `text.primary/secondary/muted/faint` | today `#0F172A`, `#475569`, `#64748B`, `#94A3B8` |
| `--bg`, `--surface`, `--surface-2`, `--line`, `--line-2` | `bg`, `surface`, `surfaceAlt`, `border`, `borderStrong` | seasons tint `bg`/`line` |
| `--ok*`, `--warn*`, `--err*` | `status.*` | **not seasonal**; Spruce only nudges `warn` for contrast |
| `--header-top/mid/ink` | `header.top/mid/ink` | Spruce: cyan top bar fading into spruce |
| `--cta`, `--on-cta`, `--cta-2`, `--on-cta-2` | `cta.*` | main buttons |
| `--accent`, `--accent-soft`, `--on-accent` | `accent.*` | cranberry in Christmas themes |
| `--strip-*`, `--hero-*`, `--nav-*` | `strip.*`, `hero.*`, `nav.*` | offers strip, hero banner, tab bar |
| `--deco-*`, `--product-*` | `deco.*`, `product.*` | season art only |
| `--scrim`, `--shadow` | `overlay`, `shadow` | |

Spruce's actual values are in `.ph[data-theme="spruce"]` in `docs/design/canvas/src/tokens.css`.

## Target architecture
1. `constants/themes/tokens.ts`: a `ThemeTokens` TypeScript interface (the table above). `constants/themes/{default,evergreen,frost,spruce}.ts` each export a full object (no partial overrides at runtime; type-checked so a missing token fails `tsc`, like a missing CSS var fails the canvas build).
2. `context/ThemeContext.tsx` + `useTheme()` returning the tokens and the season key. Selection order: server campaign/season (CampaignContext) → local fallback by date window → `default`. **Unknown or expired season → default.** Persist the last theme so a cold start doesn't flash the wrong one.
3. `constants/theme.ts` stays as a **compatibility shim** re-exporting from the new tokens (`BrandColors`, `Palette`, `GenderThemes` map to the active theme) so the migration can land screen by screen without a big bang. Remove `GenderThemes` duplication last.
4. **StyleSheet pattern:** `const styles = useThemedStyles((t) => StyleSheet.create({...}))` (memoised on the theme) instead of module-level `StyleSheet.create` with literals. Avoid re-creating styles per render (see `react-native-best-practices`).
5. **Tailwind/NativeWind:** either delete the literal colours from `tailwind.config.js` and point them at CSS variables set by the provider (NativeWind 4 `vars()`), or drop the dead brand entries. Only one file uses `className`, so prefer removing duplication over extending it.
6. **Icons (icon tokens):** a single `<Icon name="cart" size color />` in `components/common/Icon.tsx` with a **semantic name → glyph** map per theme (default = Ionicons outline set; seasonal sets may swap a few glyphs, e.g. a hat or bauble for the cart/gift). The canvas icon names (`FF.i`: back, fwd, search, pin, heart, bag, flash, grid, star, tag, ticket, gift, clock, truck, ...) are the vocabulary. Seasonal art (`FF.x`: snowflake, santaHat, gift, bauble, tree, candy, star) is **SVG** → port the paths to `react-native-svg` components that take colours from `deco.*` tokens. Migrating 541 Ionicons usages is a mechanical codemod (`Ionicons name="x"` → `<Icon name="x">` with a legacy-name passthrough); do it **after** colours.
7. **Lint guard (mirrors the canvas `build.mjs`, which fails on colours outside `tokens.css`):** an ESLint rule (`no-restricted-syntax` on hex literals and `rgb(`) for `app/`, `components/`, `context/`, allowing `constants/themes/**`. Start in `warn`, move to `error` per directory as each is migrated, so the count only goes down.

## Migration order (each step ships and builds on its own)
1. **Tokens + provider + shim** (no visual change in `default`). Gate: `tsc`, app looks identical.
2. **Neutral literals → tokens** with a scripted codemod keyed by the frequency table above (`#0F172A`→`text.primary`, `#64748B`→`text.muted`, `#F1F5F9`→`surfaceAlt`, `#E2E8F0`→`border`, `#F8FAFC`→`bg`, `#FFFFFF`/`#FFF`→`surface`...). **Do not blind-replace**: the same hex can be text in one place and a background in another; the codemod must key on the style property (`color`, `backgroundColor`, `borderColor`) and flag the rest for review.
3. **Structural roles:** header, tab bar, offers strip, hero banner, CTA buttons, accent chips. These are what make Spruce look like Spruce.
4. **Seasonal art and copy** (`FF.pick`): CampaignContext-driven banners, the "Christmas edit" hero, snow/bauble garlands under the header. Reuse the canvas SVG paths.
5. **Icon wrapper + codemod.**
6. **Season switch:** admin-set start/end dates; default after expiry. The decision that the campaign `Collection` already has theme fields is in `../design/README.md` open decision 2.
7. **Remove** the `theme.ts` shim, `GenderThemes`, dead Tailwind colours.

## What ships OTA and what needs a store build
- **OTA-able (`expo-updates`, JS + bundled assets):** tokens, provider, screens, SVG art, copy. Remember OTA is `runtimeVersion` = `appVersion` and not code-signed.
- **Needs a store build:** a changed app icon / adaptive icon, the splash screen, notification icon colour, anything in `app.json` native config. Alternate app icon switching (`expo-alternate-app-icons`) is native; confirm it is configured and tested, it is not part of this plan's JS work.
- Do not mix this with the Razorpay native release unless the schedule demands it: a theme regression should be OTA-fixable.

## Verification
- Run the canvas audit before and after any token change (`FF_api_web/docs/design/canvas`, `node build.mjs` then open `#audit=1`; headless recipe is in the canvas README).
- Screenshot compare: `canvas/shot.sh <screen> out.png spruce` against the app on a device/emulator for home, explore, product detail, cart, checkout, order tracking.
- Check text on gradients by eye: the audit cannot (it skips them).
- `npx tsc --noEmit`, `npx expo-doctor`, `npx eslint` on touched files. Test at least one small phone and one large.
- Seasonal switch: test clock edges (start/end of window), unknown season string, offline cold start.

## Things an agent must NOT do
- Replace status colours with theme colours.
- Add `@elsapiens/*` packages or copy elsdk code (reference only).
- Change colours in `docs/design/canvas` to make the app easier. If a token is wrong, fix `tokens.css`, rebuild, and update the README.
- Run `npm audit fix` in this repo (it injects a second react-native; see `../reports/dependency-audit-2026-12-09.md`).
- Publish artifacts or shared documents; keep everything local.

## Skills to open first (`.agents/skills/<name>/SKILL.md`)
`react-native-skills`, `react-native-best-practices` (re-renders, style creation, lists), `composition-patterns` (the `Icon` and themed components API). What is installed: `../ecosystem/AGENT-SKILLS.md`.

## Open questions for the user
- Spruce vs Evergreen vs Frost: final choice, and start/end dates of the season.
- Should the app icon switch to the Christmas icon too (store build + `expo-alternate-app-icons`)?
- Do the Men/Women/Kids variants need to differ visually at all? Today they do not; Spruce assumes they stay identical.
