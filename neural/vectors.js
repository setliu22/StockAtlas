(function (root) {
  const text = (a) => a.role + ' ' + a.label.replace(/-/g, ' ') + '. ' + a.quote;
  function normalize(v) {
    const norm = Math.hypot(...v);
    if (!norm || !Number.isFinite(norm)) throw Error('Invalid vector');
    return v.map((x) => x / norm);
  }
  function cosine(a, b) {
    return a.reduce((sum, x, i) => sum + x * b[i], 0);
  }
  function index(data, records) {
    if (!records) return null;
    const lookup = new Map(records.map((r) => [r.text, r.vector]));
    const byActivity = new Map();
    const companies = new Map();
    for (const c of data) {
      const pooled = Array(384).fill(0);
      for (const a of c.activities) {
        const v = lookup.get(text(a));
        if (!v || v.length !== 384 || !v.every(Number.isFinite)) return null;
        const vector = normalize(v);
        byActivity.set(a, vector);
        vector.forEach((x, i) => (pooled[i] += x));
      }
      companies.set(c.ticker, normalize(pooled));
    }
    function rank(query, eligible = data) {
      return eligible
        .map((c) => {
          let best = { ticker: c.ticker, score: -Infinity };
          for (const a of c.activities) {
            const score = cosine(query, byActivity.get(a));
            if (score > best.score) best = { ticker: c.ticker, score, activity: a };
          }
          return best;
        })
        .sort((a, b) => b.score - a.score);
    }
    return {
      rank,
      companies,
      similar: (activity, eligible) => rank(byActivity.get(activity), eligible),
    };
  }
  function fuse(lexical, dense, k = 60) {
    const scores = new Map();
    for (const list of [lexical, dense])
      list.forEach((ticker, i) => scores.set(ticker, (scores.get(ticker) || 0) + 1 / (k + i + 1)));
    return [...scores.keys()].sort((a, b) => scores.get(b) - scores.get(a));
  }
  root.ActivityVectors = { text, index, fuse };
  if (typeof module !== 'undefined') module.exports = root.ActivityVectors;
})(globalThis);
