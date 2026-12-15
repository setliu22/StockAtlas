// Size buckets are a filter convention. Never substitute a number for a missing cap.
const market = (() => {
  function micro(company, ceiling) {
    return !company.cap || company.cap < ceiling;
  }
  function matches(company, ceiling, filter) {
    if (filter === 'micro') return micro(company, ceiling);
    if (filter === 'exclude') return !micro(company, ceiling);
    return true;
  }
  function symbol(company) {
    const venues = {
      NASDAQ: 'NASDAQ',
      NYSE: 'NYSE',
      'NYSE American': 'AMEX',
      'Cboe BZX': 'BATS',
      'NYSE Arca': 'AMEX',
      TXSE: 'TXSE',
    };
    const venue = venues[company.exchange];
    return (venue ? venue + ':' : '') + company.ticker;
  }
  function priceChart(company, compact = false) {
    const ticker = company.ticker.replace(
      /[&"<>]/g,
      (c) => ({ '&': '&amp;', '"': '&quot;', '<': '&lt;', '>': '&gt;' })[c],
    );
    const marketSymbol = symbol(company);
    const options = {
      symbols: [[marketSymbol + '|1D']],
      autosize: true,
      colorTheme: 'dark',
      chartType: 'area',
      hideSymbolLogo: true,
      lineWidth: 2,
      dateRanges: compact
        ? ['1m|30', '3m|60', '12m|1D', 'all|1M']
        : ['1d|1', '1m|30', '3m|60', '12m|1D', '60m|1W', 'all|1M'],
      utm_source: location.hostname,
      utm_medium: 'widget',
      utm_campaign: 'symbol-overview',
    };
    const src =
      'https://www.tradingview-widget.com/embed-widget/symbol-overview/?locale=en#' +
      encodeURIComponent(JSON.stringify(options));
    return `<div class="price-chart${compact ? ' price-chart-compact' : ''}">
      <iframe loading="lazy" referrerpolicy="origin" title="${ticker} stock price chart" src="${src}"></iframe>
      <a class="price-chart-source" href="https://www.tradingview.com/chart/?symbol=${encodeURIComponent(marketSymbol)}" target="_blank" rel="noopener noreferrer">Open ${ticker} on TradingView ↗</a>
    </div>`;
  }

  function storedList(key) {
    try {
      const list = JSON.parse(localStorage.getItem(key) || '[]');
      return Array.isArray(list) ? list : [];
    } catch {
      return [];
    }
  }

  function bookmarks(companies) {
    const saved = new Set(storedList('atlas-watch'));
    const legacyKey = 'atlas-graph-highlights';
    const legacy = new Set(storedList(legacyKey));
    const count = legacy.size;
    for (const company of companies) {
      if (legacy.delete(company.cik)) saved.add(company.ticker);
    }
    if (legacy.size !== count) {
      try {
        localStorage.setItem('atlas-watch', JSON.stringify([...saved]));
        if (legacy.size) localStorage.setItem(legacyKey, JSON.stringify([...legacy]));
        else localStorage.removeItem(legacyKey);
      } catch {
        // The merged bookmarks can still be displayed for this visit.
      }
    }
    return [...saved];
  }

  function companyFacts(c, money) {
    return [
      ['Market cap', money(c.cap)],
      ['Sector', c.sector],
      ['Industry', c.industry],
      ['Subindustry', c.subindustry !== c.industry ? c.subindustry : ''],
      ['Based on', c.classificationSource],
      ['Exchange', c.exchange],
      ['Country', c.country],
      ['Headquarters', c.location],
      ['Other tickers', Array.isArray(c.aliases) ? c.aliases.join(', ') : c.aliases],
      ['Added from SEC', c.added],
    ].filter(([, value]) => value);
  }

  const noteKey = (c) => 'atlas-note:' + c.cik;
  function noteSummary(c) {
    let note;
    try {
      note = localStorage.getItem(noteKey(c));
    } catch {
      return '';
    }
    if (!note?.trim()) return '';
    const safe = note.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    return '<div class="note-summary"><b>Investment notes</b><p>' + safe + '</p></div>';
  }

  const noteEditor = `<div class="company-notes">
    <label for="companyNotes">Investment notes</label>
    <textarea id="companyNotes" rows="3" aria-describedby="notesStatus"
      placeholder="What makes this company worth a closer look?"></textarea>
    <small id="notesStatus" role="status">Saved in this browser</small>
  </div>`;

  function bindNoteEditor(container, c) {
    const notes = container.querySelector('#companyNotes');
    const status = container.querySelector('#notesStatus');
    const key = noteKey(c);
    try {
      notes.value = localStorage.getItem(key) || '';
    } catch {
      status.textContent = 'Browser storage is unavailable';
    }
    notes.oninput = () => {
      try {
        if (notes.value) localStorage.setItem(key, notes.value);
        else localStorage.removeItem(key);
        status.textContent = 'Saved in this browser';
      } catch {
        status.textContent = 'Note could not be saved';
      }
    };
  }

  return {
    micro,
    matches,
    symbol,
    priceChart,
    storedList,
    bookmarks,
    companyFacts,
    noteSummary,
    noteEditor,
    bindNoteEditor,
  };
})();
if (typeof module !== 'undefined') module.exports = market;
