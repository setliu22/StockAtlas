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

  return { micro, matches, symbol, storedList, bookmarks };
})();
if (typeof module !== 'undefined') module.exports = market;
