  // ---------------------------------------------------------------------------------------------
  // Helpers. All are non-enumerable, so JSON.stringify(ALEXANDRIA) is still pure data.
  // Every id in the corpus is globally unique; the helpers below resolve any of them.
  // ---------------------------------------------------------------------------------------------
  var INDEX = null;
  var BACK = null;
  var MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

  function index() {
    if (INDEX) return INDEX;
    var ix = Object.create(null);
    function put(id, type, item, parent) { ix[id] = { id: id, type: type, item: item, parent: parent || null }; }
    A.motifs.forEach(function (m) { put(m.id, 'motif', m); });
    A.works.forEach(function (w) {
      put(w.id, 'work', w);
      w.passages.forEach(function (p) { put(p.id, 'passage', p, w.id); });
    });
    A.texts.forEach(function (t) {
      put(t.id, 'text', t, t.workId);
      t.blocks.forEach(function (b) { put(b.id, 'block', b, t.id); });
      t.footnotes.forEach(function (f) { put(f.id, 'footnote', f, t.id); });
    });
    A.manuscripts.forEach(function (ms) {
      put(ms.id, 'manuscript', ms);
      ms.chapters.forEach(function (c) { put(c.id, 'chapter', c, ms.id); });
      ms.characters.forEach(function (c) { put(c.id, 'character', c, ms.id); });
    });
    A.annotations.forEach(function (a) { put(a.id, 'annotation', a, a.target); });
    A.memories.forEach(function (h) { put(h.id, 'memory', h); });
    A.agents.forEach(function (ag) {
      put(ag.id, 'agent', ag);
      ag.memory.understanding.forEach(function (x) { put(x.id, 'understanding', x, ag.id); });
      ag.memory.interpretations.forEach(function (x) { put(x.id, 'interpretation', x, ag.id); });
      ag.memory.hypotheses.forEach(function (x) { put(x.id, 'hypothesis', x, ag.id); });
      ag.memory.research.forEach(function (x) { put(x.id, 'research', x, ag.id); });
    });
    A.summons.forEach(function (s) { put(s.id, 'summons', s); });
    A.discoveries.forEach(function (d) { put(d.id, 'discovery', d); });
    A.meta.correspondents.forEach(function (c) { put(c.id, 'person', c); });
    put(A.meta.owner.id, 'person', A.meta.owner);
    return (INDEX = ix);
  }

  /** entry(id) -> { id, type, item, parent } or null. */
  function entry(id) { return index()[id] || null; }
  /** get(id) -> the object itself, or null. */
  function get(id) { var e = entry(id); return e ? e.item : null; }
  /** typeOf(id) -> 'work' | 'passage' | 'text' | 'block' | 'footnote' | 'manuscript' | 'chapter' | 'character' | 'motif'
   *  | 'annotation' | 'memory' | 'agent' | 'understanding' | 'interpretation' | 'hypothesis' | 'research' | 'summons'
   *  | 'discovery' | 'person' | null */
  function typeOf(id) { var e = entry(id); return e ? e.type : null; }

  /** formatDate('2019-03-17') -> '17 Mar 2019' */
  function formatDate(iso) {
    if (!iso) return '';
    var p = String(iso).slice(0, 10).split('-');
    return parseInt(p[2], 10) + ' ' + MONTHS[parseInt(p[1], 10) - 1] + ' ' + p[0];
  }

  function clip(s, n) { s = String(s || ''); return s.length > n ? s.slice(0, n - 1).replace(/[\s,;:.]+\S*$/, '') + '…' : s; }

  /** textOf(id) -> plain text of the thing, paragraphs joined by blank lines (verse lines by newlines). */
  function textOf(id) {
    var e = entry(id);
    if (!e) return '';
    var x = e.item;
    switch (e.type) {
      case 'block': return x.lines ? x.lines.map(function (l) { return l.text; }).join('\n') : x.text;
      case 'footnote': return x.paragraphs.join('\n\n');
      case 'passage': return x.text;
      case 'text': return x.blocks.map(function (b) { return textOf(b.id); }).join('\n\n');
      case 'chapter': return (x.text || x.opening || [x.summary]).join('\n\n');
      case 'memory': return x.text.concat((x.turns || []).map(function (t) { return t.text; })).join('\n\n');
      case 'annotation': return x.note || x.quote;
      case 'work': return x.note;
      case 'motif': return x.gloss;
      case 'character': return x.note;
      case 'understanding': case 'interpretation': return x.text;
      case 'hypothesis': return x.claim;
      case 'research': return x.summary;
      case 'summons': return x.response.join('\n\n');
      case 'discovery': return x.thesis + '\n\n' + x.explanation;
      case 'manuscript': return x.synopsis.join('\n\n');
      case 'agent': return x.self;
      case 'person': return x.note || x.oneLine || '';
      default: return '';
    }
  }

  /** label(id) -> a short human label, e.g. 'Moby-Dick · ch. 42 · ¶26', 'journal, 17 Mar 2019 — Snow-blind'. */
  function label(id) {
    var e = entry(id);
    if (!e) return String(id);
    var x = e.item, p;
    switch (e.type) {
      case 'work': return x.short;
      case 'passage': return get(e.parent).short + ' · ' + x.loc;
      case 'text': return get(x.workId).short + ' · ' + x.short;
      case 'block':
        p = get(e.parent);
        if (x.lines && x.lines.length && x.lines[0].n != null) {
          return get(p.workId).short + ' · ' + p.short + ' · ' + (x.lines.length > 1 ? 'll. ' + x.lines[0].n + '–' + x.lines[x.lines.length - 1].n : 'l. ' + x.lines[0].n);
        }
        return get(p.workId).short + ' · ' + p.short + ' · ¶' + x.n;
      case 'footnote': p = get(e.parent); return get(p.workId).short + ' · ' + p.short + ' · note ' + x.mark;
      case 'manuscript': return x.title;
      case 'chapter': return get(e.parent).title + ' · ' + x.n + ' · ' + x.title;
      case 'character': return x.name;
      case 'motif': return x.name;
      case 'annotation': return x.kind + ', ' + formatDate(x.date) + ' — “' + clip(x.quote, 48) + '”';
      case 'memory': return x.kind.replace(/-/g, ' ') + ', ' + formatDate(x.date) + ' — ' + x.title;
      case 'agent': return x.name;
      case 'understanding': case 'interpretation': return x.title;
      case 'hypothesis': return clip(x.claim, 72);
      case 'research': return clip(x.question, 72);
      case 'summons': return clip(x.prompt, 72);
      case 'discovery': return x.title;
      case 'person': return x.name;
      default: return String(id);
    }
  }

  /** provenanceOf(id) -> 'book' | 'human' | 'claude' | 'codex' | 'antigravity' | 'correspondent' */
  function provenanceOf(id) {
    var e = entry(id);
    if (!e) return null;
    switch (e.type) {
      case 'work': return e.item.id === 'w-tide-machine' ? 'human' : 'book';
      case 'passage': case 'text': case 'block': case 'footnote': return 'book';
      case 'manuscript': case 'chapter': case 'character': case 'annotation': case 'motif': return 'human';
      case 'memory': return e.item.voice || 'human';
      case 'agent': return e.item.id;
      case 'understanding': case 'interpretation': case 'hypothesis': case 'research': return e.parent;
      case 'summons': case 'discovery': return e.item.agent;
      case 'person': return e.item.id === A.meta.owner.id ? 'human' : 'correspondent';
      default: return null;
    }
  }

  /** dateOf(id) -> ISO date string the thing entered the archive, or null. */
  function dateOf(id) {
    var e = entry(id);
    if (!e) return null;
    var x = e.item;
    return x.date || x.acquired || x.lastEdited || x.created || x.updated || x.started || null;
  }

  /** refsFrom(id) -> [{ to, rel }] every id this thing points at. */
  function refsFrom(id) {
    var e = entry(id), out = [];
    if (!e) return out;
    var x = e.item;
    function add(to, rel) { if (to && to !== id) out.push({ to: to, rel: rel }); }
    (x.motifs || []).forEach(function (m) { add(m, 'motif'); });
    switch (e.type) {
      case 'work': (x.anchorTexts || []).forEach(function (t) { add(t, 'text'); }); break;
      case 'passage': case 'text': add(e.parent, 'work'); break;
      case 'block': case 'footnote': add(e.parent, 'text'); if (x.block) add(x.block, 'host'); (x.fn || []).forEach(function (f) { add(f, 'footnote'); }); break;
      case 'chapter': case 'character': add(e.parent, 'manuscript'); break;
      case 'motif': (x.related || []).forEach(function (m) { add(m, 'related'); }); break;
      case 'annotation': add(x.target, 'annotates'); (x.links || []).forEach(function (l) { add(l, 'link'); }); break;
      case 'memory': (x.links || []).forEach(function (l) { add(l, 'link'); }); if (x.with) add(x.with, 'with'); break;
      case 'interpretation': add(x.target, 'reads'); break;
      case 'hypothesis': x.evidence.forEach(function (ev) { add(ev.ref, ev.weight < 0 ? 'evidence-against' : 'evidence'); }); break;
      case 'research': x.sources.forEach(function (s) { add(s.ref, 'source'); }); break;
      case 'summons':
        add(x.agent, 'agent'); add(x.anchor.ref, 'anchor');
        x.residue.crossrefs.forEach(function (c) { add(c.from, 'crossref'); add(c.to, 'crossref'); });
        (x.residue.memory || []).forEach(function (m) { add(m, 'residue'); });
        if (x.residue.hypothesis) add(x.residue.hypothesis.id, 'hypothesis');
        break;
      case 'discovery': add(x.agent, 'agent'); x.nodes.forEach(function (n) { add(n.ref, 'node'); }); break;
    }
    return out;
  }

  /** backlinks(id) -> [{ from, rel }] every thing that points at this id (motif membership excluded; use byMotif). */
  function backlinks(id) {
    if (!BACK) {
      BACK = Object.create(null);
      Object.keys(index()).forEach(function (from) {
        var seen = Object.create(null);
        refsFrom(from).forEach(function (r) {
          if (r.rel === 'motif' || seen[r.to + r.rel]) return;
          seen[r.to + r.rel] = 1;
          (BACK[r.to] || (BACK[r.to] = [])).push({ from: from, rel: r.rel });
        });
      });
    }
    return BACK[id] || [];
  }

  /** annotationsOn(id) -> annotations on a work, text, block, footnote or passage, in date order. */
  function annotationsOn(id) {
    return A.annotations.filter(function (a) {
      return a.target === id || a.textId === id || a.workId === id;
    }).sort(function (a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : 0; });
  }

  /** byMotif(motifId) -> { works, passages, chapters, annotations, memories, discoveries } carrying that motif. */
  function byMotif(m) {
    function has(x) { return x.motifs && x.motifs.indexOf(m) !== -1; }
    var passages = [], chapters = [];
    A.works.forEach(function (w) { w.passages.forEach(function (p) { if (has(p)) passages.push(p); }); });
    A.manuscripts.forEach(function (ms) { ms.chapters.forEach(function (c) { if (has(c)) chapters.push(c); }); });
    return {
      works: A.works.filter(has), passages: passages, chapters: chapters,
      annotations: A.annotations.filter(has), memories: A.memories.filter(has), discoveries: A.discoveries.filter(has),
    };
  }

  /** timeline() -> every dated thing, oldest first: [{ date, id, type, provenance, label }]. */
  function timeline() {
    var out = [];
    function push(x, type) { out.push({ date: dateOf(x.id), id: x.id, type: type, provenance: provenanceOf(x.id), label: label(x.id) }); }
    A.works.forEach(function (w) { push(w, 'work'); });
    A.annotations.forEach(function (a) { push(a, 'annotation'); });
    A.memories.forEach(function (h) { push(h, 'memory'); });
    A.summons.forEach(function (s) { push(s, 'summons'); });
    A.discoveries.forEach(function (d) { push(d, 'discovery'); });
    A.agents.forEach(function (ag) {
      ag.memory.interpretations.forEach(function (x) { push(x, 'interpretation'); });
      ag.memory.hypotheses.forEach(function (x) { push(x, 'hypothesis'); });
      ag.memory.research.forEach(function (x) { push(x, 'research'); });
    });
    return out.sort(function (a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : 0; });
  }

  /** locate(id, quote) -> { start, end } character offsets of quote inside textOf(id), or null. */
  function locate(id, quote) {
    var t = textOf(id), i = t.indexOf(quote);
    return i === -1 ? null : { start: i, end: i + quote.length };
  }

  /** agent('claude') -> the agent object. */
  function agent(id) { for (var i = 0; i < A.agents.length; i++) if (A.agents[i].id === id) return A.agents[i]; return null; }

  /** wordCount(stringOrArray) */
  function wordCount(s) { return ((Array.isArray(s) ? s.join(' ') : String(s || '')).match(/\S+/g) || []).length; }

  var helpers = {
    entry: entry, get: get, typeOf: typeOf, label: label, textOf: textOf, provenanceOf: provenanceOf, dateOf: dateOf,
    refsFrom: refsFrom, backlinks: backlinks, annotationsOn: annotationsOn, byMotif: byMotif, timeline: timeline,
    locate: locate, agent: agent, formatDate: formatDate, wordCount: wordCount,
  };
  Object.keys(helpers).forEach(function (k) {
    Object.defineProperty(A, k, { value: helpers[k], enumerable: false, writable: true, configurable: true });
  });
