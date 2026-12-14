'use strict';
const $ = (id) => document.getElementById(id);
const esc = (str) =>
  String(str).replace(
    /[<>&"']/g,
    (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&#39;' })[c],
  );
const icon = (name, size = 18) =>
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
const btn = (a, label, cls = '') =>
  '<button class="' + cls + '" data-action="' + a + '">' + label + '</button>';
const opts = (list, value) =>
  list
    .map(
      ([id, name]) =>
        '<option value="' +
        esc(id) +
        '" ' +
        (id === value ? 'selected' : '') +
        '>' +
        esc(name) +
        '</option>',
    )
    .join('');
const state = {
  t: '',
  view: 'home',
  charts: false,

  sector: '',
  scope: '',
  mode: 'keyword',

  micro: false,
  filings: false,
  page: 0,
  sort: 'ticker',
};
let catalog,
  companies,
  peers = [],
  searchRows = [],
  queryId = 0,
  timer,
  toastTimer,
  revision = 0;
const money = (n) =>
  n > 0
    ? '$' +
      new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 }).format(n)
    : 'Unknown';
const micro = (c) => market.micro(c, catalog.ceiling);
const coverage = (c) => c.topics.length > 0;
const pageSize = 30;
let saved = [],
  picks = [];
const details = new Map();
const get = async (path) => {
  const r = await fetch('/api/' + path);
  if (!r.ok)
    throw Error((await r.json().catch(() => null))?.error || 'Could not load data. Try again.');
  return r.json();
};
async function detail(t) {
  if (!details.has(t)) details.set(t, await get('company/' + encodeURIComponent(t)));
  return details.get(t);
}
function notify(text) {
  $('toast').textContent = text;
  $('toast').hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => ($('toast').hidden = true), 3400);
}
window.addEventListener('unhandledrejection', (e) => notify(e.reason.message));
const lightMarks = new Set(
  'AAPL ABBV ACGL ADI ADSK AIG ALB ALL AMP ANET APH APP ARE ATO AWK AXON BA BAX CBOE CDNS CEG CSX CTAS DD DDOG DGX DHI DIS DXCM ETN EXPE FANG FAST GNRC HPQ HSY IBM ILMN INCY INTC JBL KKR KR LEN LITE LMT LRCX MRVL MS NDSN NKE NTAP OKTA PLTR PM RCL REGN RJF SLB STT SWKS SYY TFC UBER ULTA UNH V VRT VRTX VST WSM WYNN'.split(
    ' ',
  ),
);
const logo = (t) =>
  '<span class="logo ' +
  (lightMarks.has(t) ? 'lightMark' : '') +
  '" data-symbol="' +
  t +
  '">' +
  (companies[t].logo ? '<img src="/assets/logos/' + t + '.png" alt="">' : esc(t.slice(0, 2))) +
  '</span>';
const savedButton = (t) =>
  '<button class="bookmark ' +
  (saved.includes(t) ? 'on' : '') +
  '" data-save="' +
  t +
  '" aria-label="' +
  (saved.includes(t) ? 'Remove ' + t + ' from' : 'Add ' + t + ' to') +
  ' watchlist">' +
  icon('Bookmark', 20) +
  '</button>';
const identity = (t) =>
  logo(t) +
  '<span class="identity"><b>' +
  t +
  '</b><small>' +
  esc(companies[t].name) +
  '</small></span>';
function listSource() {
  if (state.view === 'explore') return peers;
  if (state.view === 'saved')
    return saved.filter((t) => Object.hasOwn(companies, t)).map((t) => companies[t]);
  return catalog.companies;
}

function filteredRows(source, filters) {
  return source.filter((row) => {
    const company = companies[row.ticker];
    return (
      (!filters.sector || company.sector === filters.sector) &&
      (!filters.scope || company.topics.includes(filters.scope)) &&
      (!filters.micro || micro(company)) &&
      (!filters.filings || (state.view === 'explore' ? row.evidence : coverage(company)))
    );
  });
}

function listControls(source, rows) {
  const research = state.view === 'explore';
  const noun = source.length === 1 ? 'company' : 'companies';
  const filingHelp = research
    ? coverage(companies[state.t])
      ? 'Show only companies whose annual reports you can compare with ' + state.t + '’s.'
      : 'StockAtlas has no SEC filing text for ' + state.t + ', so it cannot compare filing text.'
    : 'Show only companies with passages from SEC annual reports in StockAtlas.';
  const active = state.sector || state.scope || state.micro || state.filings;
  function checkbox(key, label, title) {
    const checked = state[key];
    const possible = checked ? rows.length : filteredRows(source, { ...state, [key]: true }).length;
    return `<label class="criterion" title="${esc(title)}">
      <input data-filter="${key}" aria-label="${label}" ${key === 'filings' ? 'aria-describedby="filingHelp"' : ''} type="checkbox" ${checked ? 'checked' : ''} ${!checked && !possible ? 'disabled' : ''}>
      ${label}${checked ? '' : '<small>' + fmt(possible) + '</small>'}</label>`;
  }
  const tags = [
    ['sector', 'Sector'],
    ['scope', 'Topic'],
  ]
    .filter(([key]) => state[key])
    .map(
      ([key, name]) =>
        `<button class="tag" data-clear="${key}" aria-label="Remove ${name.toLowerCase()} filter ${esc(state[key])}">${esc(state[key])}${icon('X', 14)}</button>`,
    );
  return `<div class="criteria" role="group" aria-label="Filter results">
    ${checkbox('micro', 'Microcaps', 'Under $300 million or unknown market cap')}
    ${checkbox('filings', 'With SEC filing text', filingHelp)}
    ${tags.join('')}
    <div class="listTotal"><span id="resultCount" role="status"><b>${fmt(rows.length)}</b>${active ? ' of ' + fmt(source.length) : ''} ${noun}</span>
    ${active ? btn('resetFilters', 'Clear all', 'subtle') : ''}</div></div>
    <span id="filingHelp" hidden>${esc(filingHelp)}</span>`;
}
function updateCounts() {
  $('savedCount').textContent = saved.length || '';
  $('pickCount').textContent = picks.length || '';
  try {
    localStorage.setItem('atlas-watch', JSON.stringify(saved));
    localStorage.setItem('atlas-picks', JSON.stringify(picks));
  } catch {}
}
function syncURL(push = false) {
  document.querySelector('.graphlink').href = state.t
    ? '/network?from=' + encodeURIComponent(state.t)
    : '/network';
  const url = new URL(location.href);
  url.search = '';
  if (state.t) url.searchParams.set('company', state.t);
  const q = $('q').value.trim();
  if (state.mode === 'relationships' && q) {
    url.searchParams.set('trace', q);
    if (trace.range !== 'all') url.searchParams.set('range', trace.range);
    if (trace.direction !== 'any') url.searchParams.set('direction', trace.direction);
    if (trace.asOf) url.searchParams.set('asOf', trace.asOf);
    if (trace.result) url.searchParams.set('result', trace.result);
  }
  if (['directory', 'saved'].includes(state.view)) url.searchParams.set('view', state.view);
  if (state.view === 'saved' && state.charts) url.searchParams.set('display', 'charts');
  if (state.sector) url.searchParams.set('sector', state.sector);
  if (state.scope) url.searchParams.set('topic', state.scope);
  for (const key of ['micro', 'filings']) if (state[key]) url.searchParams.append('show', key);
  if (state.page) url.searchParams.set('page', state.page + 1);
  if (state.sort === 'cap') url.searchParams.set('sort', 'cap');
  history[push ? 'pushState' : 'replaceState']({}, '', url);
  const label = { explore: state.t, saved: 'Watchlist', directory: 'Companies' }[state.view];
  document.title = label ? label + ' · StockAtlas' : 'StockAtlas';
}
function requestedView(params, company) {
  const view = params.get('view');
  return ['directory', 'saved'].includes(view) ? view : company ? 'explore' : 'home';
}

function showView(view) {
  document.body.classList.toggle('listing', view !== 'explore');
  document.body.classList.toggle('home', view === 'home');
  document.querySelectorAll('nav [data-view]').forEach((button) => {
    button.classList.toggle('active', button.dataset.view === view);
  });
}

function fromURL() {
  const p = new URLSearchParams(location.search);
  state.t = Object.hasOwn(companies, p.get('company')) ? p.get('company') : '';
  state.view = requestedView(p, state.t);
  state.charts = state.view === 'saved' && p.get('display') === 'charts';
  state.scope = Object.hasOwn(catalog.topics, p.get('topic')) ? p.get('topic') : '';
  const sector =
    p.get('sector') === 'Telecommunications' ? 'Communication Services' : p.get('sector');
  state.sector = catalog.companies.some((c) => c.sector === sector) ? sector : '';
  const show = p.getAll('show');
  state.micro = show.includes('micro');
  state.filings = show.includes('filings');
  state.page = Math.max(0, parseInt(p.get('page')) - 1 || 0);
  state.sort = p.get('sort') === 'cap' ? 'cap' : 'ticker';
  clearSearch();
  if (p.get('trace')) {
    state.mode = 'relationships';
    trace.range = ['direct', 'indirect'].includes(p.get('range')) ? p.get('range') : 'all';
    trace.direction = ['upstream', 'downstream'].includes(p.get('direction'))
      ? p.get('direction')
      : 'any';
    trace.asOf = /^\d{4}-\d{2}-\d{2}$/.test(p.get('asOf')) ? p.get('asOf') : '';
    $('q').value = p.get('trace').slice(0, 300);
    $('q').focus();
    search();
    trace.result = p.get('result');
  }
  refresh();
}
function source(f, quoted = false) {
  const fragment = quoted ? '#:~:text=' + encodeURIComponent(f.quote).replace(/-/g, '%2D') : '';
  const when = f.period.startsWith('FY')
    ? f.period
    : new Date(f.period + 'T12:00:00Z').toLocaleDateString('en-US', {
        month: 'short',
        day: 'numeric',
        year: 'numeric',
        timeZone: 'UTC',
      });
  return (
    '<a class="source" href="' +
    esc(f.url + fragment) +
    '" target="_blank" rel="noopener noreferrer">' +
    icon('FileText', 15) +
    (f.period.startsWith('FY') ? 'Annual report · ' : 'Annual report filed ') +
    esc(when) +
    icon('ArrowUpRight', 14) +
    '</a>'
  );
}
function citation(e, withTopic = true) {
  const auto = e.role === 'mentions';
  return (
    '<article class="citation">' +
    (withTopic ? '<strong>' + esc(e.topic) + '</strong>' : '') +
    '<div class="kind">' +
    (auto
      ? 'Automatic match · Check the company’s role in the filing'
      : 'Reviewed activity · ' + esc(e.ticker) + ' ' + esc(e.role) + ' ' + esc(e.topic)) +
    '</div><blockquote>' +
    (auto ? '…' : '“') +
    esc(e.quote) +
    (auto ? '…' : '”') +
    '</blockquote>' +
    source(e, true) +
    '</article>'
  );
}
function navigate(view, t = state.t, scope = '', hit = null) {
  $('modal').close();
  clearSearch();
  hidePops();
  Object.assign(state, {
    view,
    t: view === 'home' ? '' : t,
    scope,
    sector: '',
    page: 0,
    micro: false,
    filings: false,
    sort: 'ticker',
  });
  syncURL(true);
  refresh(hit);
}
function openCompany(t, hit) {
  navigate('explore', t, '', hit);
}
async function refresh(hit) {
  const id = ++revision;
  const research = state.view === 'explore';
  showView(state.view);
  updateCounts();
  syncURL();
  window.scrollTo(0, 0);
  $('workspace').scrollTop = 0;
  if (research) {
    $('directory').innerHTML = '<p class="note">Loading similar companies…</p>';
    $('detail').scrollTop = 0;
    $('detail').innerHTML = '';
    peers = [];
    try {
      const [rows, record] = await Promise.all([get('peers/' + state.t), detail(state.t)]);
      if (id !== revision) return;
      peers = rows;
      renderDetail(record);
      if (hit) showEvidence(hit.topic, hit.id);
    } catch (e) {
      if (id === revision)
        $('directory').innerHTML =
          '<p>' + esc(e.message) + '</p>' + btn('retry', 'Retry', 'outline');
      return;
    }
  }
  directory();
}
function renderDetail({ company: c, evidence }) {
  const t = c.ticker;
  const facts = [
    ['Market cap', money(c.cap)],
    ['Added from SEC', c.added],
    ['Sector', c.sector],
    ['Industry', c.industry],
    ['Based on', c.classificationSource],
    ['Subindustry', c.subindustry !== c.industry ? c.subindustry : ''],
    [c.location ? 'Headquarters' : 'Country', c.location || c.country],
    ['Other tickers', c.aliases],
  ];
  const links =
    '<a class="source" target="_blank" rel="noopener" href="https://www.sec.gov/edgar/browse/?CIK=' +
    c.cik +
    '">Open SEC.gov ' +
    icon('ArrowUpRight', 14) +
    '</a>';
  $('detail').innerHTML = `
    <div class="profile">${identity(t)}${savedButton(t)}</div>
    <div class="meta">${esc([c.exchange, !c.cap ? 'Market cap unknown' : micro(c) ? 'Microcap' : '', c.country].filter(Boolean).join(' · '))}</div>
    <button class="phoneFacts" data-action="facts">${esc([money(c.cap), c.industry].join(' · '))}${icon('ChevronRight', 14)}</button>
    <div class="actions">${btn('pick', icon('GitCompareArrows', 16) + 'Compare', 'primary')}
    <a class="outline" href="/network?company=${t}&amp;from=${t}">${icon('Network', 16)}View graph</a></div>
    <button class="traceLaunch" data-mode="relationships" data-query="${t}">${icon('Route', 16)}Trace business links${icon('ChevronRight', 15)}</button>
    <div class="bio"><dl>${facts
      .filter((x) => x[1])
      .map(([k, v]) => '<dt>' + k + '</dt><dd>' + esc(v) + '</dd>')
      .join('')}</dl>
    ${c.classificationUrl ? `<a class="source" href="${esc(c.classificationUrl)}" target="_blank" rel="noopener">Classification filing ${icon('ArrowUpRight', 14)}</a>` : ''}
    <small>Market cap as of ${esc(catalog.asOf)}</small></div>
    <div class="sectionTitle"><h3>SEC filing passages <span>${evidence.length}</span></h3>${links}</div>
    ${
      evidence.length
        ? `<div class="actions secondary">${btn('evidence', icon('FileText', 15) + 'Read passages', 'outline')}${btn('path', icon('Route', 16) + 'Find connections', 'outline')}</div>
    <div class="topics">${c.topics
      .map((k) => {
        const items = evidence.filter((e) => e.topic === k);
        const reviewed = items.some((e) => e.role !== 'mentions');
        const hits = items.reduce((n, e) => n + e.hits, 0);
        return `<button class="topicrow" data-topic="${esc(k)}"><span class="tile ${reviewed ? 'verified' : ''}">${icon(reviewed ? 'CircleCheck' : 'FileText', 16)}</span>${esc(k)}<small>${reviewed ? 'Reviewed' : hits + (hits === 1 ? ' mention' : ' mentions')}</small>${icon('ChevronRight', 15)}</button>`;
      })
      .join(
        '',
      )}</div><p class="note">Select a topic to read the passage. Mention counts cover only the sections we searched. “Reviewed” means someone checked the activity against the filing.</p>`
        : c.filings.length
          ? `<p class="note">We found an annual report from ${esc(c.filings.at(-1).period)}. No passages matched our topics.</p>${source(c.filings.at(-1))}`
          : '<p class="note">We haven’t indexed an annual report for this company. Check SEC.gov for filings.</p>'
    }`;
}
function showEvidence(topic = '', id) {
  const rows = details
    .get(state.t)
    .evidence.filter((e) => !topic || e.topic === topic)
    .sort((a, b) => Number(b.id === id) - Number(a.id === id));
  modal(
    state.t + ' · ' + esc(topic || 'SEC filing passages'),
    (topic
      ? `<button class="outline" data-browse="${esc(topic)}">See ${fmt(catalog.topics[topic])} ${catalog.topics[topic] === 1 ? 'company' : 'companies'} mentioning this topic ${icon('ArrowRight', 15)}</button>`
      : '') + rows.map((e) => citation(e, !topic)).join(''),
  );
}
function reason(r) {
  const other = companies[r.ticker];
  const same = r.fields[0];
  const category = same ? other[same] : '';
  const title = r.shared.find((k) => k !== category) || r.shared[0] || category;
  const n = r.shared.length;
  const line = !r.evidence
    ? 'Industry match only'
    : n
      ? n +
        ' shared topic' +
        (n === 1 ? '' : 's') +
        (category && category !== title ? ' · ' + category : '')
      : 'No filing topics in common';
  return `<span class="reason"><b title="${esc(title)}">${esc(title)}</b><small class="${r.evidence ? '' : 'industryOnly'}">${esc(line)}</small></span>`;
}
function resultRow(r, index, research) {
  const t = r.ticker,
    c = companies[t];
  return `<div class="entry">
  ${research ? '<span class="place">' + (index + 1) + '</span>' : ''}
  <button class="company" data-company="${t}" title="Research ${esc(c.name)}">${identity(t)}</button>
  ${
    research
      ? `<button class="why" data-why="${t}" aria-label="Why ${t} scores ${r.score} out of 100 for similarity to ${state.t}"><span class="score">${r.score}<span class="track"><i style="width:${r.score}%"></i></span></span>${reason(r)}${icon('ChevronRight', 16)}</button>`
      : `<div class="reason"><b>${esc(c.sector)}</b><small>${esc(c.industry)}</small></div><span class="amount">${money(c.cap)}</span><span class="count">${c.topics.length || '—'}</span>`
  }
  ${savedButton(t)}</div>`;
}
function priceCard(c) {
  const symbol = market.symbol(c);
  const options = {
    symbols: [[symbol + '|1D']],
    autosize: true,
    colorTheme: 'dark',
    chartType: 'area',
    hideSymbolLogo: true,
    lineWidth: 2,
    dateRanges: ['1d|1', '1m|30', '3m|60', '12m|1D', '60m|1W', 'all|1M'],
    utm_source: location.hostname,
    utm_medium: 'widget',
    utm_campaign: 'symbol-overview',
  };
  const src =
    'https://www.tradingview-widget.com/embed-widget/symbol-overview/?locale=en#' +
    encodeURIComponent(JSON.stringify(options));
  return `<article class="priceCard">
    <div class="chartHeader"><button class="company" data-company="${c.ticker}" title="Research ${esc(c.name)}">${identity(c.ticker)}</button>${savedButton(c.ticker)}</div>
    <iframe loading="lazy" referrerpolicy="origin" title="${c.ticker} stock price chart" src="${esc(src)}"></iframe>
    <a class="source" href="https://www.tradingview.com/chart/?symbol=${encodeURIComponent(symbol)}" target="_blank" rel="noopener noreferrer">Open ${c.ticker} on TradingView ${icon('ArrowUpRight', 14)}</a>
  </article>`;
}
function directory() {
  if (state.view === 'home') {
    $('directory').replaceChildren();
    return;
  }
  const research = state.view === 'explore',
    watch = state.view === 'saved';
  const sourceRows = listSource();
  const rows = filteredRows(sourceRows, state);
  if (!research)
    rows.sort(
      state.sort === 'cap' ? (a, b) => b.cap - a.cap : (a, b) => a.ticker.localeCompare(b.ticker),
    );
  const charts = watch && state.charts;
  const limit = charts ? 6 : pageSize;
  const pages = Math.max(1, Math.ceil(rows.length / limit));
  state.page = Math.min(state.page, pages - 1);
  const offset = state.page * limit;
  document.querySelector('.filter').classList.toggle('on', Boolean(state.sector || state.scope));
  const c = companies[state.t];
  const heading = research
    ? `Similar to <span>${state.t}</span>`
    : watch
      ? 'Watchlist'
      : 'Companies';
  const hint = research
    ? !sourceRows.length
      ? ''
      : !coverage(c)
        ? `StockAtlas has no SEC filing text for ${state.t}. Scores use industry categories alone.`
        : state.filings
          ? `StockAtlas has SEC filing passages for ${state.t} and every company shown. Select a score to compare the passages.`
          : `“With SEC filing text” means we have annual report passages for ${state.t} and the other company. Select a score to see why they match.`
    : watch
      ? 'Your watchlist stays in this browser. Select a company to find similar businesses.'
      : 'Each company appears once, even if it has several tickers. Market caps are from ' +
        catalog.asOf +
        '.';
  $('directory').innerHTML = `
 <div class="headline"><h1>${heading}</h1>${
   research
     ? btn('method', icon('CircleHelp', 16) + 'How scores work', 'subtle')
     : `<select id="sort" aria-label="Sort companies">${opts(
         [
           ['ticker', 'Ticker A–Z'],
           ['cap', 'Highest market cap'],
         ],
         state.sort,
       )}</select>`
 }</div>
 ${
   watch && sourceRows.length
     ? `<div class="priceControls">
   <div role="group" aria-label="Watchlist display">
     <button data-action="showList" aria-pressed="${!charts}">${icon('List', 16)}List</button>
     <button data-action="showCharts" aria-pressed="${charts}">${icon('ChartNoAxesColumn', 16)}Price charts</button>
   </div><span>${charts ? 'Charts by TradingView · Prices may be delayed' : 'Charts load from TradingView when selected.'}</span>
 </div>`
     : ''
 }
 ${hint && !charts ? `<p class="hint">${hint}</p>` : ''}
 ${watch && sourceRows.length < saved.length ? '<p class="hint">Some saved companies are unavailable in this copy of the directory. Your bookmarks are preserved.</p>' : ''}
 ${sourceRows.length ? listControls(sourceRows, rows) : ''}
 ${
   charts && rows.length
     ? `<div class="priceGrid">${rows
         .slice(offset, offset + limit)
         .map(priceCard)
         .join('')}</div>`
     : `<div class="list">
 <div class="entry labels">${research ? '<span>#</span><span>Company</span><span class="why"><span>Score / 100</span><span>Why they match</span></span>' : '<span>Company</span><span>Sector & industry</span><span class="amount">Market cap</span><span class="count">Filing topics</span>'}</div>
 ${
   rows
     .slice(offset, offset + pageSize)
     .map((r, i) => resultRow(r, i + offset, research))
     .join('') ||
   `<div class="empty">${icon(watch ? 'Bookmark' : 'SearchX', 30)}<h3>${!sourceRows.length ? (watch ? 'Your watchlist is empty' : 'No similar companies found for ' + state.t) : 'No companies match these filters'}</h3>${!sourceRows.length ? (watch ? '<p>Select the bookmark next to a company to save it here.</p>' : '<p>We couldn’t find another company with a matching industry category or enough shared filing topics and similar wording.</p>') + btn('browse', 'Browse companies', 'primary') : btn('resetFilters', 'Clear filters', 'outline')}</div>`
 }
 </div>`
 }
 ${pages > 1 ? `<div class="pages"><span>${fmt(offset + 1)}–${fmt(Math.min(offset + limit, rows.length))} of ${fmt(rows.length)}</span><button class="outline" data-page="${state.page - 1}" ${state.page ? '' : 'disabled'}>${icon('ChevronLeft', 16)}Previous</button><button class="outline" data-page="${state.page + 1}" ${state.page + 1 === pages ? 'disabled' : ''}>Next${icon('ChevronRight', 16)}</button></div>` : ''}`;
  syncURL();
}
const methodology = () => `
  ${catalog.vectors ? '' : '<p>The filing text comparison is unavailable. Scores currently include only industry and topic points.</p>'}
  <p>StockAtlas adds points for shared industries, topics and wording. A higher score means the available data shows more similarities, up to 100 points. Scores don’t predict stock returns.</p>
  <h3>Industry · up to 50 points</h3>
  <p>We compare the StockAtlas industry and the SEC industry. Both can come from the same SEC code. Matching one earns 24 points and matching both earns 36. When companies share a more specific subindustry, the score starts at 42 and adds 4 for each matching industry. Only some companies have subindustry data.</p>
  <h3>Shared filing topics · up to 25 points</h3>
  <p>We look at how closely the topics in the two companies’ annual reports overlap. Reviewed activities and repeated mentions carry more weight. Topics common to many companies carry less. A single shared topic gets half its usual points.</p>
  <h3>Similar wording · up to 25 points</h3>
  <p>A language model compares the meaning of passages from both companies’ SEC filings. It can recognize similar descriptions even when the companies use different words.</p>
  <h3>Why a company appears</h3>
  <p>Companies qualify if they share an industry category or if their filings have at least two strong topic matches and similar wording. Ties favor more matching categories, then closer market caps, then alphabetical ticker order.</p>
  <p>If we lack filing text for either company, both filing scores are zero. This can lower a score even when the businesses are similar. Shared topics alone don’t show that companies work together.</p>`;
async function explain(t) {
  const base = state.t,
    r = peers.find((p) => p.ticker === t);
  const [a, b] = await Promise.all([detail(base), detail(t)]);
  if (base !== state.t) return;
  const signals = [
    ['Industry', r.classification, 50],
    ['Shared topics', r.topics, 25],
    ['Similar wording', r.text, 25],
  ];
  const label = {
    subindustry: 'Same subindustry',
    industry: 'Same industry',
    sic: 'Same SEC industry',
  };
  const missing = [a, b]
    .filter((x) => !x.evidence.length)
    .map((x) => x.company.ticker)
    .join(' or ');
  const shared = r.shared
    .map(
      (k) =>
        `<h3>${esc(k)}</h3><div class="pair">${[a, b]
          .map(
            (x) =>
              `<section><b>${x.company.ticker}</b>${citation(
                x.evidence.find((e) => e.topic === k),
                false,
              )}</section>`,
          )
          .join('')}</div>`,
    )
    .join('');
  modal(
    base + ' &amp; ' + t + ' · ' + r.score + ' / 100',
    `
 <div class="actions"><button class="primary" data-pair="${t}">${icon('GitCompareArrows', 16)}Compare these two</button><button class="outline" data-company="${t}">Research ${t}${icon('ArrowRight', 15)}</button></div>
 ${picks.some((p) => p !== t && p !== base) ? '<p>Comparing these two will replace the companies in your current comparison.</p>' : ''}
 <div class="signals">${signals.map(([name, n, max]) => `<div>${name}<b>${n} <small>/ ${max}</small></b></div>`).join('')}</div>
 ${r.fields.map((f) => `<p>${label[f]} · <b>${esc(b.company[f])}</b></p>`).join('')}
 ${missing ? `<p>StockAtlas has no SEC filing text for ${missing}. Only industry points count toward this score.</p>` : !shared ? '<p>We found no filing topics in common. The wording score still compares the meaning of the available passages.</p>' : '<p>Each pair of passages below mentions the same topic. Read the source to check each company’s role.</p>'}
 <details><summary>How the score works</summary>${methodology()}</details>
 ${
   shared ||
   (missing
     ? ''
     : [a, b]
         .filter((x) => x.evidence.length)
         .map(
           (x) =>
             `<h3>${x.company.ticker} · Example from the filing</h3>${citation(x.evidence[0])}`,
         )
         .join(''))
 }`,
  );
}
function filterPanel() {
  const options = (values) => [...new Set(values)].sort().map((v) => [v, v]);
  $('filters').innerHTML =
    '<div class="sectionTitle"><b>Filter this list</b>' +
    btn('resetFilters', 'Clear all') +
    '</div><label>Sector<select id="sector">' +
    opts([['', 'All sectors'], ...options(catalog.companies.map((c) => c.sector))], state.sector) +
    '</select></label><label>Filing topic<select id="scope">' +
    opts([['', 'All topics'], ...options(Object.keys(catalog.topics))], state.scope) +
    '</select></label><small>These filters affect this list only. The search box still searches all companies.</small>' +
    btn('apply', 'Apply filters', 'primary');
  function preview() {
    const n = filteredRows(listSource(), {
      ...state,
      sector: $('sector').value,
      scope: $('scope').value,
    }).length;
    const apply = $('filters').querySelector('[data-action=apply]');
    apply.textContent = n
      ? 'Show ' + fmt(n) + ' result' + (n === 1 ? '' : 's')
      : 'No matching companies';
    apply.disabled = !n;
  }
  $('sector').onchange = $('scope').onchange = preview;
  preview();
}
function hidePops() {
  $('results').hidden = true;
  $('filters').hidden = true;
}
function clearSearch() {
  queryId++;
  clearTimeout(timer);
  $('q').value = '';
  $('results').hidden = true;
  document.querySelector('.query label kbd').hidden = false;
  document.querySelector('[data-action="clear"]').hidden = true;
}
const trace = { range: 'all', direction: 'any', asOf: '' };
function traceControls() {
  return `<div class="traceFilters">
    <label>Steps<select data-trace="range">${opts(
      [
        ['all', '1–3 steps'],
        ['direct', 'Direct only'],
        ['indirect', '2–3 steps'],
      ],
      trace.range,
    )}</select></label>
    <label>Follow<select data-trace="direction">${opts(
      [
        ['any', 'All links'],
        ['upstream', 'Suppliers'],
        ['downstream', 'Customers'],
      ],
      trace.direction,
    )}</select></label>
    <label>Filed by<input type="date" data-trace="asOf" value="${esc(trace.asOf)}"></label>
    </div>`;
}
async function findRelationships(q, id) {
  const params = new URLSearchParams({
    q,
    direction: trace.direction,
    minimum: trace.range === 'indirect' ? 2 : 1,
    hops: trace.range === 'direct' ? 1 : 3,
  });
  if (trace.asOf) params.set('asOf', trace.asOf);
  const data = await get('relationships?' + params);
  if (id !== queryId) return;
  searchRows = data.results;
  const target = searchRows.find((r) => r.ticker === trace.result);
  if (trace.result && !target) {
    trace.result = null;
    syncURL();
  }
  $('matches').innerHTML =
    `<small>${fmt(data.reports)} reports · ${fmt(data.relationships)} named links${data.latest ? ' · Latest filing ' + esc(data.latest) : ''}</small>` +
    (data.sync === 'cached'
      ? '<p>Refresh unavailable. Showing the last locally indexed filings.</p>'
      : data.sync === 'pending'
        ? '<p>Checking for new filings. Showing the last available results.</p>'
        : '') +
    (searchRows.length
      ? searchRows
          .map(
            (r, i) =>
              `<button class="row traceRow" data-hit="${i}">${identity(r.ticker)}
         <small>${r.steps.length} step${r.steps.length === 1 ? '' : 's'} · via ${esc(r.path.slice(0, -1).join(' › '))}</small></button>`,
          )
          .join('')
      : `<p>${data.matches ? 'No named links found for this search. Try all links or a different date.' : 'No matching filing passage or company found. Try a ticker or fewer words.'}</p>`);
  if (target && !$('results').hidden) traceDialog(target);
}
function traceDialog(hit) {
  trace.result = hit.ticker;
  syncURL();
  const labels = {
    customer: 'reports sales to',
    supplier: 'reports sourcing from',
    'power agreement': 'reports a power purchase agreement with',
    agreement: 'reports an agreement with',
    collaboration: 'describes collaboration with',
    dependency: 'describes reliance on',
  };
  const quote = (
    e,
  ) => `<article class="citation"><div class="kind">${esc(e.ticker)} · Annual report</div>
    <blockquote>…${esc(e.quote)}…</blockquote>${source(e, true)}</article>`;
  modal(
    'Business links · ' + hit.ticker,
    `<div class="tracePath">${hit.path.map((t) => `<button data-company="${t}" title="${esc(companies[t].name)}">${t}</button>`).join(icon('ChevronRight', 15))}</div>
     <p class="note">Each step comes from the latest indexed report for its filer${trace.asOf ? ' through ' + esc(trace.asOf) : ''}. Automated name matches can be wrong. A path doesn’t establish a current contract or financial benefit.</p>
     ${hit.seed ? '<h3>Search match · ' + esc(hit.seed.ticker) + '</h3>' + quote(hit.seed) : ''}
     ${hit.steps.map((e, i) => `<h3>${i + 1}. ${esc(companies[e.ticker].name)} ${labels[e.kind]} ${esc(companies[e.other].name)}</h3>${quote(e)}`).join('')}
     <div class="actions"><button class="outline" data-action="backToLinks">Back to results</button>
     <button class="primary" data-company="${hit.ticker}">Research ${hit.ticker}</button></div>`,
  );
}

const searchModes = {
  relationships: [
    'Business links',
    'Trace companies named in annual reports. Start with a ticker or words from a filing. Select a result to check each step.',
  ],
  keyword: ['Keywords', 'Find names, tickers, industries or words in SEC filings.'],
  hybrid: [
    'Combined',
    'Search by keyword and by meaning. Exact company names and tickers go first.',
  ],
  meaning: [
    'Meaning',
    'Describe a product or activity. StockAtlas finds filing passages with similar meaning, even when the words differ.',
  ],
  indirect: [
    'Related',
    'Find other companies that share a filing topic with a top keyword match. Select a result to see the link.',
  ],
};
function search() {
  if (!catalog) return;
  const q = $('q').value.trim(),
    id = ++queryId;
  clearTimeout(timer);
  trace.result = null;
  if (state.mode === 'relationships' || new URL(location.href).searchParams.has('trace')) syncURL();
  $('filters').hidden = true;
  $('results').hidden = false;
  document.querySelector('.query label kbd').hidden = !!q;
  document.querySelector('[data-action="clear"]').hidden = !q;
  const modes = catalog.semantic
    ? ['keyword', 'hybrid', 'meaning', 'indirect']
    : ['keyword', 'indirect'];
  modes.push('relationships');
  $('results').innerHTML =
    `<div class="modes" role="group" aria-label="Search method">${modes.map((k) => `<button data-mode="${k}" aria-pressed="${state.mode === k}" class="${state.mode === k ? 'on' : ''}">${searchModes[k][0]}</button>`).join('')}</div>
    <p class="searchHelp">${searchModes[state.mode][1]}</p>${state.mode === 'relationships' ? traceControls() : ''}<div id="matches" aria-live="polite"></div>`;
  searchRows = [];
  if (!q) {
    $('matches').innerHTML =
      '<small>Try a search</small>' +
      (state.mode === 'relationships'
        ? ['Nuclear energy', 'MSFT', 'WMT', 'NVDA']
        : [
            'Data center cooling',
            'Semiconductors',
            'Cloud computing',
            'Solar energy',
            'Payment processing',
          ]
      )
        .map(
          (k) =>
            '<button class="suggest" data-query="' +
            k +
            '">' +
            icon('Search', 15) +
            k +
            '</button>',
        )
        .join('');
    return;
  }
  $('matches').innerHTML = '<p>Searching…</p>';
  timer = setTimeout(async () => {
    try {
      if (state.mode === 'relationships') return await findRelationships(q, id);
      const list = await get(
        (state.mode === 'indirect' ? 'discover?' : 'search?') +
          new URLSearchParams({ q, mode: state.mode }),
      );
      if (id !== queryId) return;
      searchRows = list.slice(0, 40);
      $('matches').innerHTML =
        (q.toUpperCase() === 'AI' && ['hybrid', 'keyword'].includes(state.mode)
          ? '<button class="suggest" data-browse="Artificial intelligence">' +
            icon('FileSearch', 16) +
            'See companies that mention artificial intelligence</button>'
          : '') +
        (!searchRows.length ? '<p>No matches. Try another term.</p>' : '') +
        (list.length > searchRows.length
          ? '<small>Showing the first ' +
            searchRows.length +
            ' of ' +
            fmt(list.length) +
            ' results. Narrow your search to see others.</small>'
          : '') +
        searchRows
          .map(
            ({ ticker: t, match, kind, via, topic }, i) =>
              '<button class="row" data-hit="' +
              i +
              '">' +
              identity(t) +
              '<small>' +
              esc(
                via
                  ? 'via ' + via + ' · ' + topic
                  : match?.topic || (kind === 'keyword' ? 'Company details' : 'Similar wording'),
              ) +
              '</small></button>',
          )
          .join('');
    } catch (e) {
      if (id === queryId) $('matches').textContent = e.message;
    }
  }, 160);
}
$('q').oninput = search;
$('q').onfocus = search;
$('q').onkeydown = (e) => {
  if (e.key === 'Enter' && ['keyword', 'hybrid'].includes(state.mode)) {
    const t = $('q').value.trim().toUpperCase();
    if (Object.hasOwn(companies, t)) {
      $('q').blur();
      return openCompany(t);
    }
  }
  if (e.key === 'Enter' && searchRows.length) {
    const m = searchRows[0];
    chooseHit(m);
    $('q').blur();
  }
};
function chooseHit(hit) {
  if (hit.steps) return traceDialog(hit);
  if (!hit.via) return openCompany(hit.ticker, hit.match);
  modal(
    'Related company · ' + hit.ticker,
    '<p class="note">The search matched ' +
      hit.via +
      '. The filings for ' +
      hit.via +
      ' and ' +
      hit.ticker +
      ' both mention ' +
      esc(hit.topic) +
      '. The companies may mention it for different reasons. A shared topic alone doesn’t show a business relationship.</p>' +
      (hit.seed ? '<h3>Search match · ' + hit.via + '</h3>' + citation(hit.seed) : '') +
      hit.edges
        .map((e) => '<h3>' + e.ticker + ' · ' + esc(e.topic) + '</h3>' + citation(e, false))
        .join('') +
      '<button class="primary" data-company="' +
      hit.ticker +
      '">Research ' +
      hit.ticker +
      '</button>',
  );
}
function modal(title, content) {
  hidePops();
  $('modal').innerHTML =
    '<div class="modalHead"><h2 id="dialogTitle">' +
    title +
    '</h2><button data-action="close" aria-label="Close">' +
    icon('X') +
    '</button></div><div class="modalBody">' +
    content +
    '</div>';
  $('modal').scrollTop = 0;
  if (!$('modal').open) $('modal').showModal();
}
function picker(id, excluded, requireEvidence = false) {
  const options = catalog.companies.filter(
    (c) => !excluded.includes(c.ticker) && (!requireEvidence || coverage(c)),
  );
  const results = (q) => {
    const value = q.trim().toUpperCase();
    return options
      .filter(
        (c) =>
          !value ||
          c.ticker.startsWith(value) ||
          c.name.toUpperCase().includes(value) ||
          c.aliases.split(' ').includes(value),
      )
      .sort((a, b) => Number(b.ticker === value) - Number(a.ticker === value))
      .slice(0, 25)
      .map((c) => '<option value="' + c.ticker + '">' + esc(c.name) + '</option>')
      .join('');
  };
  queueMicrotask(() => {
    const field = $(id);
    if (!field) return;
    field.oninput = () => {
      $('choices').innerHTML = results(field.value);
    };
    field.onkeydown = (e) => {
      if (e.key === 'Enter') (id === 'destination' ? findPath : addCompany)();
    };
  });
  return `<input class="picker" id="${id}" aria-label="Company ticker or name" placeholder="Ticker or company name" autocomplete="off" list="choices"><datalist id="choices">${results('')}</datalist>`;
}
function resolve(id) {
  const value = $(id).value.trim().toUpperCase();
  return (
    companies[value]?.ticker ||
    catalog.companies.find(
      (c) => c.name.toUpperCase() === value || (c.aliases.split(' ').includes(value) && value),
    )?.ticker
  );
}
function pathDialog() {
  modal(
    'What connects ' + state.t + ' to another company?',
    '<div class="actions">' +
      picker('destination', [state.t], true) +
      btn('find', 'Find connections', 'primary') +
      '</div><label class="check"><input type="checkbox" id="reviewed"> Use only activities checked by a reviewer</label><p>Choose a company to see which filing topics connect the two businesses. A link can pass through other companies. Each step uses a reviewed activity or a topic mentioned at least twice in the sections we searched. A link doesn’t prove the companies do business together.</p><div id="pathResults" role="status"></div>',
  );
}
async function findPath() {
  const box = $('pathResults'),
    destination = resolve('destination'),
    reviewed = $('reviewed').checked;
  if (!destination || destination === state.t || !coverage(companies[destination])) {
    box.textContent = !destination
      ? 'Enter a ticker or select a company from the suggestions.'
      : destination === state.t
        ? 'Choose a company other than ' + state.t + '.'
        : 'StockAtlas has no SEC filing text for ' +
          destination +
          '. Choose a company from the suggestions.';
    return;
  }
  box.textContent = 'Searching…';
  const { edges } = await get(
    'path?from=' + state.t + '&to=' + destination + '&reviewed=' + Number(reviewed),
  );
  if (
    !box.isConnected ||
    destination !== resolve('destination') ||
    reviewed !== $('reviewed').checked
  )
    return;
  box.innerHTML = edges.length
    ? '<h3>' + edges.length / 2 + (edges.length === 2 ? ' step' : ' steps') + '</h3>'
    : reviewed
      ? 'No chain of reviewed activities connects these companies. Uncheck the box to include repeated mentions.'
      : 'The filing passages in StockAtlas don’t connect these companies through shared topics.';
  for (let i = 0; i < edges.length; i += 2) {
    const a = edges[i],
      b = edges[i + 1];
    box.innerHTML +=
      '<div class="step"><button data-company="' +
      a.ticker +
      '">' +
      a.ticker +
      '</button>' +
      icon('ArrowRight', 15) +
      esc(a.topic) +
      icon('ArrowRight', 15) +
      '<button data-company="' +
      b.ticker +
      '">' +
      b.ticker +
      '</button></div><div class="pair">' +
      citation(a, false) +
      citation(b, false) +
      '</div>';
  }
}
function addCompany() {
  const t = resolve('addPick');
  if (!t)
    return ($('compareHelp').textContent =
      'Enter a ticker or select a company from the suggestions.');
  if (picks.includes(t))
    return ($('compareHelp').textContent =
      t + ' is already in this comparison. Choose another company.');
  picks.push(t);
  compare();
}
async function compare(message = '') {
  updateCounts();
  const list = await Promise.all(picks.map(detail));
  const count = (k) => list.filter((d) => d.company.topics.includes(k)).length;
  const labels = [...new Set(list.flatMap((d) => d.company.topics))].sort(
    (a, b) => count(b) - count(a) || a.localeCompare(b),
  );
  const facts = [
    ['Company', 'name'],
    ['Market cap', 'cap'],
    ['Sector', 'sector'],
    ['Industry', 'industry'],
    ['SEC industry', 'sic'],
    ['Country', 'country'],
    ['SEC filing passages', 'evidence'],
  ];
  const tr = (k, fn) =>
    '<tr><th>' + esc(k) + '</th>' + list.map((d) => '<td>' + fn(d) + '</td>').join('') + '</tr>';
  modal(
    'Compare companies',
    `<div class="actions compareActions">${picks.length < 4 ? picker('addPick', picks) + btn('add', 'Add', 'primary') : ''}${picks.length ? btn('export', icon('Download', 16) + 'Save CSV', 'outline') : ''}</div>
 <p id="compareHelp" role="status">${esc(message || (picks.length === 4 ? 'Remove a company before adding another.' : 'Add up to four companies by name or ticker.'))} ${picks.length ? 'Select a topic link to open the filing. A dash means we have no data for that entry.' : ''}</p>
 ${
   picks.length
     ? `<div class="scroll"><table><thead><tr><th>Profile</th>${picks.map((t) => '<th><button data-company="' + t + '">' + t + '</button> <button aria-label="Remove ' + t + '" data-remove="' + t + '">' + icon('X', 14) + '</button></th>').join('')}</tr></thead><tbody>
 ${facts.map(([name, k]) => tr(name, (d) => (k === 'cap' ? money(d.company.cap) : k === 'evidence' ? d.evidence.length : esc(d.company[k] || '—')))).join('')}
 ${labels
   .map((k) =>
     tr(k, (d) => {
       const e = d.evidence.find((x) => x.topic === k);
       return e
         ? '<a target="_blank" rel="noopener" title="' +
             esc(e.quote) +
             '" href="' +
             esc(e.url) +
             '">' +
             esc(e.role) +
             icon('ArrowUpRight', 13) +
             '</a>'
         : '—';
     }),
   )
   .join('')}</tbody></table></div>`
     : ''
 }`,
  );
}
function download() {
  const rows = [
    [
      'Ticker',
      'Name',
      'Industry',
      'Market cap (USD)',
      'Market cap date',
      'Topic',
      'Company role or mention',
      'SEC filing passage',
      'Period or filing date',
      'Source',
    ],
    ...picks.flatMap((t) => {
      const c = companies[t],
        evidence = details.get(t).evidence;
      return (evidence.length ? evidence : [{}]).map((e) => [
        t,
        c.name,
        c.industry,
        String(c.cap || ''),
        catalog.asOf,
        e.topic || '',
        e.role || '',
        e.quote || '',
        e.period || '',
        e.url || '',
      ]);
    }),
  ];
  const csv = rows
    .map((row) =>
      row
        .map((v) => '"' + (/^[=+@-]/.test(v) ? "'" : '') + v.replaceAll('"', '""') + '"')
        .join(','),
    )
    .join('\r\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
  a.download = 'stockatlas-evidence.csv';
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
function sources() {
  modal(
    'Data sources',
    `<h3>${fmt(catalog.companies.length)} companies · ${fmt(catalog.companies.filter(coverage).length)} with SEC filing text</h3>
 <p>${{ pending: 'Checking for updates. Showing the last available index.', cached: 'The refresh is unavailable. Showing the last available index.', packaged: 'Showing the packaged index.' }[catalog.sync] || 'Live filing and listing sync is up to date.'}</p>
 <p>StockAtlas groups share classes under one company using its SEC identifier. We combine a <a href="https://github.com/JANalytics/us-stock-universe" target="_blank" rel="noopener">company directory</a>, <a href="https://github.com/zyhe16/top-us-stock-tickers" target="_blank" rel="noopener">Nasdaq market data</a> and <a href="https://github.com/datasets/s-and-p-500-companies" target="_blank" rel="noopener">subindustry data</a>.</p>
 <p>Each StockAtlas industry belongs to one sector. We use the company’s primary business, so a utility supplier can appear in Industrials. We map directory subindustries or SEC industry codes to these groups, using Nasdaq as a fallback. Where a filing clarifies a broad code, the company profile links to it.</p>
 <p>Market cap is the reported value of a company’s shares on ${catalog.asOf}. The microcap filter groups unknown values with companies below $300 million. New SEC listings have no market cap until market data is available.</p>
 <h3>${fmt(catalog.evidence)} passages from ${fmt(catalog.filings)} SEC filings</h3>
 <p>StockAtlas uses selected passages from annual reports filed with the U.S. Securities and Exchange Commission (SEC) on Forms 10-K, 20-F and 40-F. “With SEC filing text” means we have at least one passage for that company. Some companies have reports on SEC.gov that we haven’t included.</p>
 <p>Reviewers checked ${catalog.reviewed} activities against the filings. StockAtlas found the remaining passages by matching words in sections of reports from a <a href="https://huggingface.co/datasets/juand-r/ai-sec-10k-filings-since-2020" target="_blank" rel="noopener">filing archive</a>. A company may mention a competitor or a risk. Open the report to check the context. FY refers to the fiscal year covered by the report.</p>
 <h3>Business links</h3><p>This search uses a separate, larger collection of annual report excerpts. StockAtlas matches a named company to phrases about sales, sourcing, agreements, collaboration or dependence. The latest available report per filer supplies the links at the date you select. A missing link can reflect limited filing coverage. Only explicit supplier, customer and dependency matches enter directional searches.</p>
 <h3>Search methods</h3>${Object.values(searchModes)
   .map(([label, description]) => `<p><b>${label}</b> · ${description}</p>`)
   .join('')}
 <details><summary>How similarity scores work</summary>${methodology()}</details>
 <p>The directory includes ${fmt(catalog.addedCompanies)} companies automatically added from SEC exchange listings. Their market cap and filing excerpts can be unavailable.</p>
 <p>Watchlists and comparisons stay in this browser. Opening Price charts loads the displayed symbols from TradingView. Prices may be delayed. Company marks belong to their owners. <a href="https://github.com/davidepalazzo/ticker-logos" target="_blank" rel="noopener">Logo collection</a>.</p>`,
  );
}
function relist() {
  hidePops();
  state.page = 0;
  directory();
  $('workspace').scrollTop = 0;
  window.scrollTo(0, 0);
}
function watchlistMode(charts) {
  state.charts = charts;
  relist();
  document.querySelector('.priceControls [aria-pressed="true"]')?.focus({ preventScroll: true });
}
const actions = {
  showList: () => watchlistMode(false),
  showCharts: () => watchlistMode(true),
  backToLinks: () => {
    $('modal').close();
    $('q').focus();
    search();
  },
  facts: () =>
    modal(
      state.t + ' · Company profile',
      $('detail').querySelector('.bio').innerHTML +
        $('detail').querySelector('.sectionTitle a').outerHTML,
    ),
  retry: () => refresh(),
  sources,
  compare,
  path: pathDialog,
  find: findPath,
  export: download,
  add: addCompany,
  method: () => modal('How similarity scores work', methodology()),
  evidence: () => showEvidence(),
  close: () => $('modal').close(),
  pick: () => {
    if (!picks.includes(state.t)) {
      if (picks.length === 4)
        return compare('The comparison is full. Remove a company to add ' + state.t + '.');
      picks.push(state.t);
    }
    compare();
  },
  clear: () => {
    clearSearch();
    $('q').focus();
  },
  filter: () => {
    const show = $('filters').hidden;
    hidePops();
    filterPanel();
    $('filters').hidden = !show;
  },
  apply: () => {
    state.sector = $('sector').value;
    state.scope = $('scope').value;
    relist();
  },
  resetFilters: () => {
    state.sector = state.scope = '';
    state.micro = state.filings = false;
    relist();
  },
  browse: () => navigate('directory'),
};
document.addEventListener('change', (e) => {
  if (e.target.dataset.trace) {
    trace[e.target.dataset.trace] = e.target.value;
    search();
    return;
  }
  const filter = e.target.dataset.filter;
  if (filter) {
    state[filter] = e.target.checked;
    relist();
    document.querySelector('[data-filter="' + filter + '"]')?.focus({ preventScroll: true });
  }
  if (e.target.id === 'sort') {
    state.sort = e.target.value;
    relist();
  }
});
document.addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!e.target.closest('.query')) $('results').hidden = true;
  if (!e.target.closest('#filters,.filter')) $('filters').hidden = true;
  if (!b || !catalog) return;
  const d = b.dataset;
  if (d.action) actions[d.action]();
  if (d.view) navigate(d.view);
  if (d.company) openCompany(d.company);
  if (d.why) explain(d.why);
  if (d.topic) showEvidence(d.topic);
  if (d.browse) navigate('directory', state.t, d.browse);
  if (d.clear) {
    state[d.clear] = '';
    relist();
  }
  if (d.page) {
    state.page = Number(d.page);
    directory();
    $('workspace').scrollTop = 0;
    window.scrollTo(0, 0);
  }
  if (d.pair) {
    picks = [state.t, d.pair];
    compare();
  }
  if (d.mode || d.query) {
    if (d.mode) state.mode = d.mode;
    if (d.query) $('q').value = d.query;
    $('q').focus();
    search();
  }
  if (d.hit !== undefined) chooseHit(searchRows[+d.hit]);
  if (d.remove) {
    picks = picks.filter((t) => t !== d.remove);
    compare();
  }
  if (d.save) {
    const t = d.save;
    saved = saved.includes(t) ? saved.filter((x) => x !== t) : [...saved, t];
    notify(t + (saved.includes(t) ? ' added to' : ' removed from') + ' watchlist');
    updateCounts();
    b.outerHTML = savedButton(t);
    if (state.view === 'saved') directory();
  }
});
document.addEventListener('keydown', (e) => {
  if ($('modal').open) return;
  if (e.key === '/' && document.activeElement !== $('q')) {
    e.preventDefault();
    $('q').focus();
  }
  if (e.key === 'Escape') {
    hidePops();
    $('q').blur();
  }
});
$('modal').addEventListener('close', () => {
  if (trace.result && !$('modal').open) {
    trace.result = null;
    syncURL();
  }
});
window.addEventListener('popstate', fromURL);
async function start() {
  const params = new URLSearchParams(location.search);
  const view = requestedView(params, params.get('company'));
  showView(view);
  const heading = { directory: 'Companies', saved: 'Watchlist' }[view];
  if (heading) {
    document.title = heading + ' · StockAtlas';
    $('directory').innerHTML =
      `<div class="headline"><h1>${heading}</h1></div><p class="note" role="status">Loading ${heading.toLowerCase()}…</p>`;
  }
  catalog = await get('catalog');
  $('q').disabled = false;
  $('q').placeholder = 'Company, ticker or topic…';
  if (catalog.semantic) state.mode = 'hybrid';
  companies = Object.fromEntries(catalog.companies.map((c) => [c.ticker, c]));
  function stored(k) {
    try {
      // Preserve saved SEC listings while a cold server is serving only its packaged directory.
      return JSON.parse(localStorage.getItem(k) || '[]').filter((t) =>
        k === 'atlas-watch'
          ? typeof t === 'string' && /^[A-Z0-9.-]+$/.test(t)
          : Object.hasOwn(companies, t),
      );
    } catch {
      return [];
    }
  }
  saved = market
    .bookmarks(catalog.companies)
    .filter((t) => typeof t === 'string' && /^[A-Z0-9.-]+$/.test(t));
  picks = stored('atlas-picks').slice(0, 4);
  function reloadLists() {
    saved = stored('atlas-watch');
    picks = stored('atlas-picks').slice(0, 4);
    updateCounts();
    if (state.view === 'explore' && details.has(state.t)) renderDetail(details.get(state.t));
    if (state.view !== 'explore' || peers.length) directory();
  }
  window.addEventListener('pageshow', (e) => {
    if (e.persisted) reloadLists();
  });
  window.addEventListener('storage', (e) => {
    if (e.key === 'atlas-watch' || e.key === 'atlas-picks') reloadLists();
  });
  fromURL();
}
start().catch((e) => {
  $('directory').textContent = e.message;
  $('q').placeholder = 'Search unavailable';
  notify(e.message);
});
