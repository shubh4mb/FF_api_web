# FlashFits design canvas

**Last Updated:** 2026-12-08

Open **[flashfits-design-canvas.html](flashfits-design-canvas.html)** in a browser. One local file: every customer-app
screen, the color tokens, icons and artwork, and three Christmas directions. (Manrope loads from Google Fonts; offline it
falls back to the system font.) Local only: do not publish it anywhere.

**Working rule:** design or change it here first → agree → then implement in the app → keep the canvas in step.

## Status

| | |
|---|---|
| Customer app | drawn: 60 entries (screens, states, sheets, 5 boards) |
| Merchant web, rider app, admin | later, as new sections of this same canvas |
| Christmas direction | **undecided**: Evergreen, Frost or Spruce |
| App code | **not changed** by any of this |

## Read this before trusting a screen

- Screens are **redrawn in HTML from the app source**, not rendered from it, and have **not been compared side by side
  with the running app**. Layout and copy are close; spacing, icons (stand-ins for Ionicons) and long screens are
  simplified. Before building a change, open the real screen and correct the canvas first.
- All data is invented. Christmas copy and codes (`XMAS100`, `PARTY25`, "till 25 Dec") are **placeholders, not offers**.
- Items marked PROPOSAL (e.g. "Couldn’t load") do not exist in the app.
- Light theme only. `app.json` says `userInterfaceStyle: automatic`; dark mode is not designed here.

## Commands

```bash
node docs/design/canvas/build.mjs                      # rebuild the HTML (run after any edit)
docs/design/canvas/shot.sh home out.png compare        # screenshot: default | evergreen | frost | spruce | compare
docs/design/canvas/shot.sh board-icons out.png frost board
```

The build **fails** if a color value appears outside `src/tokens.css`, or if a customer-app route has no screen
(it reads `../../../FlashFitsv2/app`, so keep the repos side by side). In the canvas, **Audit** checks text contrast,
horizontal overflow and render errors on every screen in every theme. It cannot check text on gradients (the header,
hero cards): look at those.

## Layout

```
canvas/
  build.mjs  shot.sh  template.html
  src/tokens.css      the only place colors live; a season is one override block
  src/phone.css       in-app component styles
  src/icons.js        FF.i() line icons · FF.x() Christmas icons · FF.art.* illustrations
  src/kit.js          FF.k.* components (header, strip, product card, sheet, empty state, nav…)
  src/data.js         demo data
  src/runtime.js      sidebar, compare, gallery, inspector, audit
  screens/customer/*.js
  assets/             logo and the two app icons (copied from FlashFitsv2)
```

## Adding or changing a screen

```js
FF.screen({
  id: 'orders', group: 'Orders', title: 'My orders',
  src: ['app/(app)/orders.tsx'],     // required for route coverage
  purpose: '…', xmas: ['…'], notes: ['…'],
  nav: 'home',                       // bottom tab bar, with the active tab
  header: true,                      // the shared home header draws its own status bar
  render: () => FF.k.appbar('My Orders') + '…',   // or { body, footer, over }
});
```

- Use `var(--token)` and the classes in `phone.css`. Never a hex value, not even in SVG.
- `FF.pick(normal, seasonal)` switches copy or art by theme; `FF.xmas()` is true for either Christmas theme.
- `data-go="screen-id"` makes an element navigate (`back` goes back).
- A new season = a `.ph[data-theme="name"]` block in `tokens.css`, a button in `template.html`, and the name in
  `THEMES` in `runtime.js`.

## Christmas design

Motif: **the FlashFits hanger** — a tree stacked from hangers, lights hung from tiny hooks, a Santa hat on the logo
hook and the Try & Buy tab. Money, codes, errors and product photos stay undecorated, and layout does not change.

| Direction | Look |
|---|---|
| Evergreen | pine header, cranberry actions, gold lights. Unmistakably Christmas |
| Frost | icy cyan header, midnight actions. Closer to the everyday brand and to the bundled Xmas app icon |
| Spruce | brand cyan top bar fading into blue-spruce green; spruce CTAs, cyan Try & Buy button, cranberry only as a small accent. Keeps the app's blue identity while reading unmistakably as Christmas |

## Open decisions (at build time, not now)

1. Evergreen, Frost or Spruce.
2. Season start and end: admin-set dates with the default theme after expiry. Campaign `Collection` already has theme
   colors and `schedule.startDate/endDate`; see `../reports/server-driven-campaigns.md`.
3. What ships as server data, what as an OTA update, what needs a store build. Facts today: 1.1.4 is on the Play Store;
   OTA is self-hosted and reaches runtime 1.1.4 only; it is not code-signed.
4. The refactor for screens to read tokens (about 3,200 typed-in hex values in `FlashFitsv2`).
5. The Xmas **app icon** is already in code with fixed dates (`hooks/useSeasonalAppIcon.ts`), not admin-controlled.
