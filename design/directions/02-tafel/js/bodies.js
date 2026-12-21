/* bodies.js — the mapping from the archive to morphology. Every parameter below is read from the corpus;
   the legend returned with each body states the mapping in words, so the form can be checked against the data. */
(function () {
  'use strict';
  const A = window.ALEXANDRIA, M = window.MORPH, { clamp } = M;
  const H = (window.H = window.H || {});
  H.A = A;
  const TODAY = new Date(A.meta.today + 'T12:00:00Z');
  const days = (iso) => iso ? Math.round((TODAY - new Date(iso.slice(0, 10) + 'T12:00:00Z')) / 864e5) : 1e5;
  H.daysAgo = days;
  const wc = (t) => (t.match(/\S+/g) || []).length;

  const RAD = ['novel', 'travel', 'history of science', 'letters'];
  const NAS = ['essays', 'philosophy', 'theology', 'criticism'];
  const PEN = ['poetry', 'drama', 'scripture'];
  H.classOf = function (w) {
    if (RAD.includes(w.kind)) return 'radiolarian';
    if (NAS.includes(w.kind)) return 'nassellarian';
    if (PEN.includes(w.kind)) return 'pennate';
    return 'centric';
  };
  const CLASS_NAME = { radiolarian: 'Spumellaria', nassellarian: 'Nassellaria', pennate: 'Pennales', centric: 'Centrales', colony: 'Siphonophorae', foram: 'Foraminifera', chain: 'Chaetoceros' };
  H.className = (c) => CLASS_NAME[c] || c;
  const era = (y) => (y < 1500 ? 0 : y < 1800 ? 1 : y < 1900 ? 2 : 3);

  function workParams(w, lod) {
    const cls = H.classOf(w), d = days(w.lastOpened), tissue = clamp(1 - d / 500, 0, 1), alive = d <= 21;
    const ann = Math.sqrt(clamp(w.annotationCount / 212, 0, 1)), seed = M.hash(w.id), e = era(w.year);
    const fine = clamp(Math.round(Math.log2(Math.max(64, w.pages) / 120)), 0, 4);
    if (cls === 'radiolarian') return { cls, p: {
      n: Math.max(3, w.motifs.length), shells: clamp(1 + w.timesRead, 1, 5), spineLen: 8 + 46 * ann, rings: [4, 5, 7, 10][lod] + ([0, 0, 1, 2][lod] * fine * 0.5 | 0),
      complete: w.progress, veil: !!w.translator, broken: w.status === 'abandoned', tissue: tissue * 0.9, alive, sides: [4, 12, 6, 6][e],
      bySpines: w.anchorTexts.length ? 12 : w.passages.length ? 7 : 0, barbs: w.annotationCount > 100 ? 3 : w.annotationCount > 50 ? 2 : 0, seed, lod } };
    if (cls === 'nassellarian') return { cls, p: {
      segs: clamp(w.subjects.length, 2, 5), n: clamp(w.motifs.length, 3, 8), horn: 6 + 34 * ann, feet: 14 + 6 * w.timesRead, rows: [1, 2, 3, 5][lod] + (lod >= 2 ? (fine > 2 ? 1 : 0) : 0),
      complete: w.progress, tissue: tissue * 0.9, alive, seed, lod, sides: [4, 12, 6, 6][e] } };
    if (cls === 'pennate') return { cls, p: {
      striae: clamp(Math.round(w.pages / 9), 10, [14, 30, 56, 86][lod]), shape: ['pinnularia', 'capitate', 'navicula', 'gomphonema'][e], W: 10 + Math.min(8, w.timesRead * 1.3), L: 62 + 14 * ann,
      complete: w.progress, tissue: tissue * 0.9, alive, punctate: !!w.translator, lod } };
    return { cls, p: {
      n: clamp(w.motifs.length * 2, 6, 14), variant: (w.kind === 'cartography' || w.kind === 'art') ? 'arachno' : (w.kind === 'natural history' || w.kind === 'journal') ? 'actino' : 'coscino',
      processes: Math.min(8, w.timesRead), complete: w.progress, tissue: tissue * 0.9, alive, seed, lod, hub: 0.16 + 0.1 * ann } };
  }
  function workLegend(w) {
    const cls = H.classOf(w), L = [];
    if (cls === 'radiolarian') {
      L.push(['symmetry', w.motifs.length + '-fold', w.motifs.length + ' motifs']);
      L.push(['shells', String(clamp(1 + w.timesRead, 1, 5)), 'read ' + w.timesRead + ' time' + (w.timesRead === 1 ? '' : 's')]);
      L.push(['spines', '', w.annotationCount + ' notes of hers']);
      L.push(['lattice', '', w.pages + ' pages']);
      if (w.translator) L.push(['veil', '', 'tr. ' + w.translator]);
    } else if (cls === 'nassellarian') {
      L.push(['segments', String(clamp(w.subjects.length, 2, 5)), w.subjects.join(', ')]);
      L.push(['feet', String(clamp(w.motifs.length, 3, 8)), w.motifs.length + ' motifs']);
      L.push(['horn', '', w.annotationCount + ' notes of hers']);
    } else if (cls === 'pennate') {
      L.push(['striae', '', w.pages + ' pages, as lines']);
      L.push(['breadth', '', 'read ' + w.timesRead + ' time' + (w.timesRead === 1 ? '' : 's')]);
      L.push(['outline', '', ['before 1500', '1500–1800', 'nineteenth century', 'after 1900'][era(w.year)]]);
    } else {
      L.push(['sectors', String(clamp(w.motifs.length * 2, 6, 14)), w.motifs.length + ' motifs, raised']);
      L.push(['processes', String(Math.min(8, w.timesRead)), 'times read']);
    }
    if (w.progress < 0.995) L.push(['dotted', Math.round((1 - w.progress) * 100) + '%', 'not yet read']);
    if (w.status === 'abandoned') L.push(['fracture', '', 'abandoned']);
    const d = days(w.lastOpened);
    if (d <= 500) L.push(['carmine', '', d <= 21 ? 'open this month' : 'opened ' + H.date(w.lastOpened)]);
    return L;
  }

  function colonyParams(ms, lod, aliveId) {
    const parts = ms.parts.map((pt) => ({ title: pt.title, state: pt.status, zooids: [] }));
    for (const c of ms.chapters) {
      const pi = clamp((c.part || 1) - 1, 0, parts.length - 1);
      const beads = A.summons.filter((s) => s.anchor.ref === c.id).length + A.agents.reduce((n, a) => n + a.memory.interpretations.filter((i) => i.target === c.id).length, 0);
      parts[pi].zooids.push({ id: c.id, n: c.n, size: c.words / 4200, state: c.status, tent: c.motifs.length, alive: aliveId ? c.id === aliveId : days(c.lastEdited) <= 14, beads });
    }
    return { parts: parts.filter((p) => p.zooids.length), lod, seed: M.hash(ms.id), unit: 30 };
  }

  const COIL = { journal: 'spiral', 'reading-log': 'spiral', letter: 'uniserial', 'letter-received': 'uniserial', email: 'uniserial', 'email-received': 'uniserial', postcard: 'uniserial',
    list: 'biserial', conversation: 'biserial', messages: 'biserial', dream: 'cluster', fragment: 'spiral', 'voice-note': 'flask', photo: 'orb' };
  H.coilOf = (m) => COIL[m.kind] || 'spiral';
  function memoryParams(m, lod) {
    const coil = H.coilOf(m), ch = [{ size: 0.25 }];
    if (m.turns && m.turns.length) for (const t of m.turns) ch.push({ size: wc(t.text) / 45, blue: !!A.agent(t.who), dotted: false });
    else for (const t of m.text) ch.push({ size: wc(t) / 55 });
    if (m.voice === 'correspondent') ch.forEach((c) => { c.recd = true; });
    const last = ch[ch.length - 1]; if (coil === 'spiral' || coil === 'cluster') last.spines = Math.min(9, m.links.length);
    if (m.id === 'h-' + A.meta.today) last.tissue = 'carmine';
    return { chambers: ch, coil, lod, seed: M.hash(m.id) % 9973, broken: m.kind === 'fragment' };
  }

  function hypParams(h, lod) {
    const ev = h.evidence, spines = ev.map((e) => ({ len: 30 + 8 * Math.min(3, Math.round(e.note.length / 60)), broken: e.weight < 0 }));
    while (spines.length < 3) spines.push({ len: 30, dotted: true });
    const tech = { claude: { sides: 6 }, codex: { sides: 12, fill: 0.55 }, antigravity: { sides: 12, wash: true } }[h.agent] || {};
    return Object.assign({ n: spines.length, spines, shells: clamp(h.history.length, 1, 4), complete: clamp(h.confidence, 0.04, 1), gap: -0.75, blueTissue: true, tissue: h.status === 'confirmed-by-human' ? 0 : 0.25,
      pin: h.status === 'rejected-by-human', broken: h.status === 'abandoned', lod, seed: M.hash(h.id), humanMark: h.status === 'confirmed-by-human' }, tech);
  }

  const cache = new Map();
  /* H.body(id, lod, opts) → Drawing */
  H.body = function (id, lod, opts) {
    lod = lod == null ? 2 : lod; opts = opts || {};
    const key = id + '|' + lod + '|' + (opts.alive || '') + (opts.key || '');
    if (cache.has(key)) return cache.get(key);
    const t = A.typeOf(id), it = A.get(id); let D;
    const work = (w) => { const { cls, p } = workParams(w, lod); return M[cls](p); };
    if (t === 'work') D = work(it);
    else if (t === 'passage') D = work(A.get(it.workId));
    else if (t === 'text') D = work(A.get(it.workId));
    else if (t === 'block' || t === 'footnote') D = work(A.get(A.get(id.split(':')[0]).workId));
    else if (t === 'manuscript') D = M.colony(colonyParams(it, lod, opts.alive));
    else if (t === 'chapter') D = M.colony(colonyParams(A.get(it.manuscriptId), lod, id));
    else if (t === 'character') D = M.colony(colonyParams(A.manuscripts.find((m) => (m.characters || []).some((c) => c.id === id)) || A.manuscripts[0], lod));
    else if (t === 'memory') D = M.foram(memoryParams(it, lod));
    else if (t === 'hypothesis') {
      const p = hypParams(it, lod); D = M.radiolarian(p);
    }
    else if (t === 'understanding') D = M.centric({ n: clamp((it.revisions.length + 1) * 2, 4, 12), variant: 'arachno', lod, seed: M.hash(id), rings: 2 + Math.min(6, Math.round(it.text.length / 120)) });
    else if (t === 'interpretation') D = M.pennate({ striae: clamp(Math.round(wc(it.text) / 4), 8, [12, 22, 40, 60][lod]), complete: it.confidence, lod, shape: 'navicula', W: 13, L: 60 });
    else if (t === 'research') D = M.nassellarian({ segs: clamp(it.findings.length, 2, 5), n: clamp(it.sources.length, 3, 8), lod, seed: M.hash(id), horn: 16 });
    else if (t === 'motif') D = M.centric({ n: clamp(it.related.length * 2, 4, 12), variant: 'actino', lod, seed: M.hash(id), processes: it.related.length });
    else if (t === 'discovery') D = M.centric({ n: it.nodes.length, variant: 'arachno', lod, rings: 2 + Math.round(it.strength * 5), complete: it.status === 'new' ? 0 : 1, seed: M.hash(id) });
    else if (t === 'agent') D = H.sigil(id, lod);
    else if (t === 'annotation') D = work(A.get(it.workId));
    else if (t === 'summons') D = H.sigil(it.agent, lod);
    else D = M.foram({ chambers: [{ size: 1 }], coil: 'orb', lod });
    cache.set(key, D); return D;
  };
  H.sigil = function (agent, lod) {
    lod = lod == null ? 1 : lod;
    if (agent === 'claude') return M.pennate({ striae: [9, 16, 30, 44][lod], lod, L: 46, W: 9, shape: 'navicula' });
    if (agent === 'codex') return M.centric({ n: 6, variant: 'coscino', lod: Math.max(1, lod), R: 30, hub: 0.12 });
    return M.radiolarian({ n: 4, shells: 1, lod, R: 20, spineLen: 22, sides: 12, polar: 0, tilt: [0.5, -0.4], noStipple: true, opaque: true, rings: [4, 5, 6, 8][lod] });
  };
  /* sized SVG string. size = the longer side in px */
  H.svg = function (D, size, cls, extra) {
    const k = size / Math.max(D.w, D.h, 1);
    return D.svg({ cls: cls || '', attrs: ' width="' + Math.round(D.w * k + 8 * k) + '" height="' + Math.round(D.h * k + 8 * k) + '"' + (extra || '') });
  };
  H.lodFor = (size) => (size < 30 ? 0 : size < 52 ? 1 : size < 230 ? 2 : 3);
  H.bodySVG = (id, size, lod, cls, opts) => H.svg(H.body(id, lod == null ? H.lodFor(size) : lod, opts), size, cls || (size < 30 ? 'small' : ''));
  H.legend = function (id) {
    const t = A.typeOf(id), it = A.get(id);
    if (t === 'work') return workLegend(it);
    if (t === 'manuscript') return [['polyps', String(it.chapters.length), 'chapters'], ['length', '', 'words in each'], ['bells', String(it.parts.length * 2), it.parts.length + ' parts'], ['shaded', '', 'revised'], ['contour', '', 'drafted'], ['red thread', '', 'stalled'], ['dotted', '', 'not written']];
    if (t === 'memory') return [['chambers', String(Math.max(it.text.length, (it.turns || []).length)), it.turns ? 'turns' : 'paragraphs'], ['coiling', H.coilOf(it), it.kind], ['spines', String(it.links.length), 'things it points at']];
    if (t === 'hypothesis') return [['spines', String(it.evidence.length), 'pieces of evidence'], ['snapped', String(it.evidence.filter((e) => e.weight < 0).length), 'against'], ['inked', Math.round(it.confidence * 100) + '%', 'confidence'], ['shells', String(it.history.length), 'times revised']];
    return [];
  };
  H.workParams = workParams; H.colonyParams = colonyParams; H.memoryParams = memoryParams; H.hypParams = hypParams; H.wc = wc;
})();
