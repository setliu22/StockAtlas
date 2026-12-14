(() => {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const esc = (v) =>
    String(v).replace(
      /[<>&"']/g,
      (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&#39;' })[c],
    );
  const icon = (name, size = 17) =>
    '<svg aria-hidden="true" width="' +
    size +
    '" height="' +
    size +
    '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">' +
    icons[name]
      .map(
        ([tag, attrs]) =>
          '<' +
          tag +
          ' ' +
          Object.entries(attrs)
            .map(([k, v]) => k + '="' + v + '"')
            .join(' ') +
          '/>',
      )
      .join('') +
    '</svg>';
  document.querySelectorAll('[data-i]').forEach((i) => (i.outerHTML = icon(i.dataset.i)));
  const fmt = (n) => n.toLocaleString('en-US');
  const money = (n) =>
    n
      ? '$' + n.toLocaleString('en-US', { notation: 'compact', maximumFractionDigits: 2 })
      : 'Unknown';
  const graph = $('graph'),
    panel = $('panel'),
    q = $('q'),
    mode = $('mode'),
    sector = $('sector');
  const params = new URLSearchParams(location.search);
  const size = $('size');
  const highlightsOnly = $('highlightsOnly');
  const watchKey = 'atlas-watch';
  const highlightColor = '#ffda6a';
  const selectionColor = '#6ee7f9';
  let highlighted = new Set(market.storedList(watchKey));
  const fadeKey = 'atlas-graph-faded';
  const faded = new Set(market.storedList(fadeKey));
  highlightsOnly.checked = params.get('highlighted') === '1';
  size.value = ['micro', 'exclude'].includes(params.get('cap')) ? params.get('cap') : '';
  let requireExcerpts = params.get('show') === 'filings';
  mode.value = params.get('by') === 'topics' ? 'topics' : 'industry';
  let data,
    layout,
    w,
    h,
    dpr,
    view,
    hover = null,
    selected = null,
    labels = [],
    frame = 0,
    top,
    bottom,
    searchHits = [];
  const sizeLabels = { micro: 'Under $300M or unknown', exclude: '$300M and above' };
  const point = (n, v = view) => [n.x * v.s + v.x, n.y * v.s + v.y];
  const dot = (color) => '<i class="dot" style="--c:' + color + '"></i>';
  const isSmall = () => innerWidth <= 740;
  const eligible = (c) =>
    market.matches(c, data.ceiling, size.value) &&
    (!highlightsOnly.checked || highlighted.has(c.ticker)) &&
    (!sector.value || sector.value === c.sector) &&
    (!$('filings').checked || c.topics.length);
  const eventXY = (e) => {
    const r = graph.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top];
  };
  function url() {
    const u = new URL(location.href);
    u.search = '';
    if (size.value) u.searchParams.set('cap', size.value);
    if (highlightsOnly.checked) u.searchParams.set('highlighted', '1');
    if (requireExcerpts) u.searchParams.set('show', 'filings');
    if (mode.value === 'topics') u.searchParams.set('by', 'topics');
    if (sector.value) u.searchParams.set('sector', sector.value);
    if (params.has('from')) u.searchParams.set('from', params.get('from'));
    if (selected?.company) u.searchParams.set('company', selected.name);
    history.replaceState({}, '', u);
  }
  function dimensions() {
    w = graph.clientWidth;
    h = graph.clientHeight;
    dpr = Math.min(devicePixelRatio, 2);
    graph.width = Math.round(w * dpr);
    graph.height = Math.round(h * dpr);
    top =
      document.querySelector('.bar').getBoundingClientRect().bottom -
      graph.getBoundingClientRect().top +
      18;
    bottom = isSmall() ? 100 : 72;
  }
  function fitted() {
    const margin = isSmall() ? 15 : 34;
    const s = Math.min((w - margin * 2) / layout.w, Math.max(80, h - top - bottom) / layout.h);
    return { s, base: s, x: (w - layout.w * s) / 2, y: top + (h - top - bottom - layout.h * s) / 2 };
  }
  function refresh(restore) {
    if (!data) return;
    endBoxSelect();
    clearTimeout(resizeTimer);
    dimensions();
    const filing = mode.value === 'topics';
    // Topic edges require excerpts. Keep the user's industry filter for the return trip.
    $('filings').checked = filing || requireExcerpts;
    $('filings').disabled = filing;
    $('coverageFilter').title = filing
      ? 'Grouping by topic requires SEC filing text'
      : 'Only show companies with annual report passages in StockAtlas';
    const rows = data.companies.filter(eligible);
    const ratio = Math.max(
      0.52,
      Math.min(3.5, (w - (isSmall() ? 30 : 68)) / Math.max(125, h - top - bottom)),
    );
    layout = marketLayout.make(rows, mode.value, ratio);
    view = fitted();
    hover = selected = null;
    panel.hidden = $('tip').hidden = $('results').hidden = true;
    q.value = '';
    $('error').hidden = !!rows.length;
    $('error').textContent =
      highlightsOnly.checked && !highlighted.size
        ? 'No companies highlighted yet. Turn off Highlighted only, then select a company to highlight.'
        : 'No matching companies. Try removing a filter or changing the grouping.';
    $('total').textContent =
      fmt(rows.length) +
      (rows.length === 1 ? ' company  ·  ' : ' companies  ·  ') +
      fmt(layout.groups.length) +
      (filing ? ' filing topics' : ' industry groups') +
      '  ·  ' +
      fmt(
        filing
          ? rows.reduce((s, c) => s + c.topics.length, 0)
          : rows.length + layout.groups.length + layout.cross.length,
      ) +
      ' links';
    updateHint();
    if (restore) {
      const n = layout.nodes.find((n) => n.name === restore);
      if (n) select(n);
    }
    url();
    redraw();
  }
  function updateHint() {
    const visible = layout.nodes.filter((n) => highlighted.has(n.company.ticker)).length;
    $('hint').textContent = [
      highlightsOnly.checked ? 'Highlighted only' : visible ? visible + ' highlighted' : '',
      sizeLabels[size.value],
      mode.value === 'topics'
        ? 'Grouping by topic requires SEC filing text'
        : 'Color shows sector · Size shows market cap',
      data.asOf,
    ].filter(Boolean).join(' · ');
  }
  function redraw() {
    if (frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      if (!layout) return;
      const ctx = graph.getContext('2d');
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      labels = render(ctx, w, h, view, false);
      $('reset').textContent = Math.round((view.s / view.base) * 100) + '%';
    });
  }
  function render(ctx, W, H, v, exporting) {
    const { nodes, groups, roots, cross, factor } = layout;
    const marks = highlighted.size ? nodes.filter((n) => highlighted.has(n.company.ticker)) : [];
    const { s, x, y } = v,
      z = s / v.base;
    const subdued = (n) => faded.has(n?.company?.cik) && (exporting || n !== hover);
    const focus = exporting ? null : hover || (subdued(selected) ? null : selected);
    const occupied = [],
      out = [];
    const pos = (n) => point(n, v);
    const bg = ctx.createRadialGradient(W * 0.48, H * 0.48, 0, W * 0.5, H * 0.5, Math.max(W, H) * 0.72);
    bg.addColorStop(0, '#101c32');
    bg.addColorStop(1, '#070d19');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, W, H);
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(s, s);
    function curve(a, b) {
      const dx = b.x - a.x,
        dy = b.y - a.y;
      ctx.moveTo(a.x, a.y);
      ctx.quadraticCurveTo(a.x + dx * 0.5 - dy * 0.085, a.y + dy * 0.5 + dx * 0.085, b.x, b.y);
    }
    function stroke(color, alpha, pixels) {
      ctx.strokeStyle = color;
      ctx.lineWidth = pixels / s;
      ctx.globalAlpha = alpha;
      ctx.stroke();
    }
    function circle(n, r) {
      ctx.moveTo(n.x + r, n.y);
      ctx.arc(n.x, n.y, r, 0, Math.PI * 2);
    }
    function ring(n, r, col, weight) {
      ctx.beginPath();
      circle(n, r);
      stroke(col, 1, weight);
    }
    const unit = Math.min(2.3, Math.max(0.8, (factor * s) / 7));
    const close = focus
      ? new Set(focus.company ? [focus, ...focus.groups] : [focus, ...focus.members])
      : null;
    ctx.beginPath();
    for (const [a, b] of cross) curve(a, b);
    stroke('#90abdf', focus ? 0.06 : 0.18, 0.75 * unit);
    for (const root of roots) {
      ctx.beginPath();
      for (const g of root.groups) curve(root, g);
      stroke(root.color, focus && focus !== root ? 0.08 : 0.34, 1 * unit);
    }
    for (const g of groups) {
      const strong = focus === g || (focus === g.root && focus);
      ctx.beginPath();
      for (const n of g.members) if (n.group !== g) curve(g, n);
      stroke(g.color, strong ? 0.64 : focus ? 0.024 : 0.088, 0.68 * unit);
      ctx.beginPath();
      for (const n of g.packed) curve(g, n);
      stroke(g.color, strong ? 0.72 : focus ? 0.1 : 0.39, 0.78 * unit);
    }
    if (focus?.company) {
      for (const g of focus.groups) {
        ctx.beginPath();
        curve(focus, g);
        stroke('#ffffff', 0.95, 1.8);
        for (const p of g.members) close.add(p);
      }
    }
    for (const g of groups) {
      const radius = Math.max(1.5 / s, Math.min(factor * 0.73, 14 / s));
      ctx.beginPath();
      circle(g, radius);
      ctx.globalAlpha = !focus || close.has(g) || g.root === focus ? 1 : 0.26;
      ctx.fillStyle = '#111d34';
      ctx.fill();
      ctx.strokeStyle = g.color;
      ctx.lineWidth = (1.35 * unit) / s;
      ctx.stroke();
      ctx.beginPath();
      circle(g, radius * 0.4);
      ctx.fillStyle = g.color;
      ctx.fill();
    }
    for (const n of nodes) {
      const [px, py] = pos(n);
      if (px < -20 || py < -20 || px > W + 20 || py > H + 20) continue;
      const r = Math.max(0.92 / s, Math.min(n.r, 12 / s));
      ctx.globalAlpha = subdued(n) ? 0.15 : close && !close.has(n) ? 0.19 : 0.94;
      ctx.fillStyle = n.color;
      ctx.beginPath();
      circle(n, r);
      ctx.fill();
      if (r * s >= 3) {
        ctx.lineWidth = 0.65 / s;
        ctx.strokeStyle = '#091426';
        ctx.stroke();
      }
    }
    for (const n of marks) {
      if (subdued(n)) continue;
      const [px, py] = pos(n);
      if (px < -20 || py < -20 || px > W + 20 || py > H + 20) continue;
      const radius = Math.max(3, Math.min(n.r * s, 12));
      ring(n, (radius + 5) / s, highlightColor, 1.8);
    }
    if (!exporting) {
      for (const n of boxed) {
        const radius = Math.max(3, Math.min(n.r * s, 12));
        ring(n, (radius + 2) / s, selectionColor, 1.8);
      }
    }
    if (focus) {
      const r = focus.company ? Math.min(focus.r * s, 12) : Math.min(factor * 0.8 * s, 15);
      ring(focus, (Math.max(3, r) + 3) / s, 'white', 1.8);
    }
    ctx.restore();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    function label(n, text, size, primary = false, dy = 0) {
      if (subdued(n)) return;
      const [cx, cy] = pos(n);
      if (cx < 0 || cx > W || cy < 0 || cy > H) return;
      ctx.font = (primary ? '620 ' : '550 ') + size + 'px Inter, sans-serif';
      const tw = ctx.measureText(text).width;
      const width = tw + (primary ? 32 : 10),
        height = size + (primary ? 14 : 6);
      const left = Math.max(5, Math.min(W - width - 5, cx - width / 2)),
        t = cy + dy - height / 2;
      if (t < (exporting ? 0 : top - 11) || t + height > H - (exporting ? 0 : bottom - 20)) return;
      if (
        occupied.some(
          (b) =>
            left < b.x + b.w + 3 && left + width + 3 > b.x && t < b.y + b.h + 3 && t + height + 3 > b.y,
        )
      )
        return;
      const box = { x: left, y: t, w: width, h: height, n };
      occupied.push(box);
      out.push(box);
      ctx.fillStyle = primary ? '#0b1527f5' : '#091323cf';
      ctx.beginPath();
      ctx.roundRect(left, t, width, height, primary ? 7 : 4);
      ctx.fill();
      if (primary) {
        ctx.strokeStyle = n.color + '88';
        ctx.lineWidth = 1;
        ctx.stroke();
        ctx.fillStyle = n.color;
        ctx.beginPath();
        ctx.arc(left + 12, t + height / 2, 3.5, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.fillStyle = primary ? '#f5f9ff' : '#e2ecfa';
      ctx.fillText(text, left + width / 2 + (primary ? 6 : 0), t + height / 2 + 0.5);
    }
    if (focus?.company) label(focus, focus.name, 13, true, -24);
    for (const n of marks) {
      if (n !== focus)
        label(n, n.name, exporting ? 15 : 12, false, -Math.min(n.r * s, 12) - 12);
    }
    if (z < 2.25 && !exporting) {
      for (const n of [...roots].sort((a, b) => b.members.length - a.members.length))
        label(n, n.name, isSmall() ? 10 : 13, true);
    }
    if (!roots.length || z >= 1.7 || exporting || nodes.length < 180) {
      for (const g of [...groups].sort((a, b) => b.members.length - a.members.length)) {
        if (z < 1.7 && !exporting && nodes.length > 180 && g.members.length < nodes.length / 60)
          continue;
        const name = g.name.length > 47 ? g.name.slice(0, 45) + '…' : g.name;
        label(g, name, exporting ? 19 : isSmall() ? 10 : 12, true, -Math.min(19, factor * s + 7));
      }
    }
    if ((z > 2.1 || factor * s > 15 || exporting) && !focus?.type?.includes('sector')) {
      for (const g of groups)
        for (const n of g.packed) {
          if (focus && (!close.has(n) || focus === n)) continue;
          if (!highlighted.has(n.company.ticker))
            label(n, n.name, exporting ? 13 : 11, false, Math.min(n.r * s, 12) + 10);
        }
    }
    return out;
  }
  function hit(px, py) {
    for (const b of labels)
      if (px >= b.x && px <= b.x + b.w && py >= b.y && py <= b.y + b.h) return b.n;
    const x = (px - view.x) / view.s,
      y = (py - view.y) / view.s;
    let best = Infinity,
      result = null;
    for (const list of [layout.groups, layout.nodes])
      for (const n of list) {
        const d = ((x - n.x) ** 2 + (y - n.y) ** 2) * view.s ** 2;
        if (d < best && d < Math.max(8, Math.min(16, (n.r || 1) * view.s) + 3) ** 2) {
          best = d;
          result = n;
        }
      }
    return result;
  }
  function clearTip() {
    if (hover) {
      hover = null;
      redraw();
    }
    $('tip').hidden = true;
    graph.style.cursor = '';
  }
  function tooltip(x, y) {
    const n = hit(x, y);
    if (!n) return clearTip();
    if (n !== hover) {
      hover = n;
      redraw();
      const c = n.company;
      $('tip').innerHTML =
        '<b>' +
        esc(n.name) +
        '</b>' +
        (c
          ? esc(c.name) + '<br>' + money(c.cap) + ' · ' + esc(c.sector)
          : fmt(n.members.length) + ' companies');
      $('tip').hidden = false;
      graph.style.cursor = 'pointer';
    }
    const tip = $('tip');
    tip.style.left = Math.max(5, Math.min(w - tip.offsetWidth - 8, x + 16)) + 'px';
    tip.style.top =
      Math.max(5, y + 16 + tip.offsetHeight > h ? y - tip.offsetHeight - 10 : y + 16) + 'px';
  }
  function zoom(factor, x = w / 2, y = h / 2) {
    if (!view) return;
    endBoxSelect();
    const next = Math.max(view.base * 0.5, Math.min(view.base * 42, view.s * factor));
    view.x = x - ((x - view.x) * next) / view.s;
    view.y = y - ((y - view.y) * next) / view.s;
    view.s = next;
    clearTip();
    redraw();
  }
  function fit() {
    endBoxSelect();
    clearTip();
    view = fitted();
    redraw();
  }
  function center(n, level) {
    const width = panel.hidden || isSmall() ? w : w - panel.offsetWidth - 28;
    const height = h - top - (isSmall() && !panel.hidden ? panel.offsetHeight : bottom);
    view.s = view.base * Math.min(42, Math.max(1, level));
    view.x = width / 2 - n.x * view.s;
    view.y = top + height / 2 - n.y * view.s;
    redraw();
  }
  function closePanel() {
    selected = null;
    panel.hidden = true;
    url();
    clearTip();
    redraw();
  }
  function member(n) {
    return (
      '<button class="match" data-cik="' +
      n.company.cik +
      '">' +
      dot(n.color) +
      '<b>' +
      esc(n.name) +
      '</b><span>' +
      esc(n.company.name) +
      '</span></button>'
    );
  }
  function groupItem(g) {
    return (
      '<button class="item" data-group="' +
      esc(g.key) +
      '">' +
      dot(g.color) +
      '<span>' +
      esc(g.name) +
      '</span>' +
      fmt(g.members.length) +
      icon('ChevronRight', 14) +
      '</button>'
    );
  }
  function bookmarkButton(button, ticker) {
    const active = highlighted.has(ticker);
    button.setAttribute('aria-pressed', String(active));
    button.title = active ? 'Remove bookmark and highlight' : 'Bookmark and highlight on the graph';
    button.innerHTML = icon(active ? 'BookmarkCheck' : 'Bookmark', 16) +
      (active ? 'Bookmarked' : 'Bookmark &amp; highlight');
  }
  function fadeButton(button, cik) {
    const active = faded.has(cik);
    button.setAttribute('aria-pressed', String(active));
    button.innerHTML = icon('Eye', 16) + (active ? 'Restore visibility' : 'Fade on graph');
  }
  function saveMarks(marks, key, next, message) {
    try {
      localStorage.setItem(key, JSON.stringify([...next]));
    } catch {
      message.textContent = 'Couldn’t save in this browser';
      return false;
    }
    marks.clear();
    next.forEach((id) => marks.add(id));
    return true;
  }
  function toggleMark(marks, key, id, button) {
    const next = new Set(marks);
    if (!next.delete(id)) next.add(id);
    return saveMarks(marks, key, next, button);
  }
  function select(n) {
    if (!n) return;
    endBoxSelect();
    selected = n;
    clearTip();
    url();
    $('results').hidden = true;
    const c = n.company;
    const head =
      '<div class="row">' +
      dot(n.color) +
      '<h2 style="flex:1">' +
      esc(n.name) +
      '</h2>' +
      '<button id="closePanel" aria-label="Close details">' +
      icon('X') +
      '</button></div>';
    if (c) {
      const stats = [
        ['Market cap', money(c.cap)],
        ['Added from SEC', c.added],
        ['Sector', c.sector],
        ['Industry', c.industry],
        ['Based on', c.classificationSource],
        ['Exchange', c.exchange],
        ['Country', c.country],
        ['Other tickers', c.aliases.join(', ')],
      ];
      panel.innerHTML =
        head +
        '<p>' +
        esc(c.name) +
        '</p><div class="node-actions"><button id="bookmark" class="highlight-action"></button>' +
        '<button id="fadeCompany" class="highlight-action"></button></div>' +
        market.priceChart(c, true) +
        '<dl>' +
        stats
          .filter((r) => r[1])
          .map(([k, v]) => '<dt>' + k + '</dt><dd>' + esc(v) + '</dd>')
          .join('') +
        '</dl>' +
        (c.classificationUrl
          ? '<a target="_blank" rel="noopener" href="' +
            esc(c.classificationUrl) +
            '">Classification filing ' +
            icon('ArrowUpRight', 14) +
            '</a>'
          : '') +
        '<a href="https://www.sec.gov/edgar/browse/?CIK=' +
        c.cik +
        '" target="_blank" rel="noopener">SEC filings ' +
        icon('ArrowUpRight', 14) +
        '</a>' +
        (c.explorer
          ? '<a href="/?company=' +
            encodeURIComponent(c.explorer) +
            '">Similar to ' +
            esc(c.explorer) +
            icon('ArrowRight', 14) +
            '</a>'
          : '') +
        (mode.value === 'topics'
          ? '<h3>Topics in this company’s filings</h3>'
          : '<h3>Browse this industry</h3>') +
        n.groups.map(groupItem).join('') +
        '<div id="citations"><h3>SEC filing passages</h3><p>' +
        (c.topics.length
          ? 'Loading SEC filing text…'
          : 'StockAtlas has no filing text for this company. Use the SEC filings link above to look for reports.') +
        '</p></div>';
      bookmarkButton($('bookmark'), c.ticker);
      fadeButton($('fadeCompany'), c.cik);
      if (c.topics.length) citations(c);
    } else {
      panel.innerHTML =
        head +
        '<p>' +
        fmt(n.members.length) +
        (n.members.length === 1 ? ' company' : ' companies') +
        (n.type === 'topic'
          ? (n.members.length === 1 ? ' mentions' : ' mention') + ' this topic in SEC filings'
          : n.type === 'industry'
            ? ' in ' + esc(n.root.name)
            : ' across ' +
              n.groups.length +
              ' ' +
              (n.groups.length === 1 ? 'industry' : 'industries')) +
        '</p>' +
        (n.type === 'sector'
          ? n.groups
              .sort((a, b) => b.members.length - a.members.length)
              .map(groupItem)
              .join('')
          : n.members.map(member).join(''));
    }
    panel.hidden = false;
    panel.scrollTop = 0;
    center(
      n,
      c
        ? Math.max(4, 24 / (layout.factor * view.base))
        : n.type === 'sector'
          ? 1.7
          : n.type === 'topic'
            ? 2
            : Math.min(8, Math.min(w, h) / ((n.r + 4) * view.base * 3.2)),
    );
  }
  async function citations(c) {
    const el = $('citations');
    try {
      const response = await fetch('/api/network/' + c.cik);
      if (!response.ok) throw Error();
      const rows = await response.json();
      el.innerHTML =
        '<h3>SEC filing passages</h3>' +
        rows
          .map(
            (r) =>
              '<article><b>' +
              esc(r.topic) +
              '</b><br><small>' +
              (r.role === 'mentions'
                ? 'Automatic match · Check the company’s role in the filing'
                : 'Reviewed activity · ' + esc(c.ticker) + ' ' + esc(r.role) + ' ' + esc(r.topic)) +
              '</small><p>…' +
              esc(r.quote) +
              '…</p><a href="' +
              esc(r.url) +
              '#:~:text=' +
              encodeURIComponent(r.quote).replace(/-/g, '%2D') +
              '" target="_blank" rel="noopener">' +
              (r.period.startsWith('FY') ? 'Annual report · ' : 'Annual report filed ') +
              esc(r.period) +
              icon('ArrowUpRight', 14) +
              '</a></article>',
          )
          .join('');
    } catch {
      el.textContent = 'Couldn’t load the passages. Open SEC filings above to read the reports.';
    }
  }
  panel.onclick = (e) => {
    const el = e.target.closest('button');
    if (!el) return;
    if (el.id === 'fadeCompany') {
      const { cik } = selected.company;
      if (!toggleMark(faded, fadeKey, cik, el)) return;
      fadeButton(el, cik);
      redraw();
      return;
    }
    if (el.id === 'bookmark') {
      const { ticker } = selected.company;
      if (!toggleMark(highlighted, watchKey, ticker, el)) return;
      if (highlightsOnly.checked) {
        refresh();
        highlightsOnly.focus();
      } else {
        bookmarkButton(el, ticker);
        updateHint();
        redraw();
      }
      return;
    }
    if (el.id === 'closePanel') {
      closePanel();
      fit();
    }
    if (el.dataset.cik) select(layout.nodes.find((n) => n.company.cik === el.dataset.cik));
    if (el.dataset.group) select(layout.groups.find((g) => g.key === el.dataset.group));
  };
  function search() {
    if (!layout) return;
    const s = q.value.trim().toUpperCase();
    $('results').hidden = !s;
    if (!s) return;
    const hits = layout.nodes.filter((n) =>
      [n.name, n.company.name, ...n.company.aliases].some((t) => t.toUpperCase().includes(s)),
    );
    const rank = (n) =>
      n.name === s || n.company.aliases.includes(s)
        ? 0
        : n.name.startsWith(s)
          ? 1
          : n.company.name.toUpperCase().startsWith(s)
            ? 2
            : 3;
    searchHits = hits.sort((a, b) => rank(a) - rank(b) || b.company.cap - a.company.cap);
    $('results').innerHTML =
      searchHits.slice(0, 60).map(member).join('') ||
      '<p>No match in this graph. Check the ticker or remove a filter.</p>';
  }
  function choose(n) {
    if (!n) return;
    q.value = '';
    q.blur();
    select(n);
  }
  q.oninput = q.onfocus = search;
  q.onkeydown = (e) => {
    if (e.key === 'Enter' && q.value.trim()) choose(searchHits[0]);
  };
  $('results').onclick = (e) => {
    const b = e.target.closest('button');
    if (b) choose(searchHits.find((n) => n.company.cik === b.dataset.cik));
  };
  document.addEventListener('pointerdown', (e) => {
    if (!e.target.closest('.lookup')) $('results').hidden = true;
  });
  const pointers = new Map();
  let moved = false,
    origin;
  const boxSelect = $('boxSelect');
  const selectionBox = $('selectionBox');
  const selectionStatus = $('selectionStatus');
  const selectionActions = $('selectionActions');
  const selecting = () => !selectionActions.hidden;
  let boxDrag = null;
  let boxed = [];
  function showSelection(message) {
    selectionStatus.textContent = message;
    $('highlightSelection').disabled = !boxed.length;
    $('fadeSelection').disabled = !boxed.length;
    $('restoreSelection').disabled = !boxed.length;
  }
  function endBoxSelect() {
    if (!selecting()) return;
    boxDrag = null;
    boxed = [];
    selectionBox.hidden = selectionActions.hidden = true;
    boxSelect.setAttribute('aria-pressed', 'false');
    graph.classList.remove('box-select');
    redraw();
  }
  boxSelect.onclick = () => {
    if (!layout?.nodes.length || pointers.size) return;
    if (selecting()) return endBoxSelect();
    closePanel();
    selectionActions.hidden = false;
    boxSelect.setAttribute('aria-pressed', 'true');
    graph.classList.add('box-select');
    showSelection('Drag a box around companies.');
  };
  function drawSelection(e) {
    const [x, y] = eventXY(e);
    const [startX, startY] = boxDrag.start;
    const left = Math.max(0, Math.min(startX, x));
    const right = Math.min(w, Math.max(startX, x));
    const top = Math.max(0, Math.min(startY, y));
    const bottom = Math.min(h, Math.max(startY, y));
    selectionBox.style.left = left + 'px';
    selectionBox.style.top = top + 'px';
    selectionBox.style.width = right - left + 'px';
    selectionBox.style.height = bottom - top + 'px';
    selectionBox.hidden = right - left < 4 || bottom - top < 4;
    boxed = selectionBox.hidden
      ? []
      : layout.nodes.filter((node) => {
          const [x, y] = point(node);
          return x >= left && x <= right && y >= top && y <= bottom;
        });
    redraw();
  }
  function applySelection(marks, key, field, add) {
    if (!boxed.length) return;
    const next = new Set(marks);
    for (const { company } of boxed) {
      if (add) next.add(company[field]);
      else next.delete(company[field]);
    }
    if (!saveMarks(marks, key, next, selectionStatus)) return;
    updateHint();
    redraw();
    endBoxSelect();
    boxSelect.focus();
  }
  $('highlightSelection').onclick = () => applySelection(highlighted, watchKey, 'ticker', true);
  $('fadeSelection').onclick = () => applySelection(faded, fadeKey, 'cik', true);
  $('restoreSelection').onclick = () => applySelection(faded, fadeKey, 'cik', false);
  graph.addEventListener('pointerdown', (e) => {
    if (!layout || e.button !== 0) return;
    if (selecting()) {
      if (boxDrag) return;
      graph.setPointerCapture(e.pointerId);
      boxDrag = { id: e.pointerId, start: eventXY(e) };
      boxed = [];
      selectionBox.hidden = true;
      showSelection('Drag a box around companies.');
      redraw();
      return;
    }
    graph.setPointerCapture(e.pointerId);
    clearTip();
    origin = eventXY(e);
    pointers.set(e.pointerId, origin);
    moved = pointers.size > 1;
  });
  graph.addEventListener('pointermove', (e) => {
    if (!layout) return;
    if (selecting()) {
      if (boxDrag?.id === e.pointerId) drawSelection(e);
      return;
    }
    const [x, y] = eventXY(e);
    if (!pointers.has(e.pointerId)) {
      if (e.pointerType !== 'touch') tooltip(x, y);
      return;
    }
    const [a, b] = pointers.get(e.pointerId);
    if (!moved && Math.hypot(x - origin[0], y - origin[1]) < 4) return;
    moved = true;
    const other = [...pointers.keys()].find((k) => k !== e.pointerId);
    if (other != null) {
      const [cx, cy] = pointers.get(other);
      zoom(Math.hypot(cx - x, cy - y) / Math.max(1, Math.hypot(cx - a, cy - b)), cx, cy);
    } else {
      view.x += x - a;
      view.y += y - b;
      redraw();
    }
    pointers.set(e.pointerId, [x, y]);
  });
  graph.onpointerup = (e) => {
    if (boxDrag?.id === e.pointerId) {
      drawSelection(e);
      boxDrag = null;
      showSelection(boxed.length ? fmt(boxed.length) + ' selected' : 'No companies in the box.');
      return;
    }
    if (!pointers.has(e.pointerId)) return;
    pointers.delete(e.pointerId);
    if (!moved) {
      const n = hit(...eventXY(e));
      if (n) select(n);
      else closePanel();
    }
  };
  graph.onpointercancel = graph.onlostpointercapture = (e) => {
    if (boxDrag?.id === e.pointerId) endBoxSelect();
    pointers.delete(e.pointerId);
  };
  graph.onpointerleave = clearTip;
  graph.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault();
      zoom(Math.exp(-Math.max(-240, Math.min(240, e.deltaY)) * 0.0025), ...eventXY(e));
    },
    { passive: false },
  );
  $('in').onclick = () => zoom(1.4);
  $('out').onclick = () => zoom(1 / 1.4);
  $('fit').onclick = $('reset').onclick = () => {
    if (layout) {
      closePanel();
      fit();
    }
  };
  document.onkeydown = (e) => {
    if (!layout || $('dialog').open) return;
    if (e.key === 'Escape') {
      if (selecting()) {
        endBoxSelect();
        boxSelect.focus();
      } else if (!$('results').hidden) {
        $('results').hidden = true;
        q.blur();
      } else {
        closePanel();
        fit();
      }
      return;
    }
    if (document.activeElement === q || e.target.tagName === 'SELECT') return;
    if (e.key === '/') {
      e.preventDefault();
      q.focus();
    }
    if (e.key === '+' || e.key === '=') zoom(1.4);
    if (e.key === '-') zoom(1 / 1.4);
    if (e.key === '0') $('fit').click();
  };
  $('expand').onclick = async () => {
    if (document.fullscreenElement) {
      await document.exitFullscreen();
      return;
    }
    if (document.body.classList.contains('full')) {
      document.body.classList.remove('full');
      return;
    }
    try {
      await document.documentElement.requestFullscreen();
    } catch {
      document.body.classList.add('full');
    }
  };
  document.onfullscreenchange = () =>
    document.body.classList.toggle('full', !!document.fullscreenElement);
  $('about').onclick = () => $('dialog').showModal();
  $('closeInfo').onclick = () => $('dialog').close();
  size.onchange = highlightsOnly.onchange = () => refresh(selected?.company?.ticker);
  $('filings').onchange = () => {
    requireExcerpts = $('filings').checked;
    refresh();
  };
  sector.onchange = mode.onchange = () => refresh();
  $('save').onclick = () => {
    if (!layout?.nodes.length) return;
    const canvas = document.createElement('canvas');
    const ratio = layout.w / layout.h;
    const max = Math.min(7680, Math.floor(Math.sqrt(33554432 * Math.max(ratio, 1 / ratio))));
    canvas.width = Math.round(max * Math.min(1, ratio));
    canvas.height = Math.round(max * Math.min(1, 1 / ratio));
    const s = Math.min((canvas.width - 120) / layout.w, (canvas.height - 180) / layout.h);
    render(
      canvas.getContext('2d'),
      canvas.width,
      canvas.height,
      { s, base: s, x: (canvas.width - layout.w * s) / 2, y: 105 },
      true,
    );
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#f1f7ff';
    ctx.font = '600 32px Inter,sans-serif';
    ctx.fillText(
      'StockAtlas   /   ' +
        (highlightsOnly.checked ? 'Highlighted only   /   ' : '') +
        (sizeLabels[size.value] || 'Market network') +
        '   /   ' +
        (mode.value === 'topics'
          ? 'Filing topics'
          : requireExcerpts
            ? 'Industries with filing excerpts'
            : 'Industries') +
        (sector.value ? '   /   ' + sector.value : '') +
        '   /   ' +
        fmt(layout.nodes.length) +
        ' companies   /   ' +
        data.asOf,
      52,
      65,
    );
    $('save').disabled = true;
    canvas.toBlob((blob) => {
      $('save').disabled = false;
      if (!blob) {
        $('error').textContent = 'Export failed. Try another browser.';
        $('error').hidden = false;
        return;
      }
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download =
        'StockAtlas-' +
        (highlightsOnly.checked ? 'highlighted-' : '') +
        (size.value || 'all') +
        (requireExcerpts && mode.value === 'industry' ? '-excerpts' : '') +
        '-' +
        mode.value +
        '.png';
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 15000);
    });
  };
  let resizeTimer;
  new ResizeObserver(() => {
    if (w === graph.clientWidth && h === graph.clientHeight) return;
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      const query = q.value,
        open = !$('results').hidden;
      refresh(selected?.company?.ticker);
      q.value = query;
      if (open) search();
    }, 100);
  }).observe(graph);
  async function start() {
    const response = await fetch('/api/network');
    if (!response.ok) throw Error();
    data = await response.json();
    const all = data.companies;
    highlighted = new Set(market.bookmarks(all));
    const count = all.filter((c) => market.micro(c, data.ceiling)).length;
    for (const s of [...new Set(all.map((c) => c.sector))].sort()) sector.add(new Option(s, s));
    const requested = params.get('sector');
    sector.value = requested === 'Telecommunications' ? 'Communication Services' : requested || '';
    const t = params.get('company');
    const from = all.find((c) => c.ticker === (params.get('from') || t) && c.explorer);
    if (from) $('return').href = '/?company=' + encodeURIComponent(from.ticker);
    $('coverage').textContent =
      fmt(all.length) +
      ' companies, including ' +
      fmt(count) +
      ' in the microcap filter (' + fmt(all.filter((c) => !c.cap).length) + ' with unknown size). ' +
      fmt(all.filter((c) => c.topics.length).length) +
      ' have SEC filing text in StockAtlas. We group share classes under one company.';
    $('dates').textContent =
      'Microcaps include companies valued below $300 million on ' +
      data.asOf +
      ' and companies without a reported value. Exclude microcaps shows only known values of at least $300 million. Filing dates may differ.';
    refresh(t);
  }
  window.addEventListener('storage', (e) => {
    if (!data || (e.key !== watchKey && e.key !== null)) return;
    highlighted = new Set(market.storedList(watchKey));
    if (highlightsOnly.checked) {
      refresh(selected?.company?.ticker);
    } else {
      if (selected?.company) bookmarkButton($('bookmark'), selected.company.ticker);
      updateHint();
      redraw();
    }
  });
  start().catch((err) => {
    console.error(err);
    $('total').textContent = 'Couldn’t load the graph. Reload the page to try again.';
  });
})();
