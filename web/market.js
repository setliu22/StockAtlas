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
  return { micro, matches, symbol };
})();
if (typeof module !== 'undefined') module.exports = market;
