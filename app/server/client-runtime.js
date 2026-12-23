  // ---------------------------------------------------------------------------------------------
  /* global A */ // what server/corpus.mjs puts before this
  // Helpers. All are non-enumerable, so JSON.stringify(ALEXANDRIA) is still pure data.
  // Every id in the corpus is globally unique; the helpers below resolve any of them.
  // ---------------------------------------------------------------------------------------------
  var INDEX = null;
  var BACK = null;
  var MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  var LOAD_INFLIGHT = Object.create(null);
  var WORK_TEXTS_INFLIGHT = Object.create(null);
  var WORK_TEXTS_LOADED = Object.create(null);
  var PREFETCH_INFLIGHT = Object.create(null);
  var LOADED_ORDER = [];
  var PINNED_TEXTS = Object.create(null);
  var LAST_EXPLICIT_LOAD = null;
  var MAX_CACHED_TEXTS = 24;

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
    (A.linkedNotes || []).forEach(function (n) { put(n.id, 'note-doc', n); });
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

  function parseVirtualRef(id) {
    if (typeof id !== 'string') return null;
    var colon = id.lastIndexOf(':');
    if (colon <= 0) return null;
    var prefix = id.slice(0, colon);
    var suffix = id.slice(colon + 1);
    if (!suffix) return null;
    var ix = index();
    var parentEntry = ix[prefix];
    if (parentEntry && parentEntry.type === 'text') {
      var isFn = /^fn/i.test(suffix);
      return {
        textId: prefix,
        text: parentEntry.item,
        type: isFn ? 'footnote' : 'block',
        suffix: suffix,
        mark: isFn ? suffix.slice(2) : suffix,
      };
    }
    if (A.meta && A.meta.chaptersOnDemand && /^t-/.test(prefix)) {
      var isFnLean = /^fn/i.test(suffix);
      return {
        textId: prefix,
        text: null,
        type: isFnLean ? 'footnote' : 'block',
        suffix: suffix,
        mark: isFnLean ? suffix.slice(2) : suffix,
      };
    }
    return null;
  }

  /** textIdOf(id) -> containing chapter text id (works even before chapter blocks load), or null. */
  function textIdOf(id) {
    if (!id) return null;
    var e = index()[id];
    if (e) {
      if (e.type === 'text') return e.id;
      if (e.type === 'block' || e.type === 'footnote') return e.parent;
      if (e.type === 'annotation') return e.item.textId || textIdOf(e.item.target);
      return null;
    }
    var vr = parseVirtualRef(id);
    if (vr) return vr.textId;
    return null;
  }

  /** Forget the cached id index and backlinks so callers can mutate A collections cleanly. */
  function reindex() { INDEX = null; BACK = null; }

  /** entry(id) -> { id, type, item, parent } or null. */
  function entry(id) { return index()[id] || null; }
  /** get(id) -> the object itself, or null. */
  function get(id) { var e = entry(id); return e ? e.item : null; }
  /** typeOf(id) -> 'work' | 'passage' | 'text' | 'block' | 'footnote' | 'manuscript' | 'chapter' | 'character' | 'motif'
   *  | 'annotation' | 'memory' | 'agent' | 'understanding' | 'interpretation' | 'hypothesis' | 'research' | 'summons'
   *  | 'discovery' | 'person' | null */
  function typeOf(id) {
    var e = entry(id);
    if (e) return e.type;
    var vr = parseVirtualRef(id);
    return vr ? vr.type : null;
  }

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
      case 'note-doc': return x.opening || x.text || '';
      case 'work': return x.note;
      case 'motif': return x.gloss;
      case 'character': return x.note;
      case 'understanding': case 'interpretation': return x.text;
      case 'hypothesis': return x.claim;
      case 'research': return x.summary;
      case 'summons': return x.response.join('\n\n');
      case 'discovery': return x.thesis + '\n\n' + x.explanation;
      case 'manuscript': return x.synopsis.join('\n\n');
      case 'agent': return '';
      case 'person': return x.note || x.oneLine || '';
      default: return '';
    }
  }

  /** label(id) -> a short human label, e.g. 'Moby-Dick · ch. 42 · ¶26', 'journal, 17 Mar 2019 — Snow-blind'. */
  function label(id) {
    var e = entry(id);
    if (!e) {
      var vr = parseVirtualRef(id);
      if (vr) {
        if (vr.text) {
          var vw = get(vr.text.workId);
          var bookPart = vw ? vw.short : vr.text.workId;
          var chPart = vr.text.short || vr.text.title;
          return vr.type === 'footnote'
            ? bookPart + ' · ' + chPart + ' · note ' + vr.mark
            : bookPart + ' · ' + chPart + ' · ¶' + vr.suffix;
        }
        return vr.type === 'footnote'
          ? vr.textId + ' · note ' + vr.mark
          : vr.textId + ' · ¶' + vr.suffix;
      }
      return String(id);
    }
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
      case 'note-doc': return x.title || x.relPath || String(id);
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
    if (!e) {
      var vr = parseVirtualRef(id);
      return vr ? 'book' : null;
    }
    switch (e.type) {
      case 'work': return e.item.id === 'w-tide-machine' ? 'human' : 'book';
      case 'passage': case 'text': case 'block': case 'footnote': return 'book';
      case 'manuscript': case 'chapter': case 'character': case 'annotation': case 'note-doc': case 'motif': return 'human';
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

  // ---------- On-demand chapter text loading with bounded LRU cache ----------

  function isTextLoaded(id) {
    var t = get(id);
    if (!t || typeOf(id) !== 'text') return false;
    if (t._blocksLoaded === false) return false;
    return Array.isArray(t.blocks) && (t.blocks.length > 0 || t.blockCount === 0);
  }

  function touchLoadedOrder(id) {
    var idx = LOADED_ORDER.indexOf(id);
    if (idx !== -1) LOADED_ORDER.splice(idx, 1);
    LOADED_ORDER.push(id);
    var pinnedCount = Object.keys(PINNED_TEXTS).length;
    var cacheLimit = Math.max(MAX_CACHED_TEXTS, pinnedCount + 6);
    while (LOADED_ORDER.length > cacheLimit) {
      var evictIdx = -1;
      for (var i = 0; i < LOADED_ORDER.length; i++) {
        var cand = LOADED_ORDER[i];
        if (cand !== id && cand !== LAST_EXPLICIT_LOAD && !PINNED_TEXTS[cand]) { evictIdx = i; break; }
      }
      if (evictIdx === -1) break;
      var evictId = LOADED_ORDER.splice(evictIdx, 1)[0];
      var evictText = get(evictId);
      if (evictText && evictText._blocksLoaded !== undefined) {
        if (INDEX) {
          (evictText.blocks || []).forEach(function (b) { delete INDEX[b.id]; });
          (evictText.footnotes || []).forEach(function (f) { delete INDEX[f.id]; });
        }
        evictText.blocks = [];
        evictText.footnotes = [];
        evictText._blocksLoaded = false;
        BACK = null;
      }
    }
  }

  function hydrateTextInPlace(target, payload) {
    var ix = index();
    if (Array.isArray(target.blocks)) {
      target.blocks.forEach(function (b) { delete ix[b.id]; });
    }
    if (Array.isArray(target.footnotes)) {
      target.footnotes.forEach(function (f) { delete ix[f.id]; });
    }
    var keys = Object.keys(payload);
    for (var i = 0; i < keys.length; i++) {
      var k = keys[i];
      if (k === 'annotations') continue;
      target[k] = payload[k];
    }
    target.blocks = Array.isArray(payload.blocks) ? payload.blocks : [];
    target.footnotes = Array.isArray(payload.footnotes) ? payload.footnotes : [];
    target._blocksLoaded = true;
    ix[target.id] = { id: target.id, type: 'text', item: target, parent: target.workId || null };
    target.blocks.forEach(function (b) { ix[b.id] = { id: b.id, type: 'block', item: b, parent: target.id }; });
    target.footnotes.forEach(function (f) { ix[f.id] = { id: f.id, type: 'footnote', item: f, parent: target.id }; });
    if (Array.isArray(payload.annotations) && payload.annotations.length) {
      payload.annotations.forEach(function (ann) {
        if (!ann || !ann.id) return;
        // The archive may have been read again while this chapter was coming: then the list is newer than the index.
        if (!ix[ann.id] && !A.annotations.some(function (a) { return a.id === ann.id; })) {
          A.annotations.push(ann);
          ix[ann.id] = { id: ann.id, type: 'annotation', item: ann, parent: ann.target || target.id };
        }
      });
    }
    BACK = null;
    touchLoadedOrder(target.id);
    return target;
  }

  function isWorkTextsLoaded(workId) {
    if (!workId) return false;
    if (WORK_TEXTS_LOADED[workId]) return true;
    var w = get(workId);
    if (!w) return false;
    if (A.meta && !A.meta.chaptersOnDemand) return true;
    var expected = typeof w.chapterCount === 'number' ? w.chapterCount : 0;
    if (expected === 0) {
      if (A.meta && A.meta.indexing && A.meta.indexing.active) return false;
      return true;
    }
    // Every chapter can be known one by one, through a note in each: the list the book is read by is still to come then.
    if ((w.anchorTexts || []).length < expected) return false;
    var count = 0;
    for (var i = 0; i < A.texts.length; i++) {
      if (A.texts[i].workId === workId) count++;
    }
    return count >= expected && (!Array.isArray(w.anchorTexts) || w.anchorTexts.length >= expected);
  }

  function loadWorkTexts(workId, opts) {
    opts = opts || {};
    if (!workId || typeof workId !== 'string') {
      return Promise.reject(new Error('No book was specified.'));
    }
    if (isWorkTextsLoaded(workId) && !opts.force) {
      return Promise.resolve(A.texts.filter(function (t) { return t.workId === workId; }));
    }
    if (WORK_TEXTS_INFLIGHT[workId] && !opts.force) {
      return WORK_TEXTS_INFLIGHT[workId];
    }
    if (typeof fetch !== 'function') {
      return Promise.reject(new Error('Chapter list cannot be fetched in this environment.'));
    }
    var req = fetch('/api/works/' + encodeURIComponent(workId) + '/texts', { cache: 'no-store' })
      .then(function (res) {
        if (res.status === 404) throw new Error('Book not found.');
        if (res.status === 403) return refused(res, 'Could not load chapter list.');
        if (!res.ok) throw new Error('Could not load chapter list.');
        return res.json();
      }, function () {
        throw new Error('Could not reach the local server.');
      })
      .then(function (data) {
        delete WORK_TEXTS_INFLIGHT[workId];
        if (A.loadWorkTexts !== loadWorkTexts) return A.loadWorkTexts(workId); // the archive was read again meanwhile
        var list = (data && Array.isArray(data.texts)) ? data.texts : [];
        var ix = index();
        var merged = [];
        for (var i = 0; i < list.length; i++) {
          var item = list[i];
          if (!item || !item.id) continue;
          var existing = ix[item.id] && ix[item.id].type === 'text' ? ix[item.id].item : null;
          if (existing) {
            var keepBlocks = existing._blocksLoaded === true;
            var keys = Object.keys(item);
            for (var k = 0; k < keys.length; k++) {
              var key = keys[k];
              if (keepBlocks && (key === 'blocks' || key === 'footnotes' || key === '_blocksLoaded')) continue;
              existing[key] = item[key];
            }
            merged.push(existing);
          } else {
            item.blocks = Array.isArray(item.blocks) ? item.blocks : [];
            item.footnotes = Array.isArray(item.footnotes) ? item.footnotes : [];
            if (item._blocksLoaded === undefined) item._blocksLoaded = false;
            A.texts.push(item);
            ix[item.id] = { id: item.id, type: 'text', item: item, parent: item.workId || workId };
            merged.push(item);
          }
        }
        var w = get(workId);
        if (w) {
          w.anchorTexts = merged.map(function (t) { return t.id; });
          w.chapterCount = merged.length;
        }
        WORK_TEXTS_LOADED[workId] = true;
        BACK = null;
        return merged;
      }, function (err) {
        delete WORK_TEXTS_INFLIGHT[workId];
        throw err instanceof Error ? err : new Error('Could not load chapter list.');
      });
    WORK_TEXTS_INFLIGHT[workId] = req;
    return req;
  }

  // After a restart an open page's token no longer counts, and the server says what to do; that is what is shown.
  function refused(res, otherwise) {
    return res.json().then(function (data) { return data; }, function () { return null; }).then(function (data) {
      throw new Error((data && data.code === 'invalid_token' && data.error) || otherwise);
    });
  }

  function pinText(id) {
    var tid = textIdOf(id) || id;
    if (tid) PINNED_TEXTS[tid] = true;
  }

  function unpinText(id) {
    var tid = textIdOf(id) || id;
    if (tid) delete PINNED_TEXTS[tid];
  }

  function findNeighbourIds(textObj) {
    var out = [];
    if (textObj.prevId) out.push(textObj.prevId);
    if (textObj.nextId) out.push(textObj.nextId);
    if (out.length === 0 && textObj.workId) {
      var w = get(textObj.workId);
      if (w && Array.isArray(w.anchorTexts)) {
        var idx = w.anchorTexts.indexOf(textObj.id);
        if (idx > 0) out.push(w.anchorTexts[idx - 1]);
        if (idx !== -1 && idx + 1 < w.anchorTexts.length) out.push(w.anchorTexts[idx + 1]);
      }
    }
    return out;
  }

  function prefetchNeighbours(id) {
    var tid = textIdOf(id) || id;
    var t = get(tid);
    if (!t || typeOf(tid) !== 'text') return Promise.resolve([]);
    var neighbours = findNeighbourIds(t).filter(function (nid) {
      return nid && !isTextLoaded(nid) && !LOAD_INFLIGHT[nid] && !PREFETCH_INFLIGHT[nid];
    });
    if (!neighbours.length || typeof fetch !== 'function') return Promise.resolve([]);
    var url = '/api/texts?ids=' + neighbours.map(encodeURIComponent).join(',');
    neighbours.forEach(function (nid) { PREFETCH_INFLIGHT[nid] = true; });
    return fetch(url, { cache: 'no-store' })
      .then(function (res) { return res.ok ? res.json() : null; })
      .then(function (data) {
        neighbours.forEach(function (nid) { delete PREFETCH_INFLIGHT[nid]; });
        if (!data || !Array.isArray(data.texts)) return [];
        return data.texts.map(function (item) {
          var existing = get(item.id);
          return existing ? hydrateTextInPlace(existing, item) : item;
        });
      })
      .catch(function () {
        neighbours.forEach(function (nid) { delete PREFETCH_INFLIGHT[nid]; });
        return [];
      });
  }

  function loadText(id, opts) {
    opts = opts || {};
    var tid = textIdOf(id) || id;
    if (!tid || typeof tid !== 'string') {
      return Promise.reject(new Error('No chapter was specified.'));
    }
    var existing = get(tid);
    LAST_EXPLICIT_LOAD = tid;
    if (opts.keep) pinText(tid);
    if (existing && isTextLoaded(tid) && !opts.force) {
      touchLoadedOrder(tid);
      if (opts.prefetch !== false) prefetchNeighbours(tid);
      return Promise.resolve(existing);
    }
    if (LOAD_INFLIGHT[tid] && !opts.force) {
      return LOAD_INFLIGHT[tid];
    }
    if (typeof fetch !== 'function') {
      return Promise.reject(new Error('Chapter text cannot be fetched in this environment.'));
    }
    var req = fetch('/api/texts/' + encodeURIComponent(tid), { cache: 'no-store' })
      .then(function (res) {
        if (res.status === 404) throw new Error('Chapter not found.');
        if (res.status === 403) return refused(res, 'Could not load chapter.');
        if (!res.ok) throw new Error('Could not load chapter.');
        return res.json();
      }, function () {
        throw new Error('Could not reach the local server.');
      })
      .then(function (payload) {
        delete LOAD_INFLIGHT[tid];
        if (A.loadText !== loadText) return A.loadText(id, opts); // the archive was read again meanwhile
        if (!payload || typeof payload !== 'object') {
          throw new Error('Could not load chapter.');
        }
        var target = get(tid);
        var hydrated;
        if (target) {
          hydrated = hydrateTextInPlace(target, payload);
        } else {
          A.texts.push(payload);
          INDEX = null;
          BACK = null;
          hydrated = hydrateTextInPlace(payload, payload);
        }
        if (opts.prefetch !== false) prefetchNeighbours(tid);
        return hydrated;
      }, function (err) {
        delete LOAD_INFLIGHT[tid];
        throw err instanceof Error ? err : new Error('Could not load chapter.');
      });
    LOAD_INFLIGHT[tid] = req;
    return req;
  }

  var helpers = {
    entry: entry, get: get, typeOf: typeOf, textIdOf: textIdOf, reindex: reindex, label: label, textOf: textOf, provenanceOf: provenanceOf, dateOf: dateOf,
    refsFrom: refsFrom, backlinks: backlinks, annotationsOn: annotationsOn, byMotif: byMotif, timeline: timeline,
    locate: locate, agent: agent, formatDate: formatDate, wordCount: wordCount,
    isTextLoaded: isTextLoaded, loadText: loadText, prefetchNeighbours: prefetchNeighbours, pinText: pinText, unpinText: unpinText,
    isWorkTextsLoaded: isWorkTextsLoaded, loadWorkTexts: loadWorkTexts,
  };
  Object.keys(helpers).forEach(function (k) {
    Object.defineProperty(A, k, { value: helpers[k], enumerable: false, writable: true, configurable: true });
  });
