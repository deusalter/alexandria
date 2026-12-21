/* Zwischenraum — the shelf: the law of the good neighbour.
   The library has no sort order. Books stand in runs, each run a problem; inside a run each book
   stands beside the two it shares most with. The neighbourhood is computed, then hers to correct. */
(function () {
  'use strict';
  const Z = window.Z, A = Z.A;
  const S = Z.shelf = {};

  /* problems, in Gertrud Bing's telegraphic register; primary motif -> run */
  const RUNS = [
    { id: 'white', n: 1, head: 'White. Snow, fog, the whale. A blank that is too much.', motifs: ['m-whiteness', 'm-snow', 'm-fog'] },
    { id: 'maplie', n: 2, head: 'The lie of the map. Neat line, elephant, the city that is only a name.', motifs: ['m-map-lie'] },
    { id: 'blank', n: 3, head: 'Blank, unmapped. What the sheet declines to say.', motifs: ['m-blank', 'm-unmapped'] },
    { id: 'memory', n: 4, head: 'Art of memory. Theuth’s gift. Palaces, theatres, a reminder mistaken for the thing.', motifs: ['m-memory-art', 'm-theuth'] },
    { id: 'oblivion', n: 5, head: 'Forgetting. Urns, dust, the names that did not last.', motifs: ['m-forgetting', 'm-ruin'] },
    { id: 'archive', n: 6, head: 'Archive, ledger, log. The record and what it leaves out.', motifs: ['m-archive'] },
    { id: 'salt', n: 7, head: 'Salt. Tides. Keeps and kills.', motifs: ['m-salt', 'm-tide'] },
    { id: 'gloss', n: 8, head: 'Gloss and footnote. The cellar of the text.', motifs: ['m-gloss', 'm-footnote'] },
    { id: 'doubt', n: 9, head: 'Surveying, sounding. Doubt at its right size.', motifs: ['m-surveying', 'm-sounding', 'm-doubt'] },
    { id: 'light', n: 10, head: 'Lights and keepers. Circle and horizon.', motifs: ['m-lighthouse', 'm-light', 'm-circle'] },
    { id: 'silence', n: 11, head: 'Silence. What is declined.', motifs: ['m-silence'] },
    { id: 'shore', n: 12, head: 'Shore, wreck, drowning. Losing the way.', motifs: ['m-islands', 'm-wreck', 'm-threshold', 'm-drowning', 'm-dark-wood'] },
    { id: 'names', n: 13, head: 'Names. Words not said at sea.', motifs: ['m-names'] },
  ];
  const motifName = (id) => { const m = A.get(id); return m ? m.name : id; };
  const shared = (a, b) => a.motifs.filter((m) => b.motifs.includes(m));
  const sim = (a, b) => { const s = shared(a, b).length; return s / Math.sqrt(a.motifs.length * b.motifs.length || 1) + (a.kind === b.kind ? 0.08 : 0); };

  function build() {
    const byRun = {}; RUNS.forEach((r) => (byRun[r.id] = []));
    A.works.forEach((w) => { const run = RUNS.find((r) => r.motifs.includes(w.motifs[0])) || RUNS[5]; byRun[run.id].push(w); });
    RUNS.forEach((r) => {
      /* greedy chain: start from the most annotated book, always place the most similar remaining book next */
      const pool = byRun[r.id].slice().sort((a, b) => b.annotationCount - a.annotationCount), chain = [];
      if (!pool.length) return;
      /* seed in the middle so that the hub is flanked on both sides */
      let cur = pool.shift(); chain.push(cur); let left = true;
      while (pool.length) {
        const end = left ? chain[0] : chain[chain.length - 1];
        let bi = 0, bs = -1; pool.forEach((w, i) => { const s = sim(end, w); if (s > bs) { bs = s; bi = i; } });
        const w = pool.splice(bi, 1)[0]; left ? chain.unshift(w) : chain.push(w); left = !left;
      }
      r.works = chain;
    });
    S.runs = RUNS; S.pos = {};
    RUNS.forEach((r) => r.works.forEach((w, i) => (S.pos[w.id] = { run: r, i })));
  }
  /* the reason two books stand together: what they share, in her vocabulary */
  S.reason = (a, b) => {
    if (!a || !b) return '';
    const sh = shared(a, b);
    if (sh.length) return sh.slice(0, 2).map(motifName).join(' · ');
    return S.pos[a.id].run.head.split('.')[0];
  };
  S.neighbours = (workId) => {
    const p = S.pos[workId]; if (!p) return null;
    const w = p.run.works, me = w[p.i], L = w[p.i - 1] || null, R = w[p.i + 1] || null;
    return { run: p.run, me, left: L, right: R, reasonL: S.reason(L, me), reasonR: S.reason(me, R) };
  };
  /* reshelve: a dated scholarly act */
  S.log = [];
  S.move = (workId, runId, index) => {
    const p = S.pos[workId], to = RUNS.find((r) => r.id === runId); if (!p || !to) return;
    const w = p.run.works.splice(p.i, 1)[0]; to.works.splice(Z.clamp(index, 0, to.works.length), 0, w);
    RUNS.forEach((r) => r.works.forEach((x, i) => (S.pos[x.id] = { run: r, i })));
    S.log.push({ date: A.meta.today, work: workId, from: p.run.id, to: runId });
  };
  build();
})();
