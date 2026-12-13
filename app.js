'use strict';
const $ = (id) => document.getElementById(id);
const icons = {
  search: 'M20 20l-5-5 M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0',
  graph:
    'M9 5a3 3 0 1 0 6 0 3 3 0 1 0-6 0M2 18a3 3 0 1 0 6 0 3 3 0 1 0-6 0M16 18a3 3 0 1 0 6 0 3 3 0 1 0-6 0M10 8l-4 7M14 8l4 7M8 18h8',
  book: 'M12 6Q7 3 2 5v14q5-2 10 1 5-3 10-1V5q-5-2-10 1v14',
  map: 'M3 20V4M3 20h18M7 15h.5M10 9h.5M16 12h.5M19 6h.5M13 16h.5',
  list: 'M8 5h13M8 12h13M8 19h13M3 5h.5M3 12h.5M3 19h.5',
  filter:
    'M3 7h4m4 0h10M3 17h10m4 0h4M7 7a2 2 0 1 0 4 0 2 2 0 1 0-4 0M13 17a2 2 0 1 0 4 0 2 2 0 1 0-4 0',
  fit: 'M3 9V3h6m6 0h6v6m0 6v6h-6m-6 0H3v-6',
};
function icon(name) {
  return (
    '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="' +
    icons[name] +
    '"/></svg>'
  );
}
document.querySelectorAll('[data-i]').forEach((i) => (i.innerHTML = icon(i.dataset.i)));
const esc = (s) =>
  String(s).replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  );
function title(label) {
  const text = label.replace(/-/g, ' ').replace(/^gpu /, 'GPU ');
  return text.charAt(0).toUpperCase() + text.slice(1);
}
const uniq = (xs) => [...new Set(xs)];
const palette = ['#198e80', '#cb7122', '#8552cc', '#dd526f', '#238acb', '#65789f', '#8d7431'];
const vp = $('viewport');
function start(data) {
  const vectors = ActivityVectors.index(data, window.ATLAS_INDEX);
  const engine = window.AtlasEngine(data, vectors?.companies);
  $('mapMethod').textContent = vectors
    ? 'The similarity map uses a language model to compare how companies describe their activities.'
    : 'The similarity map compares words in the passages and gives more weight to uncommon words.';
  const bindSimilar = setupDiscovery(vectors, data, engine, (company, activity) => {
    openNetwork(company.ticker, true);
    select(company.ticker, activity);
  });
  let projection;
  let activeEngine = engine,
    filterKey = '';
  const byTicker = new Map(data.map((c) => [c.ticker, c]));
  const all = data.flatMap((c) => c.activities);
  const industries = uniq(data.map((c) => c.industry)).sort();
  const dot = (c) =>
    '<span class="dot" style="--c:' +
    palette[industries.indexOf(c.industry) % palette.length] +
    '"></span>';
  const link = (a, label) =>
    /^https:\/\/(www\.)?sec\.gov\//.test(a.url)
      ? '<a href="' +
        esc(a.url) +
        '" target="_blank" rel="noopener noreferrer">' +
        esc(label) +
        ' ↗</a>'
      : 'Source unavailable';
  const citation = (a) => {
    const base = a.url.split('#')[0];
    const fragment = encodeURIComponent(a.quote).replace(/-/g, '%2D');
    return link({ ...a, url: base + '#:~:text=' + fragment }, 'Read the passage on SEC.gov');
  };
  const state = {
    view: 'graph',
    selected: byTicker.has('VRT') ? 'VRT' : data[0].ticker,
    activity: null,
    focus: null,
  };
  let root = null,
    showAll = false;
  const bindPin = setupComparison(data, link, (ticker) => openNetwork(ticker, true));
  function openNetwork(ticker, local = false) {
    clearFilters();
    $('query').value = '';
    state.view = 'graph';
    state.selected = ticker;
    state.activity = null;
    state.focus = null;
    root = local ? ticker : null;
    showAll = !local;
    refresh();
  }
  function bestEvidence(c) {
    const query = $('query').value.trim();
    if (!query) {
      if (state.view !== 'graph') return c.activities[0];
      const connected = edges.filter((e) => e.c === c);
      const degree = (a) => edges.filter((e) => e.a.label === a.label).length;
      return connected.map((e) => e.a).sort((a, b) => degree(b) - degree(a))[0] || c.activities[0];
    }
    const winner = activeEngine.evidence(query, c.ticker);
    return (
      c.activities.find((a) => winner && a.label === winner.label && a.quote === winner.quote) ||
      c.activities[0]
    );
  }
  $('all').onclick = () => {
    if (root) {
      root = null;
      showAll = false;
    } else showAll = !showAll;
    state.focus = null;
    refresh();
  };
  let rows = [],
    nodes = [],
    edges = [],
    scale = 1,
    pan = [0, 0],
    drag,
    ignore = false;
  const controls = ['industry', 'role', 'activity'];
  function options(name, values, placeholder) {
    $(name).add(new Option(placeholder, ''));
    uniq(values)
      .sort()
      .forEach((v) => $(name).add(new Option(name === 'activity' ? title(v) : v, v)));
    $(name).onchange = () => refresh(true);
  }
  options('industry', industries, 'All industries');
  options(
    'role',
    all.map((a) => a.role),
    'All roles',
  );
  options(
    'activity',
    all.map((a) => a.label),
    'All activities',
  );
  $('coverage').textContent =
    data.length +
    ' companies and ' +
    all.length +
    ' activities from selected annual reports filed with the U.S. Securities and Exchange Commission (SEC). FY is the fiscal year covered by a report. Open the filing to check the context.';
  $('sources').innerHTML = data
    .flatMap((c) => [
      ...new Map(
        c.activities.map((a) => [a.url, link(a, c.ticker + ' · ' + c.name + ' · ' + a.date)]),
      ).values(),
    ])
    .join('');
  $('info').onclick = () => $('about').showModal();
  $('filters').onclick = () => ($('filterpanel').hidden = !$('filterpanel').hidden);
  document.addEventListener('click', (e) => {
    if (!e.target.closest('#filters,#filterpanel')) $('filterpanel').hidden = true;
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') $('filterpanel').hidden = true;
    if (e.key === '/' && !document.querySelector('dialog[open]') && e.target !== $('query')) {
      e.preventDefault();
      $('query').focus();
    }
  });
  function clearFilters() {
    controls.forEach((k) => ($(k).value = ''));
    $('filterpanel').hidden = true;
  }
  $('reset').onclick = () => {
    clearFilters();
    refresh(true);
  };
  $('clear').onclick = () => {
    clearFilters();
    $('query').value = '';
    refresh(true);
  };
  $('query').oninput = () => refresh(true);
  document.querySelectorAll('[data-view]').forEach(
    (btn) =>
      (btn.onclick = () => {
        state.view = btn.dataset.view;
        root = null;
        refresh();
      }),
  );
  function refresh(reset = false) {
    if (reset) root = null;
    const q = $('query').value.trim();
    // Filter activity records before retrieval so a query never relies
    // on a hidden role or an unrelated passage from the same company.
    const nextKey = JSON.stringify(controls.map((k) => $(k).value));
    const eligible = data
      .filter((c) => !$('industry').value || $('industry').value === c.industry)
      .map((c) => ({
        ...c,
        activities: c.activities.filter(
          (a) =>
            (!$('role').value || $('role').value === a.role) &&
            (!$('activity').value || $('activity').value === a.label),
        ),
      }))
      .filter((c) => c.activities.length);
    if (filterKey !== nextKey) {
      filterKey = nextKey;
      activeEngine = controls.some((k) => $(k).value) ? window.AtlasEngine(eligible) : engine;
    }
    if (q) {
      const byId = new Map(eligible.map((c) => [c.ticker, c]));
      rows = activeEngine.search(q).map((t) => byId.get(t));
    } else rows = eligible;
    if (reset) $('results').scrollTop = 0;
    if (root) {
      const labels = new Set(byTicker.get(root).activities.map((a) => a.label));
      rows = rows.filter((c) => c.activities.some((a) => labels.has(a.label)));
    }
    const filters = controls.filter((k) => $(k).value).length;
    $('filters').classList.toggle('on', filters > 0);
    $('filters').innerHTML = icon('filter') + ' Filters' + (filters ? ' (' + filters + ')' : '');
    if (reset || !rows.some((c) => c.ticker === state.selected)) {
      state.selected = rows[0]?.ticker;
      state.activity = null;
      state.focus = null;
    }
    if (state.view !== 'graph') state.focus = null;
    const list = state.view === 'list';
    $('heading').textContent = {
      list: 'Search results',
      map: 'Similarity map',
      graph: 'Company network',
    }[state.view];
    if (root) $('heading').textContent = root + ' connections';
    $('scope').hidden = state.view !== 'graph' || !!q || !!filters;
    $('all').textContent = root ? 'Full network' : showAll ? 'Shared activities' : 'All activities';
    $('count').textContent =
      rows.length +
      (rows.length === 1 ? ' company' : ' companies') +
      '  ·  ' +
      uniq(rows.flatMap((c) => c.activities.map((a) => a.label))).length +
      ' activities';
    $('empty').hidden = !!rows.length;
    $('results').hidden = !list || !rows.length;
    for (const el of [vp, $('zoom'), $('legend')]) el.hidden = list || !rows.length;
    document.querySelectorAll('[data-view]').forEach((b) => {
      b.classList.toggle('active', b.dataset.view === state.view);
      b.setAttribute('aria-pressed', b.dataset.view === state.view);
    });
    if (!rows.length) {
      $('detail').innerHTML =
        '<h2>No company selected</h2><p>Search for an activity such as cooling, power or networking.</p>';
      return;
    }
    if (!list) {
      layout();
      if (!nodes.some((n) => n.c?.ticker === state.selected)) {
        showAll = true;
        $('all').textContent = 'Shared activities';
        layout();
      }
    }
    paint();
  }
  function select(ticker, activity = null) {
    state.selected = ticker;
    state.activity = activity;
    state.focus = null;
    if (
      state.view === 'graph' &&
      activity &&
      !edges.some((e) => e.c.ticker === ticker && e.a === activity)
    ) {
      showAll = true;
      refresh();
      return;
    }
    paint();
  }
  function paint() {
    const c = rows.find((c) => c.ticker === state.selected);
    if (state.view === 'list') {
      $('results').innerHTML = rows
        .map((r, i) => {
          const a = bestEvidence(r);
          return (
            '<button class="row ' +
            (r === c ? 'chosen' : '') +
            '"><span><span class="rank">' +
            (i + 1) +
            '</span>' +
            dot(r) +
            ' ' +
            esc(r.name) +
            '<small>' +
            esc(title(a.label)) +
            ' · ' +
            esc(a.role) +
            '</small><span class="snippet">“' +
            esc(a.quote) +
            '”</span></span><span class="ticker">' +
            esc(r.ticker) +
            '</span></button>'
          );
        })
        .join('');
      [...$('results').children].forEach((b, i) => (b.onclick = () => select(rows[i].ticker)));
    } else {
      const hot = (e) =>
        state.focus
          ? e.a.label === state.focus
          : e.c.ticker === c.ticker && (!state.activity || state.activity === e.a);
      for (const n of nodes) {
        n.el.classList.toggle('selected', state.focus ? n.label === state.focus : n.c === c);
        n.el.classList.toggle(
          'near',
          edges.some((e) => hot(e) && (e.from === n || e.to === n)),
        );
      }
      edges.forEach((e) => e.path.classList.toggle('hot', hot(e)));
    }
    $('workspace').classList.remove('routing');
    const d = $('detail');
    d.scrollTop = 0;
    if (state.focus) {
      const matches = edges.filter((e) => e.a.label === state.focus);
      d.innerHTML =
        '<div class="overline">Business activity</div><h2>' +
        esc(title(state.focus)) +
        '</h2><p>Select a company to read the passage about this activity.</p>' +
        matches
          .map(
            (e) =>
              '<button class="row">' + esc(e.c.name) + ' <small>' + esc(e.a.role) + '</small></button>',
          )
          .join('');
      d.querySelectorAll('button').forEach(
        (b, i) => (b.onclick = () => select(matches[i].c.ticker, matches[i].a)),
      );
      return;
    }
    const active = state.activity || bestEvidence(c);
    const query = $('query').value.trim();
    const match = query && activeEngine.evidence(query, c.ticker);
    const evidenceHeading =
      !query || match === active
        ? 'SEC filing passage'
        : match
          ? 'Another SEC filing passage'
          : 'Example from the filing';
    const partial =
      byTicker.get(c.ticker).activities.length > c.activities.length || rows.length < data.length;
    const peers = rows.filter((r) => r !== c && r.activities.some((a) => a.label === active.label));
    d.innerHTML =
      '<div class="pair"><div class="overline">Company details</div><button id="pin"></button></div><div class="ident"><span class="ticker">' +
      esc(c.ticker) +
      '</span>' +
      dot(c) +
      '<small>' +
      esc(c.industry) +
      '</small></div><h2>' +
      esc(c.name) +
      '</h2><button id="nearby">Explore ' +
      esc(c.ticker) +
      ' connections</button><h3>Business activities</h3>' +
      c.activities
        .map(
          (a) =>
            '<button class="row ' +
            (active === a ? 'chosen' : '') +
            '"><span>' +
            esc(title(a.label)) +
            '</span><small>' +
            esc(a.role) +
            '</small></button>',
        )
        .join('') +
      '<h3>' +
      evidenceHeading +
      '</h3><div class="evidence"><div class="pair"><b>Form 10-K</b><small>' +
      esc(active.date) +
      '</small></div><blockquote>“' +
      esc(active.quote) +
      '”</blockquote>' +
      citation(active) +
      '</div>' +
      (peers.length
        ? '<h3>Other companies mentioning ' +
          esc(title(active.label)) +
          '</h3>' +
          peers
            .map(
              (r) =>
                '<button class="row peer">' +
                esc(r.name) +
                ' <small>' +
                esc(r.ticker) +
                '</small></button>',
            )
            .join('')
        : '') +
      (partial ? '<button id="expand" class="row">Show in full network ↗</button>' : '') +
      '<hr><label>Find links through shared activities<select id="target"><option value="">Choose a company…</option></select></label><div id="path"></div>';
    bindPin(c.ticker);
    bindSimilar(c, active);
    $('nearby').onclick = () => openNetwork(c.ticker, true);
    d.querySelectorAll('.row:not(.peer)').forEach(
      (b, i) => (b.onclick = () => select(c.ticker, c.activities[i])),
    );
    d.querySelectorAll('.peer').forEach(
      (b, i) =>
        (b.onclick = () =>
          select(
            peers[i].ticker,
            peers[i].activities.find((a) => a.label === active.label),
          )),
    );
    if ($('expand'))
      $('expand').onclick = () => {
        root = null;
        showAll = true;
        clearFilters();
        $('query').value = '';
        state.view = 'graph';
        state.activity = active;
        refresh();
      };
    const target = $('target');
    data.filter((r) => r.ticker !== c.ticker).forEach((r) => target.add(new Option(r.name, r.ticker)));
    target.onchange = () => {
      const path = target.value ? engine.path(c.ticker, target.value) : [];
      const incomplete =
        path.some((t, i) => i % 2 === 0 && !rows.some((c) => c.ticker === t)) ||
        (state.view === 'graph' && path.some((t, i) => i % 2 && !edges.some((e) => e.a.label === t)));
      if (path.length && incomplete && (root || $('query').value || controls.some((k) => $(k).value))) {
        openNetwork(c.ticker);
        $('target').value = target.value;
        $('target').onchange();
        return;
      }
      if (state.view === 'graph') {
        $('workspace').classList.toggle('routing', !!path.length);
        nodes.forEach((n) => n.el.classList.toggle('route', path.includes(n.label || n.c.ticker)));
        edges.forEach((e) => {
          const i = path.indexOf(e.c.ticker);
          e.path.classList.toggle(
            'route',
            i >= 0 && (path[i - 1] === e.a.label || path[i + 1] === e.a.label),
          );
        });
      }
      $('path').innerHTML = !target.value
        ? ''
        : path.length
          ? '<p>Fewest steps through shared activities in this sample</p>' +
            path
              .map((s, i) =>
                i % 2
                  ? '<small>↓ ' + esc(title(s)) + '</small>'
                  : '<button class="row" data-step="' + i + '">' + esc(s) + '</button>',
              )
              .join('')
          : '<p>The activities in this sample don’t connect these companies.</p>';
      $('path')
        .querySelectorAll('button')
        .forEach(
          (b) =>
            (b.onclick = () => {
              const i = +b.dataset.step,
                t = path[i];
              root = null;
              showAll = true;
              clearFilters();
              $('query').value = '';
              state.view = 'graph';
              state.selected = t;
              state.focus = null;
              state.activity = byTicker.get(t).activities.find((a) => a.label === path[i ? i - 1 : 1]);
              refresh();
            }),
        );
    };
  }
  function layout() {
    nodes = [];
    edges = [];
    $('nodes').replaceChildren();
    $('links').replaceChildren();
    const narrow = vp.clientWidth < 540;
    const map = state.view === 'map';
    if (map && !projection) projection = engine.map();
    const shared =
      !map && !showAll && !root && !$('query').value.trim() && !controls.some((k) => $(k).value);
    const counts = new Map();
    for (const r of rows)
      for (const l of uniq(r.activities.map((a) => a.label))) counts.set(l, (counts.get(l) || 0) + 1);
    if (shared) {
      const connected = rows.filter((r) => r.activities.some((a) => counts.get(a.label) > 1));
      if (connected.length) {
        $('count').textContent =
          connected.length +
          ' of ' +
          data.length +
          ' companies · ' +
          [...counts.values()].filter((n) => n > 1).length +
          ' shared activities';
      }
    }
    $('legend').innerHTML = map
      ? vectors
        ? '<span>Similar activities appear closer together</span>'
        : '<span>Similar wording appears closer together</span>'
      : '<span><span class="dot"></span> Company</span><span>' + icon('graph') + ' Activity</span>';
    function node(c, label) {
      const el = document.createElement('button');
      el.className = 'node' + (c ? '' : ' topic');
      el.innerHTML = c ? dot(c) + esc(c.ticker) : icon('graph') + esc(title(label));
      el.title = c ? c.name + ' • ' + c.industry : label;
      el.setAttribute('aria-label', el.title);
      $('nodes').append(el);
      const n = { c, label, el, w: el.offsetWidth, h: el.offsetHeight };
      el.onclick = () => {
        if (ignore) return;
        if (c) select(c.ticker);
        else {
          state.focus = label;
          paint();
        }
      };
      nodes.push(n);
      return n;
    }
    const hubs = new Map();
    rows.forEach((c) => {
      const acts =
        shared && [...counts.values()].some((n) => n > 1)
          ? c.activities.filter((a) => counts.get(a.label) > 1)
          : c.activities;
      if (!acts.length) return;
      const from = node(c);
      if (map) return;
      acts.forEach((a) => {
        if (!hubs.has(a.label)) hubs.set(a.label, node(null, a.label));
        const hit = document.createElementNS('http://www.w3.org/2000/svg', 'path');
        const path = hit.cloneNode();
        hit.setAttribute('class', 'hit');
        path.setAttribute('class', 'edge');
        hit.onclick = () => {
          if (!ignore) select(c.ticker, a);
        };
        $('links').append(hit, path);
        edges.push({ from, to: hubs.get(a.label), c, a, hit, path });
      });
    });
    // Choose a deterministic arrangement that avoids hiding an edge behind
    // a third label. Evaluate fewer starts on large or actively filtered graphs.
    let best = Infinity,
      positions;
    // Give disconnected sets their own gravity centers so unrelated clusters
    // do not settle on top of each other.
    const groups = [];
    const seen = new Set();
    if (!map)
      for (const first of nodes) {
        if (seen.has(first)) continue;
        const group = new Set([first]);
        for (const n of group) {
          seen.add(n);
          for (const { from, to } of edges) {
            if (from === n) group.add(to);
            if (to === n) group.add(from);
          }
        }
        groups.push(group);
      }
    groups.sort((a, b) => b.size - a.size);
    groups.forEach((group, i) => {
      const t = (i * 2 * Math.PI) / groups.length;
      for (const n of group) {
        n.cx = groups.length === 1 ? 0 : Math.cos(t) * (narrow ? 110 : 290);
        n.cy = groups.length === 1 ? 0 : Math.sin(t) * (narrow ? 285 : 180);
      }
    });
    // Stable opening coordinates for the bundled shared-activity network.
    // Edges always come from evidence. Changes to the node set use the solver.
    const overview = {
      LRCX: [58, 12],
      KLAC: [224, 14],
      AMAT: [263, 171],
      INTC: [53, 172],
      'semiconductor-manufacturing': [144, 91],
      'ethernet-switching': [465, 18],
      ANET: [380, 120],
      AVGO: [552, 116],
      'data-center-networking': [459, 238],
      NVDA: [667, 85],
      GLW: [116, 285],
      MRVL: [259, 351],
      CIEN: [402, 422],
      'data-center-interconnection': [125, 437],
      EQIX: [126, 562],
      'data-center-colocation': [306, 608],
      DLR: [485, 577],
      DELL: [623, 303],
      'data-center-servers': [803, 208],
      SMCI: [974, 114],
      'liquid-cooling': [990, 271],
      MOD: [899, 401],
      'data-center-cooling': [680, 474],
      VRT: [707, 590],
      'backup-power': [895, 565],
      GNRC: [1070, 460],
      CAT: [1070, 624],
    };
    const anchored =
      shared &&
      !narrow &&
      nodes.length === Object.keys(overview).length &&
      nodes.every((n) => Object.hasOwn(overview, n.label || n.c?.ticker));
    if (anchored) positions = nodes.map((n) => overview[n.label || n.c.ticker]);
    const attempts = anchored ? 0 : map ? 1 : nodes.length > 34 ? 4 : shared ? 20 : 4;
    for (let trial = 0; trial < attempts; trial++) {
      let seed = trial;
      nodes.forEach((n, i) => {
        seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
        const t = (trial ? seed / 4294967296 : i / nodes.length) * 2 * Math.PI;
        const p = map ? projection[n.c.ticker] : null;
        n.x = p ? (p[0] - 0.5) * 820 : Math.cos(t) * 320;
        n.y = p ? (p[1] - 0.5) * 500 : Math.sin(t) * 220;
      });
      // Springs pull each issuer toward its activity hubs. Resolve label boxes separately.
      for (let step = 0; step < (map ? 35 : 220); step++) {
        const rate = 1 - step / 220;
        if (!map) {
          for (const n of nodes) {
            n.x += (n.cx - n.x) * (narrow ? 0.027 : 0.009) * rate;
            n.y += (n.cy - n.y) * (narrow ? 0.008 : 0.018) * rate;
          }
          for (const { from: u, to: v } of edges) {
            const dx = v.x - u.x,
              dy = v.y - u.y;
            const k = 0.1 * rate * (1 - 158 / (Math.hypot(dx, dy) || 1));
            u.x += dx * k;
            v.x -= dx * k;
            u.y += dy * k;
            v.y -= dy * k;
          }
        }
        nodes.forEach((u, i) => {
          for (let j = 0; j < i; j++) {
            const v = nodes[j],
              dx = u.x - v.x || 0.01,
              dy = u.y - v.y || 0.01;
            const r = Math.max(1, Math.hypot(dx, dy));
            const k = map ? 0 : rate * Math.min(1, 38000 / (r * r * r));
            let x = k * dx,
              y = k * dy;
            const ox = (u.w + v.w) / 2 + 20 - Math.abs(dx),
              oy = 68 - Math.abs(dy);
            if (ox > 0 && oy > 0) {
              if (ox < oy) x += Math.sign(dx) * ox * 0.51;
              else y += Math.sign(dy) * oy * 0.51;
            }
            u.x += x;
            v.x -= x;
            u.y += y;
            v.y -= y;
          }
        });
      }
      const cost = layoutCost(nodes, edges, vp.clientWidth / vp.clientHeight);
      if (cost < best) {
        best = cost;
        positions = nodes.map((n) => [n.x, n.y]);
      }
    }
    nodes.forEach((n, i) => {
      [n.x, n.y] = positions[i];
    });
    position();
    fit();
    if (narrow && scale < 0.74) {
      // Start at a readable scale around the selection. Fit still shows the complete graph.
      const center = nodes.find((n) => n.c?.ticker === state.selected) || nodes[0];
      scale = 0.74;
      pan = [vp.clientWidth / 2 - center.x * scale, vp.clientHeight / 2 - center.y * scale];
      transform();
    }
  }
  function layoutCost(nodes, edges, aspect) {
    const side = (a, b, c) => (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
    let penalty = 0;
    for (let i = 0; i < edges.length; i++) {
      const { from: a, to: b } = edges[i];
      for (let j = 0; j < i; j++) {
        const { from: c, to: d } = edges[j];
        if (side(a, b, c) * side(a, b, d) < 0 && side(c, d, a) * side(c, d, b) < 0) penalty += 4;
      }
      for (const n of nodes) {
        if (n === a || n === b) continue;
        const x = (a.x - n.x) / (n.w / 2 + 10),
          y = (a.y - n.y) / (n.h / 2 + 10);
        const dx = (b.x - a.x) / (n.w / 2 + 10),
          dy = (b.y - a.y) / (n.h / 2 + 10);
        const t = Math.max(0, Math.min(1, -(x * dx + y * dy) / (dx * dx + dy * dy || 1)));
        if (Math.hypot(x + t * dx, y + t * dy) < 1.2) penalty += 10;
      }
    }
    const span = (k) => Math.max(...nodes.map((n) => n[k])) - Math.min(...nodes.map((n) => n[k]));
    return penalty + Math.max(span('x') / aspect, span('y')) / 500;
  }
  function position() {
    for (const n of nodes) {
      n.el.style.left = n.x + 'px';
      n.el.style.top = n.y + 'px';
    }
    for (const { from: u, to: v, hit, path } of edges) {
      const d = 'M' + u.x + ' ' + u.y + ' L' + v.x + ' ' + v.y;
      hit.setAttribute('d', d);
      path.setAttribute('d', d);
    }
  }
  function transform() {
    $('world').style.transform = 'translate(' + pan[0] + 'px,' + pan[1] + 'px) scale(' + scale + ')';
    $('fit').textContent = Math.round(scale * 100) + '%';
  }
  function fit() {
    if (!nodes.length || vp.hidden) return;
    const left = Math.min(...nodes.map((n) => n.x - n.w / 2)),
      right = Math.max(...nodes.map((n) => n.x + n.w / 2));
    const top = Math.min(...nodes.map((n) => n.y - n.h / 2)),
      bottom = Math.max(...nodes.map((n) => n.y + n.h / 2));
    scale = Math.min(
      1.2,
      (vp.clientWidth - 48) / (right - left),
      (vp.clientHeight - (window.innerWidth <= 820 ? 18 : 168)) / (bottom - top),
    );
    scale = Math.max(0.1, scale);
    pan = [
      (vp.clientWidth - scale * (left + right)) / 2,
      (vp.clientHeight - scale * (top + bottom)) / 2 + 5,
    ];
    transform();
  }
  function zoom(delta, x = vp.clientWidth / 2, y = vp.clientHeight / 2) {
    const next = Math.min(3, Math.max(0.1, scale * delta));
    pan = [x + ((pan[0] - x) * next) / scale, y + ((pan[1] - y) * next) / scale];
    scale = next;
    transform();
  }
  $('fit').onclick = fit;
  $('plus').onclick = () => zoom(1.25);
  $('minus').onclick = () => zoom(0.8);
  $('recenter').onclick = () => {
    layout();
    paint();
  };
  vp.onwheel = (e) => {
    e.preventDefault();
    const r = vp.getBoundingClientRect();
    zoom(Math.exp(-e.deltaY * 0.002), e.clientX - r.left, e.clientY - r.top);
  };
  vp.onpointerdown = (e) => {
    if (e.button !== 0) return;
    ignore = false;
    drag = { x: e.clientX, y: e.clientY, node: nodes.find((n) => n.el.contains(e.target)) };
    e.target.setPointerCapture(e.pointerId);
  };
  vp.onpointermove = (e) => {
    if (!drag) return;
    const dx = e.clientX - drag.x,
      dy = e.clientY - drag.y;
    if (!ignore && Math.hypot(dx, dy) < 4) return;
    ignore = true;
    drag.x = e.clientX;
    drag.y = e.clientY;
    if (drag.node) {
      drag.node.x += dx / scale;
      drag.node.y += dy / scale;
      position();
    } else {
      pan[0] += dx;
      pan[1] += dy;
      transform();
    }
  };
  vp.onpointercancel = vp.onpointerup = () => {
    drag = null;
    setTimeout(() => (ignore = false), 0);
  };
  window.addEventListener('resize', () => {
    if (!vp.hidden) {
      layout();
      paint();
    }
  });
  refresh();
}
async function boot() {
  try {
    const data = window.STOCKATLAS_DATA || (await (await fetch('data.json')).json());
    if (!window.STOCKATLAS_DATA) {
      try {
        window.ATLAS_INDEX = await (await fetch('neural/index.json')).json();
      } catch (_) {}
    }
    start(data);
  } catch (error) {
    $('detail').textContent =
      'Could not open the dataset. Open StockAtlas.html or serve this directory over HTTP.';
    console.error(error);
  }
}
boot();
