/* FF.i(name,size) line icons; FF.x(name,size) filled seasonal icons. Colours come from tokens. */
window.FF = window.FF || {};
(function (FF) {
  const P = {
    back:'M15 5l-7 7 7 7', fwd:'M9 5l7 7-7 7', down:'M6 9l6 6 6-6', up:'M6 15l6-6 6 6', close:'M6 6l12 12M18 6L6 18', check:'M5 13l4 4L19 7', plus:'M12 5v14M5 12h14', minus:'M5 12h14', arrow:'M5 12h14M13 6l6 6-6 6',
    search:'M11 4a7 7 0 1 0 0 14a7 7 0 0 0 0-14zM20 20l-4-4', pin:'M12 21s-7-5.700-7-11a7 7 0 0 1 14 0c0 5.300-7 11-7 11zM12 12.500a2.500 2.500 0 1 0 0-5a2.500 2.500 0 0 0 0 5z',
    heart:'M12 20s-8-4.800-8-11a4.500 4.500 0 0 1 8-2.800a4.500 4.500 0 0 1 8 2.800c0 6.200-8 11-8 11z', bag:'M6 8h12l1 13H5zM9 8V6a3 3 0 0 1 6 0v2', menu:'M4 7h16M4 12h16M4 17h16',
    flash:'M13 2L4 14h6l-1 8 9-12h-6z', compass:'M12 3a9 9 0 1 0 0 18a9 9 0 0 0 0-18zM15.500 8.500l-2 5-5 2 2-5z', grid:'M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z', store:'M4 9l1-5h14l1 5M5 9v11h14V9M9 20v-6h6v6',
    star:'M12 3l2.700 5.600 6.100.900-4.400 4.300 1 6.100-5.400-2.900-5.400 2.900 1-6.100L3.200 9.500l6.100-.900z', share:'M18 8a3 3 0 1 0 0-6a3 3 0 0 0 0 6zM6 15a3 3 0 1 0 0-6a3 3 0 0 0 0 6zM18 22a3 3 0 1 0 0-6a3 3 0 0 0 0 6zM8.600 13.500l6.800 4M15.400 6.500l-6.800 4',
    tag:'M3 12V4h8l10 10-8 8zM7.500 8.500h.010', ticket:'M3 7h18v3a2 2 0 0 0 0 4v3H3v-3a2 2 0 0 0 0-4zM14 7v10', gift:'M4 11h16v10H4zM3 7h18v4H3zM12 7v14M12 7c-2-5-7-4-5-1M12 7c2-5 7-4 5-1',
    clock:'M12 3a9 9 0 1 0 0 18a9 9 0 0 0 0-18zM12 7v5l3 2', truck:'M3 6h11v10H3zM14 9h4l3 4v3h-7M7 19a2 2 0 1 0 0-4a2 2 0 0 0 0 4zM17 19a2 2 0 1 0 0-4a2 2 0 0 0 0 4z', bike:'M6 18a3 3 0 1 0 0-6a3 3 0 0 0 0 6zM18 18a3 3 0 1 0 0-6a3 3 0 0 0 0 6zM6 15l4-6h5l3 6M10 9l3 6',
    info:'M12 3a9 9 0 1 0 0 18a9 9 0 0 0 0-18zM12 11v6M12 7.500h.010', alert:'M12 3l10 18H2zM12 10v5M12 18h.010', shield:'M12 3l8 3v6c0 5-3.500 8-8 9-4.500-1-8-4-8-9V6zM8.500 12l2.500 2.500 4.500-5', user:'M12 12a4 4 0 1 0 0-8a4 4 0 0 0 0 8zM4 21a8 8 0 0 1 16 0',
    phone:'M6 3h4l2 5-3 2a12 12 0 0 0 5 5l2-3 5 2v4a2 2 0 0 1-2 2A17 17 0 0 1 4 5a2 2 0 0 1 2-2z', mail:'M3 6h18v12H3zM3 7l9 7 9-7', lock:'M6 11h12v10H6zM8 11V8a4 4 0 0 1 8 0v3', camera:'M4 8h4l2-3h4l2 3h4v11H4zM12 17a3.500 3.500 0 1 0 0-7a3.500 3.500 0 0 0 0 7z',
    copy:'M9 9h11v11H9zM5 15H4V4h11v1', card:'M3 6h18v12H3zM3 10h18', cash:'M3 7h18v10H3zM12 15a3 3 0 1 0 0-6a3 3 0 0 0 0 6z', box:'M4 8l8-4 8 4v9l-8 4-8-4zM4 8l8 4 8-4M12 12v9', help:'M12 3a9 9 0 1 0 0 18a9 9 0 0 0 0-18zM9.500 9.500a2.500 2.500 0 1 1 3.500 2.300c-.700.300-1 1-1 1.700M12 17h.010',
    filter:'M4 6h16M7 12h10M10 18h4', sort:'M7 4v16M7 20l-3-3M7 4l3 3M17 4v16M17 4l-3 3M17 20l3-3', navigate:'M20 4L4 11l7 2 2 7z', trash:'M5 7h14M9 7V4h6v3M7 7l1 14h8l1-14', chat:'M4 5h16v11H9l-5 4z', calendar:'M4 6h16v15H4zM4 10h16M8 3v5M16 3v5', shirt:'M8 3L3 7l2 4 3-1v11h8V10l3 1 2-4-5-4a4 4 0 0 1-8 0z',
    sparkle:'M12 3l2 6 6 2-6 2-2 6-2-6-6-2 6-2zM19 3v4M17 5h4', refresh:'M20 11a8 8 0 1 0-2 6M20 5v6h-6', logout:'M10 4H5v16h5M14 8l4 4-4 4M18 12H9', doc:'M6 3h9l4 4v14H6zM9 11h7M9 15h7',
    hanger:'M12 8V7a2 2 0 1 0-2-2M12 8l9 7a1.500 1.500 0 0 1-1 2.600H4A1.500 1.500 0 0 1 3 15z',
  };
  FF.ICON_NAMES = Object.keys(P);
  FF.i = (n, s = 18, fill) => `<svg class="ic" width="${s}" height="${s}" viewBox="0 0 24 24" fill="${fill ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${P[n] || P.info}"/></svg>`;

  const v = (t) => `var(--${t})`;
  const X = {
    snowflake: `<g stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M12 2v20M3.3 7l17.4 10M20.7 7L3.3 17M12 5l-2.2-2M12 5l2.2-2M12 19l-2.2 2M12 19l2.2 2M6 8.600l-2.9.4M6 8.600l-1-2.7M18 15.4l2.9-.4M18 15.4l1 2.7M18 8.600l2.9.4M18 8.600l1-2.7M6 15.400l-2.9-.4M6 15.400l-1 2.7"/></g>`,
    santaHat: `<path d="M4 17C6 8 11 3 17 5c2 .7 3 2.500 3.300 5-2-1.600-3.600-1-3.900 1.200L18 17z" fill="${v('deco-berry')}"/><rect x="2.500" y="16" width="18" height="5" rx="2.500" fill="${v('deco-snow')}" stroke="${v('line-2')}" stroke-width=".6"/><circle cx="20.500" cy="11" r="2.600" fill="${v('deco-snow')}" stroke="${v('line-2')}" stroke-width=".6"/>`,
    gift: `<rect x="3.500" y="10" width="17" height="11" rx="1.5" fill="${v('deco-berry')}"/><rect x="2.500" y="7" width="19" height="4" rx="1.2" fill="${v('deco-berry')}"/><path d="M10.800 7h2.4v14h-2.4z" fill="${v('deco-gold')}"/><path d="M12 7C9 1.500 4.500 4 8 7zM12 7c3-5.500 7.500-3 4 0z" fill="${v('deco-gold')}"/>`,
    bauble: `<path d="M12 2v3" stroke="${v('deco-wire')}" stroke-width="1.5"/><rect x="9.800" y="4.500" width="4.400" height="3" rx=".8" fill="${v('deco-gold')}"/><circle cx="12" cy="14.500" r="7.500" fill="${v('deco-berry')}"/><path d="M8 12.500a5 5 0 0 1 3-3" stroke="${v('deco-snow')}" stroke-width="1.4" stroke-linecap="round" fill="none" opacity=".8"/>`,
    tree: `<path d="M12 2l6 8h-3l5 7h-6v4h-4v-4H4l5-7H6z" fill="${v('deco-pine')}"/><circle cx="10" cy="12" r="1.1" fill="${v('deco-gold')}"/><circle cx="14" cy="15" r="1.1" fill="${v('deco-berry')}"/>`,
    candy: `<path d="M9 21V8a4.500 4.500 0 0 1 9 0v1.500" fill="none" stroke="${v('deco-snow')}" stroke-width="4" stroke-linecap="round"/><path d="M9 21V8a4.500 4.500 0 0 1 9 0v1.500" fill="none" stroke="${v('deco-berry')}" stroke-width="4" stroke-dasharray="3 3.500"/>`,
    star: `<path d="M12 2l2.900 6.200 6.600.800-4.900 4.700 1.300 6.800L12 17.100l-5.900 3.400 1.300-6.800L2.500 9l6.600-.8z" fill="${v('deco-gold')}"/>`,
    bell: `<path d="M12 3a6 6 0 0 1 6 6c0 6 2 7 2 8H4c0-1 2-2 2-8a6 6 0 0 1 6-6z" fill="${v('deco-gold')}"/><circle cx="12" cy="19.500" r="2.200" fill="${v('deco-berry')}"/>`,
    stocking: `<path d="M8 4h8v9l-6 7a4 4 0 0 1-5.500-5.800L8 11z" fill="${v('deco-berry')}"/><rect x="7" y="2.500" width="10" height="4.500" rx="1.2" fill="${v('deco-snow')}" stroke="${v('line-2')}" stroke-width=".6"/>`,
    hangerBauble: `<path d="M12 7V5.500a2 2 0 1 0-2-2" fill="none" stroke="${v('deco-wire')}" stroke-width="1.5" stroke-linecap="round"/><path d="M12 7l8 6.500H4z" fill="none" stroke="${v('deco-wire')}" stroke-width="1.5" stroke-linejoin="round"/><circle cx="12" cy="17.500" r="4.500" fill="currentColor"/>`,
    sleigh: `<path d="M4 8h2c0 4 3 6 7 6h6V9h2v5a3 3 0 0 1-3 3H8a5 5 0 0 1-5-5z" fill="${v('deco-berry')}"/><path d="M5 21h13a3.500 3.500 0 0 0 3.500-3M9 17v4M16 17v4" fill="none" stroke="${v('deco-gold')}" stroke-width="1.6" stroke-linecap="round"/><rect x="11" y="9" width="6" height="5" rx=".8" fill="${v('deco-pine')}"/>`,
  };
  FF.XMAS_NAMES = Object.keys(X);
  FF.x = (n, s = 22) => `<svg class="ic" width="${s}" height="${s}" viewBox="0 0 24 24" aria-hidden="true">${X[n] || ''}</svg>`;

  /* ---- seasonal artwork (the hanger is the motif) ---- */
  const hanger = (cx, y, w, col) => `<path d="M${cx} ${y}v-5a3.500 3.500 0 1 0-3.500-3.500" fill="none" stroke="${col}" stroke-width="3" stroke-linecap="round"/><path d="M${cx} ${y}l${w / 2} ${w * 0.2}q4 3-2 5H${cx - w / 2 + 2}q-6-2-2-5z" fill="none" stroke="${col}" stroke-width="4" stroke-linejoin="round"/>`;
  FF.art = {
    /* A Christmas tree stacked from hangers, trimmed with baubles, star on top. */
    hangerTree: (w = 150) => `<svg width="${w}" height="${w * 1.2}" viewBox="0 0 150 180" aria-hidden="true">
      ${[[75, 34, 44], [75, 62, 72], [75, 92, 100], [75, 124, 130]].map(([x, y, s], i) => hanger(x, y, s, v(i % 2 ? 'deco-pine-2' : 'deco-pine'))).join('')}
      <rect x="69" y="152" width="12" height="16" rx="2" fill="${v('deco-gold')}"/>
      ${[[56, 47, 'deco-berry'], [96, 50, 'deco-gold'], [45, 80, 'deco-gold'], [80, 83, 'deco-berry'], [108, 82, 'brand-electric'], [30, 114, 'deco-berry'], [66, 118, 'brand-electric'], [100, 115, 'deco-gold'], [20, 151, 'deco-gold'], [52, 153, 'deco-berry'], [103, 151, 'deco-berry'], [130, 150, 'brand-electric']].map(([x, y, c]) => `<circle cx="${x}" cy="${y}" r="5.500" fill="${v(c)}"/>`).join('')}
      <g transform="translate(63 0) scale(1)">${X.star}</g></svg>`,
    /* String lights where each lamp hangs from a tiny hanger hook. */
    garland: (n = 9) => `<svg class="garland" viewBox="0 0 360 34" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
      <path d="M0 5H360" fill="none" stroke="${v('deco-wire')}" stroke-width="1.4"/>
      ${Array.from({ length: n }, (_, i) => { const x = 20 + i * (320 / (n - 1)); const y = 5; const drop = [0, 4, 1][i % 3]; const c = ['deco-gold', 'deco-berry', 'brand-electric'][i % 3];
        return `<path d="M${x} ${y}v${4 + drop}a2 2 0 1 0 2 2" fill="none" stroke="${v('deco-wire')}" stroke-width="1.1"/><circle cx="${x}" cy="${y + 13 + drop}" r="4.200" fill="${v(c)}"/>`; }).join('')}</svg>`,
    /* Snow settled on a bottom edge. */
    snowcap: () => `<svg class="snowcap" viewBox="0 0 360 16" preserveAspectRatio="none" aria-hidden="true"><path d="M0 16V7c18-7 34 5 55 2s32-9 54-3 38 6 62-1 40 2 62 4 36-8 58-6 40 8 69 2v11z" fill="${v('bg')}"/></svg>`,
    flakes: () => `<div class="flakes" aria-hidden="true">${[[6, 14, 12], [22, 46, 8], [44, 8, 9], [63, 52, 13], [78, 18, 8], [90, 40, 11], [35, 70, 7]].map(([l, t, s]) => `<span style="left:${l}%;top:${t}%">${FF.x('snowflake', s)}</span>`).join('')}</div>`,
    /* Rider on a scooter with a wrapped parcel. */
    giftRider: (w = 150) => `<svg width="${w}" height="${w * 0.69}" viewBox="0 -11 150 104" aria-hidden="true">
      <g transform="translate(14 18) scale(1.7)">${X.gift}</g>
      <path d="M40 66h52l10-30h14M92 66l-6-18H64" fill="none" stroke="${v('ink-matte')}" stroke-width="6" stroke-linecap="round" stroke-linejoin="round"/>
      <circle cx="42" cy="74" r="13" fill="none" stroke="${v('ink-matte')}" stroke-width="6"/><circle cx="116" cy="74" r="13" fill="none" stroke="${v('ink-matte')}" stroke-width="6"/>
      <circle cx="82" cy="20" r="9" fill="${v('brand')}"/><path d="M82 30l-8 20h16" fill="none" stroke="${v('brand')}" stroke-width="9" stroke-linecap="round" stroke-linejoin="round"/>
      <g transform="translate(70 -9) scale(1.05)">${X.santaHat}</g></svg>`,
  };
})(window.FF);
