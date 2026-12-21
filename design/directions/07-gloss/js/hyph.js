// hyph.js — Liang hyphenation over the vendored TeX en-US patterns (vendor/hyph-en-us.js).
// Chromium has no hyphenation dictionary in a packaged offline app, so breaks are found here,
// at "ingestion", and handed to the line-breaker in set.js as discretionary hyphens.
(function () {
  'use strict';
  const H = window.HYPH_EN;
  const trie = Object.create(null);

  function addPattern(p) {
    const chars = [];
    const points = [0];
    for (const ch of p) {
      if (ch >= '0' && ch <= '9') points[points.length - 1] = +ch;
      else { chars.push(ch); points.push(0); }
    }
    let node = trie;
    for (const c of chars) node = node[c] || (node[c] = Object.create(null));
    node._ = points;
  }
  for (const len in H.patterns) {
    const L = +len, s = H.patterns[len];
    for (let i = 0; i < s.length; i += L) addPattern(s.substr(i, L));
  }

  // Words the patterns get wrong or that should never be broken in this corpus.
  const EXC = {
    ishmael: [3], melville: [3], whiteness: [5], albatross: [2, 5], antigravity: [4, 6],
    garrow: [3], wybrow: [2], trosay: [3], mackenzie: [3, 5], coleridge: [4],
    present: [4], record: [3], project: [4], lapland: [3], 'requiem': [2], nothing: [4],
    everything: [5], something: [4], anything: [3], without: [4], knowledge: [4],
    because: [2], themselves: [4], itself: [2], himself: [3], herself: [3], before: [2]
  };
  const cache = new Map();

  // → array of indices i such that the word may be divided before character i
  function points(word) {
    const lw = word.toLowerCase();
    let r = cache.get(lw);
    if (r) return r;
    if (EXC[lw]) { cache.set(lw, EXC[lw]); return EXC[lw]; }
    const w = '.' + lw + '.';
    const n = w.length;
    const pts = new Uint8Array(n + 1);
    for (let i = 0; i < n; i++) {
      let node = trie;
      for (let j = i; j < n; j++) {
        node = node[w[j]];
        if (!node) break;
        const p = node._;
        if (p) for (let k = 0; k < p.length; k++) if (p[k] > pts[i + k]) pts[i + k] = p[k];
      }
    }
    r = [];
    const lmin = Math.max(H.leftmin, 2), rmin = Math.max(H.rightmin, 3);
    for (let i = lmin; i <= lw.length - rmin; i++) if (pts[i + 1] & 1) r.push(i);
    cache.set(lw, r);
    return r;
  }

  const CORE = /^([^A-Za-z]*)([A-Za-z]{6,})([^A-Za-z]*)$/;

  // For a whitespace-free token: indices (into the token) where a hyphen may be inserted.
  function breaks(token) {
    const m = CORE.exec(token);
    if (!m) return null;
    const lead = m[1].length;
    const p = points(m[2]);
    if (!p.length) return null;
    return p.map(i => i + lead);
  }

  window.Hyph = { points, breaks };
})();
