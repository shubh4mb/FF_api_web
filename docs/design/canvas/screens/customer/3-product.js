(function (FF) {
  const { k: K, i: I, x: X } = FF;
  const S = (d) => FF.screen({ group: 'Product & stores', ...d });

  const gallery = () => `<div style="position:relative">${K.img(380, { r: 0, s: 110 })}<div class="row between" style="position:absolute;top:10px;left:12px;right:12px"><span class="round" data-go="back">${I('back', 17)}</span><span class="row g8">${K.round('heart')}${K.round('bag', 2, 'cart')}</span></div><span class="tagx" style="position:absolute;right:12px;bottom:12px;background:var(--surface);color:var(--ink)">1 / 4</span></div>`;
  const body = (state) => `<div class="p16 col g12">
    <div class="row between"><div><div class="h2">Urban Loom</div><div class="muted">Relaxed Oxford Shirt</div></div><div class="row g8">${K.tag('4.5', 'warnx', 'star')}${K.round('share')}</div></div>
    <div class="row g8 wrap"><span class="h1">${FF.inr(899)}</span><span class="strike">${FF.inr(1499)}</span>${K.tag('40% OFF')}${state ? '' : K.tag('Try & Buy', 'okx', 'flash')}</div>
    ${state === 'oos' ? `<div class="card row g10" style="background:var(--err-soft)">${I('info', 18)}<div class="grow"><div class="b">Currently Out of Stock</div><div class="xs t2">Check back later or save to your wishlist.</div></div></div>` : ''}
    ${FF.xmas() && !state ? `<div class="card row g10" style="border-style:dashed">${X('gift', 30)}<div class="grow"><div class="b">Gifting this? Try before you give</div><div class="xs muted">Wrong size? Hand it back at the door.</div></div></div>` : ''}
    <div class="card row g8">${I('tag', 17)}<div class="grow"><div class="b sm">Applicable Offers &amp; Coupons</div><div class="xs muted">${FF.pick('FREE100 · ₹100 off', 'XMAS100 · ₹100 off for Christmas')}</div></div>${I('fwd', 15)}</div>
    <div><div class="b mb8">Select size</div><div class="row g8">${['S', 'M', 'L', 'XL', 'XXL'].map((s, i) => `<span class="chip${i === 1 && !state ? ' on' : ''}">${s}</span>`).join('')}</div></div>
    <div><div class="b mb8">Colour</div><div class="row g8">${K.img(52, { w: 44, s: 18 })}${K.img(52, { w: 44, s: 18 })}</div></div>
    <div class="soft row g10" data-go="merchant">${I('store', 20)}<div class="grow"><div class="xs muted">Sold by</div><div class="b">Urban Loom</div></div>${I('fwd', 15)}</div>
    <div class="card">${K.li('doc', 'Product details', 'Cotton · relaxed fit')}${K.li('refresh', 'Returns', 'At the door during your trial')}</div>
    <div class="b">You may also like</div></div>${K.shelf(FF.p.slice(1, 4))}<div class="mb16"></div>`;

  S({ id: 'product', title: 'Product', src: ['app/(app)/product/[id].tsx'], purpose: 'Gallery, price, offers, size, colour, seller.', xmas: ['One gifting note under the price; photos are never decorated'],
    render: () => ({ body: gallery() + body(), footer: `<div class="footer-bar row g8"><div class="grow">${K.btn('Add to Cart', { v: 'sec', go: 'cart' })}</div><div class="grow">${K.btn('Try & Buy', { icon: 'flash', go: 'cart' })}</div></div>` }) });
  S({ id: 'product-oos', title: 'Product · out of stock', src: ['app/(app)/product/[id].tsx'], purpose: 'Sold out or store inactive: buying is blocked and says why.',
    render: () => ({ body: gallery() + body('oos'), footer: `<div class="footer-bar">${K.btn('Out of stock', { v: 'off' })}</div>` }) });

  S({ id: 'merchant', title: 'Store page', bare: true, src: ['app/(app)/merchant/[id].tsx'], purpose: 'One store: cover, rating, offers, filterable grid.', xmas: ['Lights over the cover'],
    render: () => `<div style="position:relative">${K.img(170, { r: 0, icon: 'store', s: 54 })}<div style="position:absolute;inset:0">${K.status()}<div class="row between pad"><span class="round" data-go="back">${I('back', 17)}</span><span class="row g8">${K.round('search', '', 'search')}${K.round('bag', 2, 'cart')}</span></div></div></div>${FF.xmas() ? FF.art.garland() : ''}<div class="p16 col g8"><div class="row between"><div class="h2">Urban Loom</div><span data-go="merchant-reviews">${K.tag('4.6 · 212', 'warnx', 'star')}</span></div><div class="sm muted">2.1 km · 30 min · Try &amp; Buy</div><div class="card row g8">${FF.xmas() ? X('bell', 22) : I('tag', 17)}<span class="grow b sm">${FF.pick('20% off at Urban Loom', 'Christmas: 20% off at Urban Loom')}</span>${K.tag('Auto', 'okx')}</div></div>${K.chips(['All', 'Shirts', 'Jeans', 'Jackets'])}<div class="row g8 pad mt12 mb8"><span class="chip">${I('sort', 13)}Sort</span><span class="chip">${I('filter', 13)}Filter</span></div>${K.grid(FF.p.slice(0, 4))}<div class="mb16"></div>` });

  S({ id: 'merchant-reviews', title: 'Store reviews', src: ['app/(app)/merchant/reviews.tsx'], purpose: 'Ratings and comments for a store.',
    render: () => `${K.appbar('Store Reviews')}<div class="p16 col g10">${[['Anu', '5', 'Fit was right and the rider waited while I tried.'], ['Ravi', '4', 'Good fabric. One size ran small.']].map(([n, r, t]) => `<div class="card col g6"><div class="row g8"><span class="round">${I('user', 15)}</span><b class="grow">${n}</b>${K.tag(r, 'warnx', 'star')}</div><div class="sm t2">${t}</div></div>`).join('')}</div>` });
})(window.FF);
