/* Workspace: screen registry, sidebar, preview, compare, gallery, inspector, audit. */
(function (FF) {
  FF.screens = [];
  FF.screen = (d) => FF.screens.push(d);
  FF.APPS = [
    { id: 'customer', title: 'Customer app', groups: ['Foundations', 'Entry', 'Home & discovery', 'Product & stores', 'Cart & checkout', 'Orders', 'Account', 'Overlays & states'] },
    { id: 'merchant', title: 'Merchant web', later: true }, { id: 'rider', title: 'Delivery partner app', later: true }, { id: 'admin', title: 'Admin panel', later: true },
  ];
  const THEMES = { default: 'Default', evergreen: 'Christmas · Evergreen', frost: 'Christmas · Frost', spruce: 'Christmas · Spruce' };
  const DEV = { compact: [360, 760], large: [412, 892] };
  const ui = { id: 'home', theme: 'default', device: 'compact', mode: 'screen', history: [] };
  const $ = (s) => document.querySelector(s);
  const get = (id) => FF.screens.find((s) => s.id === id);

  function phone(def, theme) {
    FF.setTheme(theme);
    let o;
    try { o = def.render(); } catch (e) { console.error(def.id, e); o = `<div class="pad mt24 err">Render error: ${e.message}</div>`; FF.renderErrors = (FF.renderErrors || []).concat(def.id + ': ' + e.message); }
    if (typeof o === 'string') o = { body: o };
    if (def.board) return `<div class="board"><div class="ph" data-theme="${theme}">${o.body}</div></div>`;
    const [w, h] = DEV[ui.device];
    const status = def.header || def.bare ? '' : FF.k.status();
    return `<div class="device"><div class="ph" data-theme="${theme}" data-screen="${def.id}" style="--pw:${w}px;--phh:${h}px">${status}<div class="body">${o.body}</div>${o.footer || ''}${def.nav ? FF.k.nav(def.nav) : ''}<div class="gesture"><i></i></div>${o.over || ''}</div></div>`;
  }
  const fig = (def, theme, label) => `<figure data-id="${def.id}">${phone(def, theme)}<figcaption>${label}</figcaption></figure>`;

  function render() {
    const def = get(ui.id) || FF.screens[0]; ui.id = def.id;
    const stage = $('main.stage');
    if (ui.mode === 'gallery') {
      const theme = ui.theme === 'compare' ? 'evergreen' : ui.theme;
      const [w, h] = DEV[ui.device];
      stage.innerHTML = FF.screens.filter((s) => s.group === def.group && !s.board).map((s) => `<figure data-id="${s.id}"><div class="scale" style="--gw:${w + 18}px;--gh:${h + 18}px">${phone(s, theme)}</div><figcaption>${s.title}</figcaption></figure>`).join('') || fig(def, theme, def.title);
    } else if (ui.theme === 'compare') {
      stage.innerHTML = Object.entries(THEMES).map(([t, l]) => fig(def, t, l)).join('');
    } else stage.innerHTML = fig(def, ui.theme, `${def.title} · ${THEMES[ui.theme]}`);
    document.querySelectorAll('nav.side a').forEach((a) => a.classList.toggle('on', a.dataset.id === ui.id));
    document.querySelectorAll('[data-ui]').forEach((b) => { const [k, v] = b.dataset.ui.split(':'); b.classList.toggle('on', ui[k] === v); });
    $('aside.insp').innerHTML = `<h2>${def.title}</h2><p>${def.purpose || ''}</p>` +
      (def.src ? `<h5>App source</h5>${def.src.map((f) => `<code>${f}</code>`).join('<br>')}` : '') +
      (def.xmas ? `<h5>Christmas changes</h5><ul>${def.xmas.map((x) => `<li>${x}</li>`).join('')}</ul>` : (def.board ? '' : '<h5>Christmas changes</h5><p>Colour tokens only.</p>')) +
      (def.notes ? `<h5>Notes</h5><ul>${def.notes.map((x) => `<li>${x}</li>`).join('')}</ul>` : '');
    const p = new URLSearchParams(location.hash.slice(1));
    p.set('s', ui.id); p.set('theme', ui.theme); p.set('device', ui.device); p.set('mode', ui.mode);
    history.replaceState(null, '', '#' + p);
  }

  function sidebar() {
    $('nav.side').innerHTML = FF.APPS.map((a) => `<h3>${a.title}</h3>` + (a.later ? '<div class="later">Added later in this same canvas</div>' :
      a.groups.map((g) => { const list = FF.screens.filter((s) => s.group === g); return list.length ? `<h4>${g}</h4>${list.map((s) => `<a data-id="${s.id}">${s.title}</a>`).join('')}` : ''; }).join(''))).join('');
  }

  /* Audit: contrast of text on its nearest solid background, horizontal overflow, render errors. */
  const rgba = (s) => { const m = s.match(/rgba?\(([^)]+)\)/); if (!m) return null; const p = m[1].split(/[ ,/]+/).filter(Boolean).map(Number); return [p[0], p[1], p[2], p[3] ?? 1]; };
  const lum = (c) => { const x = c.slice(0, 3).map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * x[0] + 0.7152 * x[1] + 0.0722 * x[2]; };
  function bgOf(el) { for (let e = el; e && !e.classList.contains('device'); e = e.parentElement) { const cs = getComputedStyle(e); if (cs.backgroundImage !== 'none') return null; const c = rgba(cs.backgroundColor); if (c && c[3] > 0.95) return c; } return null; }
  FF.audit = () => {
    const stage = $('main.stage'); const fails = [], over = []; let checked = 0, skipped = 0; FF.renderErrors = [];
    for (const def of FF.screens) for (const theme of Object.keys(THEMES)) {
      if (def.board) continue;
      stage.innerHTML = phone(def, theme);
      const body = stage.querySelector('.body');
      if (body.scrollWidth > body.clientWidth + 1) over.push(`${def.id} (${theme}) ${body.scrollWidth - body.clientWidth}px`);
      stage.querySelectorAll('.ph *').forEach((el) => {
        if (el.closest('svg')) return;
        const text = [...el.childNodes].filter((n) => n.nodeType === 3 && n.textContent.trim()).map((n) => n.textContent.trim()).join(' ');
        if (!text) return;
        const bg = bgOf(el), fg = rgba(getComputedStyle(el).color);
        if (!bg || !fg) { skipped++; return; }
        const [a, b] = [lum(fg), lum(bg)]; const ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
        const size = parseFloat(getComputedStyle(el).fontSize), bold = +getComputedStyle(el).fontWeight >= 700;
        const need = size >= 24 || (bold && size >= 18.6) ? 3 : 4.5; checked++;
        if (ratio < need - 0.005) fails.push(`${def.id} (${theme}) "${text.slice(0, 30)}" ${ratio.toFixed(2)}/${need}`);
      });
    }
    const errors = [...new Set(FF.renderErrors)];
    render();
    const result = { screens: FF.screens.length, checked, skippedOnGradients: skipped, contrast: fails, overflow: over, errors };
    let box = $('#audit') || document.body.appendChild(Object.assign(document.createElement('div'), { id: 'audit' }));
    const list = (t, a) => `<p><b>${a.length} ${t}</b></p>${a.length ? `<ul>${a.slice(0, 120).map((x) => `<li>${x.replace(/</g, '&lt;')}</li>`).join('')}</ul>` : ''}`;
    box.innerHTML = `<b>Audit</b> · ${checked} texts checked, ${skipped} on gradients not checked <button onclick="this.parentElement.remove()">Close</button>${list('contrast failures', fails)}${list('overflows', over)}${list('render errors', errors)}<pre id="auditJson" hidden>${JSON.stringify(result).replace(/</g, '&lt;')}</pre>`;
    return result;
  };

  FF.start = () => {
    const p = new URLSearchParams(location.hash.slice(1));
    ui.id = p.get('s') || ui.id; ui.theme = p.get('theme') || ui.theme; ui.device = p.get('device') || ui.device; ui.mode = p.get('mode') || ui.mode;
    if (p.get('shot')) document.documentElement.dataset.shot = '1';
    if (p.get('tall')) document.documentElement.dataset.tall = '1';
    sidebar(); render();
    document.addEventListener('click', (e) => {
      const t = e.target.closest('[data-ui],[data-go],nav.side a,#runAudit');
      if (!t) return;
      if (t.id === 'runAudit') return FF.audit();
      if (t.dataset.ui) { const [k, v] = t.dataset.ui.split(':'); ui[k] = v; }
      else if (t.dataset.go) { if (t.dataset.go === 'back') ui.id = ui.history.pop() || 'home'; else if (get(t.dataset.go)) { ui.history.push(ui.id); ui.id = t.dataset.go; } }
      else ui.id = t.dataset.id;
      render();
    });
    if (p.get('audit')) FF.audit();
  };
})(window.FF);
