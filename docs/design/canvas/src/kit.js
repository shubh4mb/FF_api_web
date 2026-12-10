/* Component helpers. Every one returns an HTML string. FF.s(theme) = is a seasonal theme. */
(function (FF) {
  const I = FF.i;
  const K = (FF.k = {});
  let theme = 'default';
  FF.setTheme = (t) => { theme = t; };
  FF.xmas = () => theme !== 'default';
  FF.pick = (normal, seasonal) => (FF.xmas() ? seasonal : normal);
  FF.inr = (n) => '₹' + Number(n).toLocaleString('en-IN');

  K.status = () => `<div class="status"><span>9:41</span><i></i></div>`;
  K.appbar = (title, { sub, right = '', back = true } = {}) => `<div class="appbar">${back ? `<span class="round" data-go="back">${I('back', 18)}</span>` : ''}<div class="grow"><div class="h3 nowrap">${title}</div>${sub ? `<div class="xs muted nowrap">${sub}</div>` : ''}</div>${right}</div>`;
  K.round = (icon, badge, go) => `<span class="round"${go ? ` data-go="${go}"` : ''}>${I(icon, 17)}${badge ? `<span class="dot">${badge}</span>` : ''}</span>`;
  K.btn = (label, { v = '', icon, go, block = true } = {}) => `<div class="btn ${v}"${go ? ` data-go="${go}"` : ''}${block ? '' : ' style="display:inline-flex"'}>${icon ? I(icon, 16) : ''}${label}</div>`;
  K.chips = (items, on = 0) => `<div class="hscroll">${items.map((t, i) => `<span class="chip${i === on ? ' on' : ''}">${t}</span>`).join('')}</div>`;
  K.tag = (t, v = '', icon) => `<span class="tagx ${v}">${icon ? I(icon, 11) : ''}${t}</span>`;
  K.img = (h, { w, r = 12, icon = 'shirt', s = 34 } = {}) => `<div class="ph-img" style="height:${h}px;${w ? `width:${w}px;flex:none;` : ''}border-radius:${r}px">${I(icon, s)}</div>`;
  K.sec = (title, { sub, action = 'View All', go, deco = 'snowflake' } = {}) => `<div class="sechead"><div class="grow"><h3>${FF.xmas() ? `<span class="acc">${FF.x(deco, 15)}</span>` : ''}${title}</h3>${sub ? `<div class="xs muted">${sub}</div>` : ''}</div>${action ? `<span class="sm b nowrap" style="flex:none"${go ? ` data-go="${go}"` : ''}>${action}</span>` : ''}</div>`;
  K.product = (p, { w, ribbon } = {}) => `<div class="pcard" data-go="product"${w ? ` style="width:${w}px"` : ''}><div class="ph-img">${I(p.icon || 'shirt', 40)}</div><span class="heart">${I('heart', 15)}</span>${ribbon || (FF.xmas() && p.gift) ? `<span class="rib">${FF.xmas() ? FF.x('gift', 11) : ''}${ribbon || 'Gift pick'}</span>` : ''}<div class="d"><div class="sm b nowrap">${p.name}</div><div class="row g6 mt4 wrap"><span class="xb">${FF.inr(p.price)}</span><span class="xs strike">${FF.inr(p.mrp)}</span>${K.tag(p.off + '% OFF')}</div></div></div>`;
  K.grid = (list) => `<div class="grid2">${list.map((p) => K.product(p)).join('')}</div>`;
  K.shelf = (list) => `<div class="hscroll">${list.map((p) => K.product(p, { w: 148 })).join('')}</div>`;
  K.li = (icon, title, sub, { right = I('fwd', 16), go } = {}) => `<div class="li"${go ? ` data-go="${go}"` : ''}><span class="lead">${I(icon, 17)}</span><div class="grow"><div class="b nowrap">${title}</div>${sub ? `<div class="xs muted nowrap">${sub}</div>` : ''}</div>${right}</div>`;
  K.kv = (k, v, cls = '') => `<div class="kv ${cls}"><span>${k}</span><span>${v}</span></div>`;
  K.field = (label, value) => `<div class="field${value ? ' val' : ''}">${value || label}</div>`;
  K.otp = (code) => `<div class="otp">${code.split('').map((d) => `<span>${d.trim()}</span>`).join('')}</div>`;
  K.steps = (labels, done) => `<div class="steps">${labels.map((l, i) => `<div class="${i < done ? 'done' : ''}"><i>${i < done ? I('check', 12) : ''}</i>${l}</div>`).join('')}</div>`;
  K.sheet = (body, { mid } = {}) => `<div class="sheetwrap${mid ? ' mid' : ''}"><div class="sheet">${mid ? '' : '<div class="handle"></div>'}${body}</div></div>`;
  K.empty = (icon, title, body, cta, go, seasonalArt) => `<div class="empty">${FF.xmas() ? FF.art[seasonalArt || 'hangerTree'](110) : `<span class="muted">${I(icon, 52)}</span>`}<div class="h2">${title}</div><div class="muted sm">${body}</div>${cta ? `<div class="mt8">${K.btn(cta, { go, block: false })}</div>` : ''}</div>`;
  K.nav = (active) => `<div class="nav">${[['explore', 'compass', 'Explore'], ['wishlist', 'heart', 'Wishlist'], ['home', 'flash', 'Try & Buy'], ['stores', 'store', 'Stores'], ['categories', 'grid', 'Categories']].map(([id, ic, l]) => `<span class="${id === active ? 'on ' : ''}${id === 'home' ? 'main' : ''}" data-go="${id}">${id === 'home' && FF.xmas() ? `<b class="hat">${FF.x('santaHat', 32)}</b>` : ''}${I(ic, id === 'home' ? 22 : 20, id === active && id === 'home')}${l}</span>`).join('')}</div>`;

  /* The shared home header (MainHeader.tsx). */
  K.header = ({ cats = true } = {}) => `<div class="hdr">${K.status()}
    <div class="row between pad g8"><div class="loc grow"><div class="row g4 xb">${I('pin', 14)}FlashFits Delivery ${I('down', 13)}</div><div class="xs nowrap">Home · 12 Garden Road, Kochi</div></div>
      <span class="ib">${I('heart', 17)}</span><span class="ib" data-go="cart">${I('bag', 17)}<span class="dot">2</span></span><span class="ib" data-go="profile">${I('menu', 17)}</span></div>
    ${FF.xmas() ? FF.art.garland() : ''}
    <div class="searchbar" data-go="search"${FF.xmas() ? ' style="margin-top:0"' : ''}>${I('search', 17)}<span class="grow">${FF.pick('Try at your Home!', 'Find a gift they can try')}</span>${FF.xmas() ? FF.x('gift', 18) : ''}</div>
    <div class="seg"><span class="on">MEN</span><span>WOMEN</span><span>KIDS</span></div>
    ${cats ? `<div class="hscroll mt12">${['T-Shirts', 'Shirts', 'Jeans', 'Dresses', 'Footwear', 'Jackets'].map((c, i) => `<div class="cat"><div class="ph-img">${FF.xmas() && i === 0 ? FF.x('gift', 28) : I('shirt', 24)}</div>${FF.xmas() && i === 0 ? 'Gifts' : c}</div>`).join('')}</div>` : ''}
  </div>`;
  /* Scrolling promo strip (SlimFreeDeliveryBanner.tsx). */
  K.strip = () => FF.xmas()
    ? `<div class="strip">${FF.x('bauble', 16)}<b>CHRISTMAS</b> Free delivery on gifts <em>till 25 Dec</em> <b>✦</b> Try at home before you gift</div>`
    : `<div class="strip">${I('flash', 13, true)}<b>OFFER</b> 2 Free Deliveries on your first 2 orders! <em>Auto-applied</em> <b>◆</b> Refer a friend</div>`;
})(window.FF);
