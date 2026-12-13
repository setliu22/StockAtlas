// Deterministic hierarchy layout. Relax only the group circles, then place each
// company once inside its primary group. Extra topic memberships remain edges.
const marketLayout = (() => {
  const palette = {
    Technology: ['#7c99ff', 0.46, 0.24],
    'Health Care': ['#2cd3cf', 0.18, 0.41],
    Finance: ['#b48aff', 0.75, 0.3],
    'Consumer Discretionary': ['#ff9b5e', 0.46, 0.73],
    Industrials: ['#46b5ff', 0.78, 0.74],
    Energy: ['#f4d254', 0.22, 0.83],
    'Real Estate': ['#f573ac', 0.9, 0.48],
    'Consumer Staples': ['#a7df69', 0.63, 0.53],
    Utilities: ['#53dfa0', 0.1, 0.73],
    'Basic Materials': ['#fa7278', 0.29, 0.13],
    Telecommunications: ['#57d4ff', 0.62, 0.12],
    Miscellaneous: ['#e4b888', 0.91, 0.86],
    Uncategorized: ['#a2b3ce', 0.07, 0.13],
  };
  const colors = Object.values(palette).map((p) => p[0]);
  const golden = Math.PI * (3 - Math.sqrt(5));
  function make(companies, mode, ratio) {
    const filing = mode === 'topics';
    const w = 1000 * ratio,
      h = 1000;
    let state = 71;
    const random = () => (state = (Math.imul(1664525, state) + 1013904223) >>> 0) / 4294967296;
    const groups = new Map(),
      sectors = new Map(),
      nodes = [],
      cross = [];
    function ensure(map, k, make) {
      if (!map.has(k)) map.set(k, make());
      return map.get(k);
    }
    for (const company of companies) {
      const sector = company.sector;
      const [color, u, v] = palette[sector] || palette.Uncategorized;
      const root = ensure(sectors, sector, () => ({
        type: 'sector',
        name: sector,
        color,
        members: [],
        groups: [],
        u,
        v,
      }));
      const node = { type: 'company', company, name: company.ticker, groups: [], root, color };
      root.members.push(node);
      for (const label of filing ? company.topics : [company.industry]) {
        const key = filing ? label : sector + '|' + label;
        const group = ensure(groups, key, () => {
          const g = {
            type: filing ? 'topic' : 'industry',
            name: label,
            key,
            root: filing ? null : root,
            color: filing ? colors[groups.size % colors.length] : color,
            members: [],
            packed: [],
          };
          if (!filing) root.groups.push(g);
          return g;
        });
        node.groups.push(group);
        group.members.push(node);
      }
      if (node.groups.length) nodes.push(node);
    }
    for (const n of nodes) {
      n.groups.sort((a, b) => a.members.length - b.members.length || a.key.localeCompare(b.key));
      n.group = n.groups[0];
      n.color = n.group.color;
      n.group.packed.push(n);
    }
    const rows = [...groups.values()].sort((a, b) => b.packed.length - a.packed.length);
    // Each radius includes room for a hub and a minimum gap between clusters.
    const largest = Math.max(0, ...rows.map((g) => g.packed.length));
    const factor = Math.min(
      Math.sqrt((0.54 * w * h) / (Math.PI * (nodes.length + 4 * rows.length || 1))),
      (0.46 * Math.min(w, h)) / Math.sqrt(4 + largest),
    );
    for (const [i, g] of rows.entries()) {
      g.r = factor * Math.sqrt(4 + g.packed.length);
      const angle = i * golden;
      let x, y;
      if (!filing && sectors.size > 1) {
        x = g.root.u;
        y = g.root.v;
        if (ratio < 1) [x, y] = [y, x];
      } else {
        const d = 0.45 * Math.sqrt((i + 0.5) / rows.length);
        x = 0.5 + d * Math.cos(angle);
        y = 0.5 + d * Math.sin(angle);
      }
      g.ax = w * x;
      g.ay = h * y;
      g.x = g.ax + Math.cos(angle) * w * 0.14;
      g.y = g.ay + Math.sin(angle) * h * 0.14;
    }
    for (let iter = 0; iter < 170; iter++) {
      const strength = 0.042 * Math.max(0, 1 - iter / 135);
      for (let i = 0; i < rows.length; i++) {
        const a = rows[i];
        a.x += (a.ax - a.x) * strength;
        a.y += (a.ay - a.y) * strength;
        for (let j = 0; j < i; j++) {
          const b = rows[j],
            dx = a.x - b.x,
            dy = a.y - b.y;
          const r = a.r + b.r + factor * 0.56,
            d2 = dx * dx + dy * dy;
          if (d2 >= r * r) continue;
          const d = Math.sqrt(d2) || 0.01,
            p = ((r - d) / d) * 0.85,
            share = b.r / (a.r + b.r);
          a.x += dx * p * share;
          a.y += dy * p * share;
          b.x -= dx * p * (1 - share);
          b.y -= dy * p * (1 - share);
        }
        a.x = Math.max(a.r, Math.min(w - a.r, a.x));
        a.y = Math.max(a.r, Math.min(h - a.r, a.y));
      }
    }
    for (const g of rows) {
      const start = random() * Math.PI * 2;
      g.packed.sort((a, b) => b.company.cap - a.company.cap);
      g.packed.forEach((n, j) => {
        const theta = start + j * golden + (0.5 - random()) * 0.055;
        const dist = Math.min(
          g.r - factor * 0.08,
          factor * (Math.sqrt(j + 2.3) + (0.5 - random()) * 0.38),
        );
        n.x = g.x + Math.cos(theta) * dist;
        n.y = g.y + Math.sin(theta) * dist;
        n.r =
          factor * (0.26 + Math.max(0, Math.min(1, (Math.log10(n.company.cap || 1) - 7) / 5)) * 0.21);
      });
    }
    const roots = filing ? [] : [...sectors.values()];
    for (const s of roots) {
      for (const key of ['x', 'y'])
        s[key] =
          s.groups.reduce((a, g) => a + g[key] * Math.sqrt(g.members.length), 0) /
          s.groups.reduce((a, g) => a + Math.sqrt(g.members.length), 0);
    }
    if (!filing) {
      const sic = new Map();
      for (const n of nodes)
        if (n.company.sic) ensure(sic, n.company.sic, () => new Set()).add(n.group);
      const seen = new Set();
      for (const members of sic.values())
        for (const a of members)
          for (const b of members) {
            if (a.root === b.root || a.key >= b.key) continue;
            const id = a.key + '|' + b.key;
            if (!seen.has(id)) {
              cross.push([a, b]);
              seen.add(id);
            }
          }
    }
    return { nodes, groups: rows, roots, cross, w, h, factor };
  }
  return { make, palette };
})();
if (typeof module !== 'undefined') module.exports = marketLayout;
