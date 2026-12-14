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

  return { micro, matches, symbol, priceChart, storedList, bookmarks };
})();
if (typeof module !== 'undefined') module.exports = market;
