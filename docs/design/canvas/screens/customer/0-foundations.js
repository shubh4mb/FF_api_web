(function (FF) {
  const { k: K, i: I, x: X } = FF;
  const board = (d) => FF.screen({ group: 'Foundations', board: true, ...d });
  const h = (t, s = '') => `<div class="h2 mb8">${t}</div>${s ? `<p class="muted sm mb16">${s}</p>` : ''}`;
  const sw = (names) => `<div class="swatch mb16">${names.map((n) => `<div class="sw"><i style="background:var(--${n})"></i><div><b>--${n}</b></div></div>`).join('')}</div>`;

  board({ id: 'board-tokens', title: 'Color tokens', purpose: 'Every colour the screens use. Switch the theme to see what a season overrides. Defined only in canvas/src/tokens.css.',
    render: () => h('Brand', 'Default values come from FlashFitsv2/constants/theme.ts.') + sw(['brand', 'brand-2', 'brand-electric', 'brand-dark', 'brand-deep', 'brand-soft', 'brand-soft-line', 'on-brand']) +
      h('Neutrals and text') + sw(['ink', 'ink-matte', 'text-2', 'muted', 'faint', 'bg', 'surface', 'surface-2', 'line', 'line-2']) +
      h('Status') + sw(['ok', 'ok-bright', 'ok-soft', 'warn', 'warn-soft', 'err', 'err-soft']) +
      h('Season-controlled roles', 'A season restyles these, not the brand or status colours.') + sw(['header-top', 'header-mid', 'header-ink', 'cta', 'on-cta', 'cta-2', 'accent', 'accent-soft', 'strip-bg', 'strip-spark', 'hero-a', 'hero-b', 'nav-main']) +
      h('Season artwork') + sw(['deco-pine', 'deco-pine-2', 'deco-berry', 'deco-gold', 'deco-snow', 'deco-wire']) +
      '<p class="sm muted">The default --muted is slightly darker than the app’s muted grey (64748B) so small text passes contrast on tinted backgrounds.</p>' });

  board({ id: 'board-type', title: 'Type and components', purpose: 'Manrope, the sizes the app uses, and the shared building blocks.',
    render: () => h('Type · Manrope') + `<div class="col g8 mb16"><div class="h1">Screen title 22 / 800</div><div class="h2">Section 17 / 800</div><div class="h3">Card title 15 / 800</div><div>Body 13 / 400</div><div class="sm muted">Supporting 12</div><div class="xs up muted">Overline 11</div></div>` +
      h('Buttons') + `<div class="row g10 wrap mb16">${K.btn('Primary', { block: false })}${K.btn('Brand', { v: 'brand', block: false })}${K.btn('Secondary', { v: 'sec', block: false })}${K.btn('Destructive', { v: 'danger', block: false })}${K.btn('Disabled', { v: 'off', block: false })}</div>` +
      h('Chips and badges') + `<div class="row g8 wrap mb16"><span class="chip on">Selected</span><span class="chip">Chip</span>${K.tag('40% OFF')}${K.tag('Try & Buy', 'okx', 'flash')}${K.tag('Low stock', 'warnx')}${K.tag('Out of stock', 'errx')}${K.tag('Courier', 'brandx', 'truck')}</div>` +
      h('Product card') + `<div style="width:180px">${K.product(FF.p[0])}</div>` });

  board({ id: 'board-icons', title: 'Icons', purpose: 'Line icons stand in for the app’s Ionicons. The Christmas set is new artwork drawn for FlashFits.',
    render: () => h('Interface icons') + `<div class="tiles mb16">${FF.ICON_NAMES.map((n) => `<div class="tile">${I(n, 24)}${n}</div>`).join('')}</div>` +
      h('Christmas icons', 'SVG, coloured by --deco tokens, so they follow the theme.') + `<div class="tiles">${FF.XMAS_NAMES.map((n) => `<div class="tile" style="color:var(--accent)">${X(n, 40)}<span>${n}</span></div>`).join('')}</div>` });

  board({ id: 'board-assets', title: 'Christmas artwork and app icon', purpose: 'Illustrations and icon art for the season. The motif is the FlashFits hanger.',
    render: () => h('Hanger tree', 'Hero, empty states, splash.') + `<div class="row g16 wrap mb16"><div class="tile" style="width:200px;height:230px">${FF.art.hangerTree(150)}</div><div class="tile" style="width:230px;height:230px">${FF.art.giftRider(190)}<span>Gift rider: order tracking</span></div></div>` +
      h('Hook-hung lights', 'Sits under the header’s location row.') + `<div class="card mb16" style="background:var(--header-top)">${FF.art.garland()}</div>` +
      h('Header snow edge') + `<div class="mb16" style="position:relative;height:60px;background:var(--hero-a);border-radius:12px;overflow:hidden">${FF.art.snowcap()}</div>` +
      h('App icon', 'Left: current. Right: the Xmas icon already bundled in app 1.1.4, switched by date in useSeasonalAppIcon.ts (11 Dec 00:00 IST to 1 Jan). It is shipped code, not a proposal.') +
      `<div class="row g16"><img src="${FF.assets.icon}" width="120" style="border-radius:26px" alt="Current app icon"><img src="${FF.assets.xmasIcon}" width="120" style="border-radius:26px" alt="Xmas app icon"></div>` });

  board({ id: 'board-season', title: 'Christmas plan', purpose: 'What changes, what stays, and what is still undecided.',
    render: () => h('Two directions') + `<div class="col g8 mb16"><div class="card"><b>Evergreen</b><div class="sm t2">Deep pine header, cranberry actions, warm gold lights. Reads as Christmas at a glance; furthest from the everyday brand.</div></div><div class="card"><b>Frost</b><div class="sm t2">Icy cyan header, midnight actions, red accents. Stays recognisably FlashFits and matches the bundled Xmas icon.</div></div></div>` +
      h('Changes') + '<ul class="sm" style="padding-left:18px;margin-bottom:16px"><li>Header: lights, gift search prompt, a Gifts category</li><li>Promo strip, home hero, section markers, gift ribbons on picks</li><li>Santa hat on the Try &amp; Buy tab</li><li>Splash, login, empty states, order-success and tracking artwork</li></ul>' +
      h('Stays the same') + '<ul class="sm" style="padding-left:18px;margin-bottom:16px"><li>Prices, bills, OTP codes, errors and status colours: no decoration</li><li>Layout and navigation, so nothing has to be relearned</li><li>Product photos are never covered by snow or art</li></ul>' +
      h('Not decided yet (at build time)') + '<ul class="sm" style="padding-left:18px"><li>Which direction</li><li>How the season starts and ends: admin dates, with the default theme after expiry</li><li>How much ships as server data and how much needs a new app update</li><li>The refactor needed so screens read tokens instead of typed-in colours</li></ul>' });
})(window.FF);
