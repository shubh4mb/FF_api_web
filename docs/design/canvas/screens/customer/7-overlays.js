(function (FF) {
  const { k: K, i: I, x: X } = FF;
  const S = (d) => FF.screen({ group: 'Overlays & states', ...d });
  const behind = () => K.header() + K.strip() + K.sec('Trending Now') + K.shelf(FF.p);
  S({ id: 'active-order', title: 'Active order + update banner', header: true, nav: 'home', src: ['components/common/ActiveOrderBanner.tsx', 'components/common/OtaUpdateBanner.tsx'], purpose: 'Floating order status and the over-the-air “update ready” notice.', xmas: ['Gift icon on the order card'],
    render: () => ({ body: behind(), over: `<div class="col g8" style="position:absolute;left:12px;right:12px;bottom:88px;z-index:20"><div class="card row g10" style="box-shadow:var(--shadow)">${I('sparkle', 18)}<div class="grow"><div class="b sm">App update ready</div><div class="xs muted">Refresh now for the latest fixes</div></div><span class="btn s">Refresh</span></div><div class="card row g10" data-go="tracking" style="box-shadow:var(--shadow)">${FF.xmas() ? X('gift', 30) : I('box', 24)}<div class="grow"><div class="b sm">Order FF-1042 on the way</div><div class="xs muted">Arrives in 18 min</div></div><span class="btn s">Track Order</span></div></div>` }) });

  S({ id: 'promo-modal', title: 'Promo details', header: true, nav: 'home', src: ['components/common/SlimFreeDeliveryBanner.tsx'], purpose: 'Opened by tapping the promo strip.', xmas: ['Gift art'],
    render: () => ({ body: behind(), over: K.sheet(`<div class="col g10 tc"><div class="center">${FF.xmas() ? X('gift', 76) : `<span class="acc">${I('gift', 60)}</span>`}</div><div class="h2">${FF.pick('2 Free Deliveries', 'Free gift delivery')}</div><div class="sm muted">Auto-applied at checkout. No code needed.</div>${K.btn('Refer &amp; Earn More', { v: 'sec', go: 'refer' })}${K.btn('Got it, Thanks!', { go: 'back' })}</div>`, { mid: true }) }) });

  S({ id: 'app-update', title: 'Store update prompt', header: true, nav: 'home', src: ['components/modals/AppUpdateModal.tsx'], purpose: 'A new version is in the store.',
    render: () => ({ body: behind(), over: K.sheet(`<div class="col g10 tc"><div class="center"><span class="acc">${I('sparkle', 48)}</span></div><div class="h2">Update available</div><div class="row g8 center">${K.tag('Current 1.1.3', 'warnx')}${I('arrow', 14)}${K.tag('Latest 1.1.4', 'okx')}</div><div class="soft" style="text-align:left"><div class="xs up muted">What’s new</div><div class="sm">Performance and stability fixes.</div></div>${K.btn('Update to Latest')}${K.btn('Later', { v: 'sec', go: 'back' })}</div>`, { mid: true }) }) });

  S({ id: 'rate-app', title: 'Rate the app', src: ['components/modals/RateAppModal.tsx'], purpose: 'Ask for a store rating, no gating.',
    render: () => ({ body: K.appbar('Profile'), over: K.sheet(`<div class="col g10 tc"><div class="h2">Enjoying FlashFits?</div><div class="row g6 center warn">${[1, 2, 3, 4, 5].map(() => I('star', 30, true)).join('')}</div>${K.btn('Rate on the store', { icon: 'arrow' })}<div class="sm b acc">Need help? Contact Support</div><div class="sm muted" data-go="back">Maybe Later</div></div>`, { mid: true }) }) });

  S({ id: 'states-loading', title: 'Loading skeleton', header: true, nav: 'home', src: ['components/common/Skeleton.tsx', 'components/common/Loader.tsx'], purpose: 'Placeholder while home loads.', xmas: ['Header keeps its lights; skeletons stay neutral'],
    render: () => K.header({ cats: false }) + `<div class="pad col g12 mt12"><div class="sk" style="height:150px"></div><div class="row g10">${[1, 2, 3, 4].map(() => '<div class="sk" style="width:62px;height:62px"></div>').join('')}</div><div class="grid2" style="padding:0">${[1, 2].map(() => '<div><div class="sk" style="height:150px"></div><div class="sk mt8" style="height:12px"></div></div>').join('')}</div></div>` });

  S({ id: 'states-error', title: 'Couldn’t load', nav: 'home', src: ['components/common/GlobalAlert.tsx'], purpose: 'Proposed: a failed load must not look like an empty list.', xmas: ['No decoration on errors'],
    notes: ['PROPOSAL, not built in the app. Same gap as merchant web (ui-fixes-2026-11.md UI-14).'],
    render: () => `${K.appbar('My Orders')}<div class="empty"><span class="err">${I('alert', 52)}</span><div class="h2">Couldn’t load your orders</div><div class="muted sm">Check your connection. Your orders are safe.</div>${K.btn('Try again', { block: false, icon: 'refresh' })}</div>` });

  S({ id: 'states-kids', title: 'Kids · coming soon', header: true, nav: 'home', src: ['components/sections/KidsComingSoonSection.tsx', 'components/sections/TryOfflineSection.tsx'], purpose: 'Section not yet available.', xmas: ['Hanger tree'],
    render: () => K.header({ cats: false }).replace('<span class="on">MEN</span><span>WOMEN</span><span>KIDS</span>', '<span>MEN</span><span>WOMEN</span><span class="on">KIDS</span>') + K.empty('hanger', 'Kids is coming soon', 'We are bringing little fits to your door.', 'Browse Men', 'home') });
})(window.FF);
