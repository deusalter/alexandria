/* Alexandria live Reader: real books & chapters, persistent marks and notes. */
(function () {
  'use strict';
  if (!window.AX || !window.AX.live || !window.AX.live.active) return;

  const AX = window.AX;
  const A = window.ALEXANDRIA;
  const live = AX.live;
  const { h, md, date, agentName } = AX;

  const SKIP_SEL = '.pn, .speaker, .fnref, .fnmark';
  const escSel = s => (typeof CSS !== 'undefined' && CSS.escape ? CSS.escape(String(s)) : String(s).replace(/["\\]/g, '\\$&'));
  let suppressAtJump = false;

  // ---------- safe scroll & title helpers ----------
  const keepPlace = (surface, id, sc) => {
    AX.store.set('last.' + surface, id);
    let t = null;
    sc.addEventListener('scroll', () => {
      clearTimeout(t);
      t = setTimeout(() => AX.store.set('scroll.' + id, Math.round(sc.scrollTop)), 250);
    }, { passive: true });
  };

  AX.textScroll = function (r) {
    if (!r || !['reader', 'studio'].includes(r.surface) || r.place === 'summon' || (r.query && r.query.get('at'))) return null;
    const id = r.arg || AX.lastText(r.surface);
    if (!id) return null;
    return AX.store.get('scroll.' + id, null);
  };

  AX.readerTitle = function (r) {
    const id = (r && r.arg) || AX.lastText('reader');
    if (!id) return '';
    const t = A.get(String(id).split('?')[0]);
    if (!t) return '';
    return (t.short || t.title || '').replace(/^.*?·\s*/, s => s);
  };

  // ---------- annotation & block text helpers ----------
  function annBlock(a) {
    return a && (a.target || a.block || null);
  }

  function blockText(b) {
    if (!b) return '';
    if (Array.isArray(b.lines)) {
      return b.lines.map(l => (typeof l === 'string' ? l : (l && l.text) || '')).join('\n');
    }
    return String(b.text || '');
  }

  function annsOnBlock(blockId) {
    const seen = new Set();
    const out = [];
    const add = a => {
      if (!a || !a.id || seen.has(a.id)) return;
      if (annBlock(a) !== blockId) return;
      seen.add(a.id);
      out.push(a);
    };
    if (A.annotationsOn) (A.annotationsOn(blockId) || []).forEach(add);
    (A.annotations || []).forEach(add);
    return out;
  }

  function annsForPage(text, work, kind, blockIdSet) {
    const seen = new Set();
    const out = [];
    const add = a => {
      if (!a || !a.id || seen.has(a.id)) return;
      seen.add(a.id);
      out.push(a);
    };
    if (A.annotationsOn) {
      (A.annotationsOn(text.id) || []).forEach(add);
      if (kind === 'work' && work && Array.isArray(work.passages)) {
        work.passages.forEach(p => (A.annotationsOn(p.id) || []).forEach(add));
      }
    }
    (A.annotations || []).forEach(a => {
      if (!a) return;
      if (a.textId === text.id || (annBlock(a) && blockIdSet.has(annBlock(a)))) add(a);
    });
    return out;
  }

  function findAnnotation(id) {
    if (!id) return null;
    const hit = A.get && A.get(id);
    if (hit && (hit.kind || hit.quote != null || hit.note != null)) return hit;
    return (A.annotations || []).find(a => a.id === id) || null;
  }

  function annsFor(blockId, fallbackText) {
    const full = (A.textOf && A.textOf(blockId)) || fallbackText || '';
    const out = [];
    for (const a of annsOnBlock(blockId)) {
      let s = typeof a.start === 'number' ? a.start : -1;
      let e = typeof a.end === 'number' ? a.end : -1;
      const q = a.quote || '';
      if (s < 0 || e <= s || e > full.length || (q && full.slice(s, e) !== q)) {
        const l = (q && A.locate) ? A.locate(blockId, q) : null;
        if (l && typeof l.start === 'number' && typeof l.end === 'number') {
          s = l.start;
          e = l.end;
        } else if (q) {
          const idx = full.indexOf(q);
          if (idx >= 0) { s = idx; e = idx + q.length; }
        }
      }
      if (s >= 0 && e > s && e <= full.length) {
        out.push({ id: a.id, s, e, kind: a.kind || (a.note ? 'note' : 'mark'), a });
      }
    }
    return out;
  }

  function markup(text, em, anns, extra) {
    const n = text.length;
    if (!n) return '';
    const strong = (extra && extra.strong) || [];
    const sc = (extra && extra.sc) || [];
    const refs = (extra && extra.refs) || [];
    const dropcap = (extra && extra.dropcap) || null;
    const cuts = new Set([0, n]);
    (em || []).forEach(([s, e]) => { cuts.add(s); cuts.add(e); });
    strong.forEach(([s, e]) => { cuts.add(s); cuts.add(e); });
    sc.forEach(([s, e]) => { cuts.add(s); cuts.add(e); });
    refs.forEach(r => { if (typeof r.at === 'number') cuts.add(r.at); });
    if (dropcap && dropcap.chars > 0 && dropcap.chars <= n) cuts.add(dropcap.chars);
    anns.forEach(a => { cuts.add(a.s); cuts.add(a.e); });
    const pts = [...cuts].filter(x => x >= 0 && x <= n).sort((a, b) => a - b);
    const refsAt = new Map();
    refs.forEach(r => {
      const pos = Math.max(0, Math.min(n, r.at));
      if (!refsAt.has(pos)) refsAt.set(pos, []);
      refsAt.get(pos).push(r);
    });
    const emitRefs = pos => {
      const list = refsAt.get(pos);
      if (!list || !list.length) return '';
      return list.map(r => `<sup class="fnref" data-fn="${AX.esc(r.id)}">${AX.esc(r.mark || '*')}</sup>`).join('');
    };
    let out = emitRefs(0);
    for (let i = 0; i < pts.length - 1; i++) {
      const s = pts[i], e = pts[i + 1];
      if (s === e) continue;
      let seg = AX.esc(text.slice(s, e)).replace(/\n/g, '<br>');
      if (dropcap && s === 0 && e <= dropcap.chars) seg = '<span class="dropcap">' + seg + '</span>';
      if (sc.some(([a, b]) => a <= s && e <= b)) seg = '<span class="smcap">' + seg + '</span>';
      if (strong.some(([a, b]) => a <= s && e <= b)) seg = '<strong>' + seg + '</strong>';
      if ((em || []).some(([a, b]) => a <= s && e <= b)) seg = '<em>' + seg + '</em>';
      const on = anns.filter(a => a.s <= s && e <= a.e);
      if (on.length) {
        const primary = on.find(a => a.kind === 'note' || (a.a && a.a.note)) || on[0];
        seg = `<mark class="hl k-${AX.esc(primary.kind)}" data-a="${on.map(a => AX.esc(a.id)).join(' ')}">${seg}</mark>`;
      }
      out += seg + emitRefs(e);
    }
    return out;
  }

  // Supports both CORPUS.md shapes (type: para|speech|stanza, lines, n, em, fn)
  // and rich imported shapes (image, table, letter, break, h with level, refs, sc, strong, dropcap, dir).
  function renderBlock(b, idx, workId) {
    const rawKind = b.kind || b.type || 'para';
    const plain = blockText(b);
    const anns = annsFor(b.id, plain);
    const num = b.n != null ? b.n : (idx + 1);
    const extra = { strong: b.strong, sc: b.sc, refs: b.refs, dropcap: b.dropcap };
    let el;
    let showPn = true;

    if (rawKind === 'break') {
      el = h('div', { class: 'blk blk-break', 'data-block': b.id, role: 'separator' }, b.text || '· · ·');
      showPn = false;
    } else if (rawKind === 'image') {
      const srcUrl = b.src && workId ? `/api/works/${encodeURIComponent(workId)}/${b.src}` : '';
      let imgEl = null;
      if (srcUrl) {
        const imgAttrs = {
          alt: b.alt || b.caption || '',
          loading: 'lazy',
          ...(b.width ? { width: b.width } : {}),
          ...(b.height ? { height: b.height } : {}),
        };
        if (typeof window.__alexandriaLoadImage === 'function') {
          imgEl = h('img', imgAttrs);
          window.__alexandriaLoadImage(imgEl, srcUrl);
        } else {
          imgEl = h('img', { ...imgAttrs, src: srcUrl });
        }
      }
      el = h('figure', { class: 'blk blk-image', 'data-block': b.id },
        imgEl,
        b.caption ? h('figcaption', { class: 'blk-caption label' }, b.caption) : null
      );
      showPn = false;
    } else if (rawKind === 'table') {
      const thead = (b.headers && b.headers.length)
        ? h('thead', null, ...b.headers.map(row => h('tr', null, ...row.map(c => h('th', null, c)))))
        : null;
      const tbody = (b.rows && b.rows.length)
        ? h('tbody', null, ...b.rows.map(row => h('tr', null, ...row.map(c => h('td', null, c)))))
        : null;
      el = h('figure', { class: 'blk blk-table', 'data-block': b.id },
        b.caption ? h('figcaption', { class: 'blk-caption label' }, b.caption) : null,
        h('div', { class: 'blk-table-wrap' }, h('table', null, thead, tbody))
      );
      showPn = false;
    } else if (rawKind === 'h' || rawKind === 'heading') {
      const lvl = Math.max(2, Math.min(6, Number(b.level) || 2));
      el = h('h' + lvl, { class: 'blk blk-h blk-h' + lvl, 'data-block': b.id, html: markup(plain, b.em, anns, extra) });
      showPn = false;
    } else if (rawKind === 'letter') {
      el = h('div', { class: 'blk blk-letter', 'data-block': b.id, html: markup(plain, b.em, anns, extra) });
    } else if (rawKind === 'quote' || rawKind === 'blockquote') {
      el = h('blockquote', { class: 'blk blk-quote', 'data-block': b.id, html: markup(plain, b.em, anns, extra) });
      if (b.attribution) el.append(h('footer', { class: 'blk-attrib label' }, '— ' + b.attribution));
    } else if (rawKind === 'stanza' || rawKind === 'verse') {
      if (Array.isArray(b.lines) && b.lines.some(l => l && l.indent)) {
        el = h('div', { class: 'blk stanza', 'data-block': b.id });
        let off = 0;
        b.lines.forEach((ln, li) => {
          const lt = String((ln && ln.text) || '');
          const end = off + lt.length;
          const sliceR = arr => (arr || []).filter(([s, e]) => e > off && s < end).map(([s, e]) => [Math.max(0, s - off), Math.min(lt.length, e - off)]);
          const lineAnns = anns.filter(a => a.e > off && a.s < end).map(a => ({ ...a, s: Math.max(0, a.s - off), e: Math.min(lt.length, a.e - off) }));
          const lineRefs = (b.refs || []).filter(r => r.at >= off && r.at <= end).map(r => ({ ...r, at: r.at - off }));
          const lineEl = h('div', {
            class: 'verse-line',
            style: ln && ln.indent ? { paddingLeft: (ln.indent * 1.5) + 'em' } : null,
            html: markup(lt, sliceR(b.em), lineAnns, { strong: sliceR(b.strong), sc: sliceR(b.sc), refs: lineRefs }),
          });
          el.append(lineEl);
          off = end + 1;
        });
      } else {
        el = h('div', { class: 'blk stanza', 'data-block': b.id, html: markup(plain, b.em, anns, extra) });
      }
    } else if (rawKind === 'speech') {
      const spk = b.speaker ? `<span class="speaker">${AX.esc(b.speaker)} </span>` : '';
      el = h('p', { class: 'blk speech', 'data-block': b.id, html: spk + markup(plain, b.em, anns, extra) });
    } else {
      const hasInlineRefs = b.refs && b.refs.length > 0;
      const fnSup = (!hasInlineRefs && b.fn && b.fn.length) ? '<sup class="fnref">*</sup>' : '';
      el = h('p', { class: 'blk', 'data-block': b.id, html: markup(plain, b.em, anns, extra) + fnSup });
    }

    if (b.dir === 'rtl' || b.dir === 'ltr') el.setAttribute('dir', b.dir);
    if (b.lang) el.setAttribute('lang', b.lang);

    if (showPn) {
      el.prepend(h('span', { class: 'pn', 'aria-hidden': 'true' }, num));
    }
    return el;
  }

  // ---------- accurate character offsets inside [data-block] ----------
  function isSkippedNode(node) {
    return node && node.nodeType === 1 && typeof node.matches === 'function' && node.matches(SKIP_SEL);
  }

  function extractBlockPlain(blk) {
    let out = '';
    function walk(node) {
      if (isSkippedNode(node)) return;
      if (node.nodeType === 3) { out += node.data; return; }
      if (node.nodeType === 1) {
        if (node.tagName === 'BR') { out += '\n'; return; }
        for (let c = node.firstChild; c; c = c.nextSibling) walk(c);
      }
    }
    walk(blk);
    return out;
  }

  function offsetInBlock(blk, container, offset) {
    let pos = 0;
    let found = false;
    function walk(node) {
      if (found) return;
      if (isSkippedNode(node)) {
        if (node === container || (node.contains && node.contains(container))) { found = true; }
        return;
      }
      if (node === container) {
        if (node.nodeType === 3) {
          pos += Math.min(offset, node.data.length);
          found = true;
          return;
        }
        if (node.nodeType === 1) {
          const kids = node.childNodes;
          const limit = Math.min(offset, kids.length);
          for (let i = 0; i < limit; i++) walk(kids[i]);
          found = true;
          return;
        }
      }
      if (node.nodeType === 3) {
        pos += node.data.length;
        return;
      }
      if (node.nodeType === 1) {
        if (node.tagName === 'BR') { pos += 1; return; }
        for (let c = node.firstChild; c; c = c.nextSibling) {
          walk(c);
          if (found) return;
        }
      }
    }
    walk(blk);
    return pos;
  }

  function readSelection(P) {
    const s = getSelection();
    if (!s || !s.rangeCount || s.isCollapsed || !P || !P.col || !P.col.contains(s.anchorNode)) return null;
    const range = s.getRangeAt(0);
    const elOf = n => (n && n.nodeType === 1 ? n : n && n.parentElement);
    const startEl = elOf(range.startContainer);
    const endEl = elOf(range.endContainer);
    let blk = startEl && startEl.closest('[data-block]');
    if (!blk && endEl) blk = endEl.closest('[data-block]');
    if (!blk || !P.col.contains(blk)) return null;

    const blockId = blk.dataset.block;
    const plain = extractBlockPlain(blk);
    let start = blk.contains(range.startContainer) ? offsetInBlock(blk, range.startContainer, range.startOffset) : 0;
    let end = blk.contains(range.endContainer) ? offsetInBlock(blk, range.endContainer, range.endOffset) : plain.length;
    if (end < start) { const tmp = start; start = end; end = tmp; }

    while (start < end && /\s/.test(plain[start])) start++;
    while (end > start && /\s/.test(plain[end - 1])) end--;

    let quote = plain.slice(start, end);
    if (!quote) {
      quote = s.toString().trim();
      if (!quote) return null;
    }

    const corpusText = (A.textOf && A.textOf(blockId)) || '';
    if (corpusText && corpusText.slice(start, end) !== quote) {
      const loc = A.locate ? A.locate(blockId, quote) : null;
      if (loc && typeof loc.start === 'number' && typeof loc.end === 'number') {
        start = loc.start;
        end = loc.end;
        quote = corpusText.slice(start, end);
      } else {
        const idx = corpusText.indexOf(quote);
        if (idx >= 0) {
          start = idx;
          end = idx + quote.length;
          quote = corpusText.slice(start, end);
        }
      }
    }

    return { blk, block: blockId, start, end, quote };
  }

  function rerenderKeepScroll() {
    suppressAtJump = true;
    try {
      AX.render({ keepScroll: true });
    } finally {
      suppressAtJump = false;
    }
  }

  function shortQuote(q) {
    const words = String(q || '').trim().split(/\s+/);
    if (words.length > 16 && AX.lead) return AX.lead(q, 12).lead;
    return q;
  }

  // ---------- reading page shell & settle ----------
  function readingPage(kind) {
    const page = h('div', { class: 'page reading ' + kind });
    const furniture = h('div', { class: 'furniture', 'aria-hidden': 'true' });
    const left = h('div', { class: 'margin left', 'aria-label': 'The agents' });
    const col = h('div', { class: 'column' });
    const right = h('div', { class: 'margin right', 'aria-label': 'Your notes' });
    const tethers = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    tethers.setAttribute('class', 'tethers');
    const body = h('div', { class: 'reading-body' }, tethers, left, col, right);
    page.append(furniture, body);
    return { page, furniture, left, col, right, body, tethers, _cleanups: [] };
  }

  function addCleanup(P, fn) {
    P._cleanups = P._cleanups || [];
    P._cleanups.push(fn);
    P.cleanup = () => {
      for (const f of P._cleanups) {
        try { f(); } catch (e) {}
      }
      P._cleanups.length = 0;
    };
  }

  function settle(P) {
    const go = () => {
      if (!P.body || !P.body.isConnected) return;
      AX.layoutMargins(P);
    };
    requestAnimationFrame(go);
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => requestAnimationFrame(go));
    const timer = setTimeout(go, 350);
    const ro = new ResizeObserver(() => requestAnimationFrame(go));
    ro.observe(P.col);
    const onResize = () => {
      if (!P.body.isConnected) { removeEventListener('resize', onResize); ro.disconnect(); return; }
      requestAnimationFrame(go);
    };
    addEventListener('resize', onResize);
    addCleanup(P, () => {
      clearTimeout(timer);
      ro.disconnect();
      removeEventListener('resize', onResize);
    });
    AX._activePage = P;
  }

  // ---------- mark immediately (M) ----------
  async function markSelection(P) {
    const sel = readSelection(P) || P._lastSel;
    if (!sel) {
      AX.toast('Select some words first, then M.');
      return;
    }
    P._lastSel = null;
    try { getSelection().removeAllRanges(); } catch (e) {}
    if (P._selbar) P._selbar.hidden = true;

    try {
      await live.api('POST', '/api/annotations', {
        textId: P.kind === 'text' ? P.textId : null,
        block: sel.block,
        start: sel.start,
        end: sel.end,
        quote: sel.quote,
        kind: 'mark',
        note: '',
      });
      await live.refreshCorpus();
      rerenderKeepScroll();
      AX.toast('Marked.');
    } catch (err) {
      AX.toast((err && err.message) || 'Could not save mark.');
    }
  }

  // ---------- right-margin saved notes (with Edit / Delete) ----------
  function herNote(a, anchor, P) {
    const links = (a.links || []).map(l => AX.linkTo(l));
    const kindLabel = a.kind === 'highlight' || a.kind === 'mark' ? 'marked' : (a.kind || 'note');
    const headLabel = [date(a.date), kindLabel].filter(Boolean).join(' · ');
    const el = h('div', { class: 'note mk-you k-' + (a.kind || 'note'), 'data-a': a.id });

    const renderView = () => {
      el.classList.remove('editing');
      el.innerHTML = '';
      const errEl = h('div', { class: 'live-note-err label', hidden: true });
      const editBtn = h('button', {
        type: 'button',
        class: 'live-note-act',
        onclick: () => openEdit(),
      }, 'Edit');
      const delBtn = h('button', {
        type: 'button',
        class: 'live-note-act live-note-del',
        onclick: async () => {
          delBtn.disabled = true;
          editBtn.disabled = true;
          delBtn.textContent = 'Removing…';
          errEl.hidden = true;
          try {
            await live.api('DELETE', '/api/annotations/' + encodeURIComponent(a.id));
            await live.refreshCorpus();
            rerenderKeepScroll();
            AX.toast('Note removed.');
          } catch (err) {
            delBtn.disabled = false;
            editBtn.disabled = false;
            delBtn.textContent = 'Delete';
            errEl.textContent = (err && err.message) || 'Could not delete note.';
            errEl.hidden = false;
            if (P && P.body && P.body.isConnected) AX.layoutMargins(P);
          }
        },
      }, 'Delete');

      el.append(
        h('div', { class: 'nd label' }, headLabel),
        h('div', { class: 'nt', html: md(a.note || '') }),
        ...(links.length ? [h('div', { class: 'nl' }, links)] : []),
        h('div', { class: 'live-note-acts' }, editBtn, delBtn),
        errEl
      );
      if (P && P.body && P.body.isConnected) AX.layoutMargins(P);
    };

    const openEdit = () => {
      el.classList.add('editing');
      el.innerHTML = '';
      const ta = h('textarea', { class: 'note-input', rows: 3, 'aria-label': 'Edit note' });
      ta.value = a.note || '';
      const errEl = h('div', { class: 'live-note-err label', hidden: true });
      let saving = false;

      const saveBtn = h('button', { type: 'button', class: 'live-note-save', onclick: () => doSave() }, 'Save');
      const cancelBtn = h('button', { type: 'button', class: 'live-note-cancel', onclick: () => renderView() }, 'Cancel');

      const doSave = async () => {
        if (saving) return;
        const val = ta.value.trim();
        if (!val) {
          errEl.textContent = 'Write something, or use Delete to remove.';
          errEl.hidden = false;
          if (P && P.body && P.body.isConnected) AX.layoutMargins(P);
          ta.focus();
          return;
        }
        saving = true;
        ta.disabled = true;
        saveBtn.disabled = true;
        cancelBtn.disabled = true;
        saveBtn.textContent = 'Saving…';
        errEl.hidden = true;
        try {
          await live.api('PATCH', '/api/annotations/' + encodeURIComponent(a.id), { note: val });
          await live.refreshCorpus();
          rerenderKeepScroll();
          AX.toast('Note updated.');
        } catch (err) {
          saving = false;
          ta.disabled = false;
          saveBtn.disabled = false;
          cancelBtn.disabled = false;
          saveBtn.textContent = 'Save';
          errEl.textContent = (err && err.message) || 'Could not update note.';
          errEl.hidden = false;
          if (P && P.body && P.body.isConnected) AX.layoutMargins(P);
          ta.focus();
        }
      };

      ta.addEventListener('keydown', e => {
        if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); e.stopPropagation(); doSave(); }
        else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); renderView(); }
      });

      el.append(
        h('div', { class: 'nd label' }, headLabel),
        ta,
        errEl,
        h('div', { class: 'live-note-bar' }, saveBtn, cancelBtn)
      );
      if (P && P.body && P.body.isConnected) AX.layoutMargins(P);
      ta.focus();
      ta.setSelectionRange(ta.value.length, ta.value.length);
    };

    renderView();
    el.addEventListener('mouseenter', () => {
      document.querySelectorAll(`mark[data-a~="${escSel(a.id)}"]`).forEach(m => m.classList.add('lit'));
    });
    el.addEventListener('mouseleave', () => {
      document.querySelectorAll('mark.lit').forEach(m => m.classList.remove('lit'));
    });

    return { el, anchor, kind: 'you', id: a.id };
  }

  // ---------- clicking a bare mark opens add-note / remove-mark card ----------
  function closeMarkCard(P) {
    if (!P || !P._markCard) return;
    const mc = P._markCard;
    P._markCard = null;
    if (mc.id) {
      document.querySelectorAll(`mark[data-a~="${escSel(mc.id)}"]`).forEach(m => m.classList.remove('lit'));
    }
    mc.el.remove();
    if (P.items && P.items.right) {
      const idx = P.items.right.indexOf(mc.item);
      if (idx >= 0) P.items.right.splice(idx, 1);
    }
    if (P.body && P.body.isConnected) AX.layoutMargins(P);
  }

  function openMarkCard(P, a, markEl) {
    if (P._markCard && P._markCard.id === a.id) {
      const existingTa = P._markCard.el.querySelector('textarea');
      if (existingTa) existingTa.focus();
      return;
    }
    closeMarkCard(P);

    const ta = h('textarea', {
      class: 'note-input',
      rows: 2,
      placeholder: 'Add a note to this mark…',
      'aria-label': 'Add a note to this mark',
    });
    const errEl = h('div', { class: 'live-note-err label', hidden: true });
    let busy = false;

    const saveBtn = h('button', { type: 'button', class: 'live-note-save', onclick: () => doSaveNote() }, 'Save note');
    const delBtn = h('button', { type: 'button', class: 'live-note-act live-note-del', onclick: () => doRemoveMark() }, 'Remove mark');
    const closeBtn = h('button', { type: 'button', class: 'live-note-cancel', onclick: () => closeMarkCard(P) }, 'Close');

    const headText = [date(a.date), 'marked'].filter(Boolean).join(' · ');
    const el = h('div', { class: 'note mk-you writing live-mark-card', 'data-a': a.id },
      h('div', { class: 'nd label' }, headText),
      ta,
      errEl,
      h('div', { class: 'live-note-bar' }, saveBtn, delBtn, closeBtn)
    );

    const doSaveNote = async () => {
      if (busy) return;
      const val = ta.value.trim();
      if (!val) {
        errEl.textContent = 'Write a note first, or click Remove mark.';
        errEl.hidden = false;
        if (P.body && P.body.isConnected) AX.layoutMargins(P);
        ta.focus();
        return;
      }
      busy = true;
      ta.disabled = true;
      saveBtn.disabled = true;
      delBtn.disabled = true;
      closeBtn.disabled = true;
      saveBtn.textContent = 'Saving…';
      errEl.hidden = true;
      try {
        await live.api('PATCH', '/api/annotations/' + encodeURIComponent(a.id), { kind: 'note', note: val });
        await live.refreshCorpus();
        rerenderKeepScroll();
        AX.toast('Note saved.');
      } catch (err) {
        busy = false;
        ta.disabled = false;
        saveBtn.disabled = false;
        delBtn.disabled = false;
        closeBtn.disabled = false;
        saveBtn.textContent = 'Save note';
        errEl.textContent = (err && err.message) || 'Could not save note.';
        errEl.hidden = false;
        if (P.body && P.body.isConnected) AX.layoutMargins(P);
        ta.focus();
      }
    };

    const doRemoveMark = async () => {
      if (busy) return;
      busy = true;
      ta.disabled = true;
      saveBtn.disabled = true;
      delBtn.disabled = true;
      closeBtn.disabled = true;
      delBtn.textContent = 'Removing…';
      errEl.hidden = true;
      try {
        await live.api('DELETE', '/api/annotations/' + encodeURIComponent(a.id));
        await live.refreshCorpus();
        rerenderKeepScroll();
        AX.toast('Mark removed.');
      } catch (err) {
        busy = false;
        ta.disabled = false;
        saveBtn.disabled = false;
        delBtn.disabled = false;
        closeBtn.disabled = false;
        delBtn.textContent = 'Remove mark';
        errEl.textContent = (err && err.message) || 'Could not remove mark.';
        errEl.hidden = false;
        if (P.body && P.body.isConnected) AX.layoutMargins(P);
      }
    };

    ta.addEventListener('keydown', e => {
      if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); e.stopPropagation(); doSaveNote(); }
      else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeMarkCard(P); }
    });

    const item = { el, anchor: markEl, kind: 'you', id: a.id };
    if (P._notesMode === 'inline') {
      el.classList.add('inline');
      const blk = markEl.closest('[data-block]');
      if (blk) blk.after(el); else P.right.append(el);
    } else {
      P.right.append(el);
      P.items.right.push(item);
    }
    P._markCard = { id: a.id, el, item };
    document.querySelectorAll(`mark[data-a~="${escSel(a.id)}"]`).forEach(m => m.classList.add('lit'));
    AX.layoutMargins(P);
    ta.focus();
  }

  // ---------- agents' left-margin glosses (interpretations + saved summons + kept) ----------
  function agentGlossesFor(blockIds, textId, firstBlockId) {
    const out = [];
    for (const aid of AX.AGENTS) {
      const ag = A.agent && A.agent(aid);
      const interps = (ag && ag.memory && ag.memory.interpretations) || [];
      for (const x of interps) {
        if (blockIds.has(x.target)) {
          const sp = AX.lead(x.text, 34);
          out.push({
            agent: aid,
            target: x.target,
            el: AX.agentGloss(aid, {
              kind: 'reading',
              conf: x.confidence,
              title: x.title,
              text: sp.lead,
              fullText: sp.rest ? x.text : null,
              foot: h('a', { href: '#agent-memory/' + aid + '/' + x.id }, 'in ' + agentName(aid) + '’s memory →'),
            }),
          });
        }
      }
    }

    const seenSummons = new Set();
    for (const s of (A.summons || [])) {
      if (!s || !s.anchor) continue;
      const anc = s.anchor;
      let target = null;
      if (anc.ref && blockIds.has(anc.ref)) target = anc.ref;
      else if (anc.block && blockIds.has(anc.block)) target = anc.block;
      else if (anc.textId && textId && anc.textId === textId) {
        target = (anc.block && blockIds.has(anc.block)) ? anc.block
          : (anc.ref && blockIds.has(anc.ref)) ? anc.ref
            : firstBlockId;
      }
      if (!target) continue;
      seenSummons.add(s.id);

      const fullReply = Array.isArray(s.response)
        ? s.response.join('\n\n')
        : (typeof s.response === 'string' ? s.response : (typeof s.reply === 'string' ? s.reply : ''));
      const rawGloss = (s.residue && s.residue.gloss) || '';
      let leadText = rawGloss;
      let fullText = null;
      if (rawGloss) {
        if (fullReply && fullReply.trim() && fullReply.trim() !== rawGloss.trim()) {
          fullText = fullReply;
        }
      } else if (fullReply) {
        const sp = AX.lead(fullReply, 36);
        leadText = sp.lead;
        fullText = sp.rest ? fullReply : null;
      }
      const asked = String(s.prompt || '').replace(/^@\w+\s*/, '').trim();
      out.push({
        agent: s.agent,
        target,
        quote: anc.quote,
        summons: s.id,
        el: AX.agentGloss(s.agent, {
          kind: s.date ? ('kept gloss, ' + date(s.date)) : 'kept gloss',
          conf: null,
          text: leadText,
          fullText,
          inferred: true,
          foot: asked ? h('span', null, 'asked: ', h('i', null, asked)) : null,
        }),
      });
    }

    for (const k of AX.store.get('kept', [])) {
      if (!k || !blockIds.has(k.target)) continue;
      if (k.summonId && seenSummons.has(k.summonId)) continue;
      out.push({
        agent: k.agent,
        target: k.target,
        el: AX.agentGloss(k.agent, {
          kind: 'kept today',
          text: k.gloss || '',
          foot: k.prompt ? ('your question: ' + String(k.prompt).replace(/^@\w+\s*/, '')) : null,
        }),
      });
    }
    return out;
  }

  // ---------- chapter navigation & other books ----------
  function buildHeaderNav(work, text, kind, bookTexts) {
    if (kind === 'text' && bookTexts.length > 1) {
      const idx = bookTexts.findIndex(t => t.id === text.id);
      const prevBtn = h('button', {
        type: 'button',
        class: 'live-chap-btn',
        disabled: idx <= 0,
        onclick: () => { if (idx > 0) AX.go('#reader/' + bookTexts[idx - 1].id); },
      }, '← Prev');

      const sel = h('select', {
        class: 'live-chap-select',
        'aria-label': 'Chapter',
        onchange: () => { if (sel.value && sel.value !== text.id) AX.go('#reader/' + sel.value); },
      }, ...bookTexts.map((t, i) => {
        const title = t.title || t.label || t.short || ('Section ' + (i + 1));
        const opt = h('option', { value: t.id }, title);
        if (t.id === text.id) opt.selected = true;
        return opt;
      }));
      const selWrap = h('span', { class: 'live-chap-select-wrap' }, sel);

      const nextBtn = h('button', {
        type: 'button',
        class: 'live-chap-btn',
        disabled: idx < 0 || idx >= bookTexts.length - 1,
        onclick: () => { if (idx >= 0 && idx < bookTexts.length - 1) AX.go('#reader/' + bookTexts[idx + 1].id); },
      }, 'Next →');

      const libLink = h('a', { class: 'live-chap-lib', href: '#library/' + work.id }, 'Library');
      return h('nav', { class: 'live-chap-nav', 'aria-label': 'Chapters' }, prevBtn, selWrap, nextBtn, libLink);
    }

    // Single-chapter book or work view: concise links to other books' first text (max 6).
    const others = [];
    const seenWork = new Set([work.id]);
    for (const t of (A.texts || [])) {
      if (t.id === text.id) continue;
      const wid = t.workId || t.id;
      if (seenWork.has(wid)) continue;
      seenWork.add(wid);
      const w = t.workId && A.get(t.workId);
      others.push({
        id: t.id,
        label: (w && (w.short || w.title)) || t.short || t.title || t.id,
      });
      if (others.length >= 6) break;
    }
    if (!others.length) return null;
    return h('div', { class: 'desk label' }, ...others.map(o => h('a', { href: '#reader/' + o.id }, o.label)));
  }

  // ================= READER =================
  AX.surfaces.reader = function (main, r) {
    const want = r.arg || AX.lastText('reader') || live.defaultText() || live.defaultWork();
    let text = want ? A.get(want) : null;
    if (!text) {
      const fb = live.defaultText() || live.defaultWork();
      if (fb) text = A.get(fb);
    }

    // Empty archive (0 books)
    if (!text) {
      const action = typeof live.triggerImport === 'function'
        ? { label: 'Import EPUB', onclick: () => live.triggerImport() }
        : { label: 'Import EPUB', href: '#library' };
      const empty = live.emptyState('No book open.', action);
      const page = h('div', { class: 'page reading reader live-reader-empty' }, empty);
      main.append(h('div', { class: 'scroller' }, page));
      AX.focusTarget = () => {
        const target = empty.querySelector('.live-action') || empty;
        if (target.tabIndex < 0) target.tabIndex = -1;
        return target;
      };
      return;
    }

    const at = r.query.get('at');
    const isSummon = r.place === 'summon';
    let objType = (A.typeOf && A.typeOf(text.id)) || (text.workId ? 'text' : 'work');
    // If opened by work id for a book with chapter texts and no passages, open its first chapter text.
    if (objType === 'work' && (!text.passages || !text.passages.length) && text.anchorTexts && text.anchorTexts.length) {
      const firstChapter = A.get(text.anchorTexts[0]);
      if (firstChapter) {
        text = firstChapter;
        objType = 'text';
      }
    }

    let work, blocks, footnotes = [], kind = 'text';
    if (objType === 'work') {
      work = text;
      kind = 'work';
      blocks = (work.passages || []).map((p, idx) => ({
        id: p.id,
        n: p.n != null ? p.n : (idx + 1),
        type: p.form === 'verse' ? 'stanza' : 'para',
        text: p.text,
        lines: p.form === 'verse' ? String(p.text || '').split('\n').map((t, i) => ({ n: i + 1, text: t })) : null,
        loc: p.loc,
      }));
    } else {
      work = (text.workId && A.get(text.workId)) || {
        id: text.workId || text.id,
        title: text.title || '',
        author: text.author || '',
        anchorTexts: [text.id],
      };
      blocks = text.blocks || [];
      footnotes = text.footnotes || [];
    }

    const bookTexts = (work.anchorTexts || []).map(id => A.get(id)).filter(Boolean);
    const chapIdx = kind === 'text' ? bookTexts.findIndex(t => t.id === text.id) : -1;

    const P = readingPage('reader');
    P.title = kind === 'text' ? (text.title || work.title || '') : (work.title || '');
    P.textId = text.id;
    P.workId = work.id;
    P.kind = kind;

    const yrStr = String((work.yearLabel != null ? work.yearLabel : (work.year != null && work.year !== 0 ? work.year : '')) || '').trim();
    const runningLine = [work.author, work.title, yrStr]
      .map(v => (v == null ? '' : String(v).trim()))
      .filter(Boolean)
      .join(' · ');
    const displayTitle = kind === 'text' ? (text.title || work.title || '') : (work.title || '');
    const rawChapLine = kind === 'text'
      ? (text.label || '')
      : ((work.passages && work.passages.length) ? 'Your passages from this book' : '');
    const chapLine = rawChapLine && rawChapLine.trim().toLowerCase() !== displayTitle.trim().toLowerCase() ? rawChapLine : '';

    const navEl = buildHeaderNav(work, text, kind, bookTexts);
    const head = h('header', { class: 'text-head' },
      runningLine ? h('div', { class: 'running label' }, runningLine) : null,
      chapLine ? h('div', { class: 'chap label' }, chapLine) : null,
      h('h1', { class: 'text-title' }, displayTitle),
      navEl
    );
    P.col.append(head);

    let bookNote = null;
    if (kind === 'work' && !blocks.length) {
      P.col.append(h('p', { class: 'no-text label' }, 'No text on file.'));
      if (work.note) {
        bookNote = h('div', { class: 'note mk-you k-note book-note' },
          h('div', { class: 'nd label' }, 'Your note on the book'),
          h('div', { class: 'nt', html: md(work.note) }));
      }
      const has = x => (x.motifs || []).some(m => (work.motifs || []).includes(m));
      const near = h('div', { class: 'near' });
      const used = new Set();
      const fresh = x => !used.has(x.id) && used.add(x.id);
      (work.motifs || []).forEach(mid => {
        const mo = (A.motifs || []).find(m => m.id === mid);
        if (!mo) return;
        const on = x => (x.motifs || []).includes(mid);
        const books = (A.works || []).filter(w => w.id !== work.id && on(w) && ((w.passages && w.passages.length) || (w.anchorTexts && w.anchorTexts.length)) && !used.has(w.id)).slice(0, 3).filter(fresh);
        const mems = (A.memories || []).filter(x => on(x) && !used.has(x.id)).slice(0, 2).filter(fresh);
        const discs = (A.discoveries || []).filter(x => on(x) && !used.has(x.id)).slice(0, 1).filter(fresh);
        if (!books.length && !mems.length && !discs.length) return;
        near.append(h('section', { class: 'near-m' },
          h('h3', { class: 'near-h label' }, mo.name),
          h('ul', null,
            ...books.map(w => h('li', null, h('a', { href: AX.openTarget(w.id) }, w.title), w.author ? h('span', { class: 'label' }, ' · ' + w.author) : null)),
            ...mems.map(m => h('li', { class: 'mk-you' }, h('a', { href: '#human-memory/' + m.id }, m.title || AX.lead((m.text || [])[0], 24).lead), m.date ? h('span', { class: 'label' }, ' · ' + AX.date(m.date)) : null)),
            ...discs.map(d => h('li', null, h('a', { href: '#discovery/' + d.id }, d.title), h('span', { class: 'label' }, ' · ' + AX.agentName(d.agent)))))));
      });
      if (has(work) && near.children.length) P.col.append(near);
    }

    blocks.forEach((b, idx) => {
      if (b.loc) P.col.append(h('div', { class: 'loc label' }, b.loc));
      P.col.append(renderBlock(b, idx, work && work.id));
    });

    if (footnotes.length) {
      P.col.append(h('div', { class: 'fn-head label' }, 'Notes'));
      footnotes.forEach(f => {
        const fnParas = Array.isArray(f.paragraphs) ? f.paragraphs : (f.text ? [f.text] : []);
        const anns = annsFor(f.id, fnParas.join('\n\n'));
        const fnMark = f.mark != null ? `<span class="fnmark">${AX.esc(f.mark)} </span>` : '';
        const bodyHtml = fnParas.map((p, i) => markup(p, f.em && f.em[i], i === 0 ? anns : [])).join('<br><br>');
        const el = h('div', { class: 'blk footnote', 'data-block': f.id, html: fnMark + bodyHtml });
        P.col.append(el);
      });
    }

    const endParts = [];
    if (kind === 'text') {
      endParts.push(`End of ${text.label || text.title || 'chapter'}. `);
      if (bookTexts.length > 1 && chapIdx >= 0 && chapIdx < bookTexts.length - 1) {
        const nxt = bookTexts[chapIdx + 1];
        endParts.push(h('a', { href: '#reader/' + nxt.id }, 'Next chapter →'), ' · ');
      }
    }
    endParts.push(h('a', { href: '#library/' + work.id }, 'Back to the shelf'));
    P.col.append(h('div', { class: 'end label' }, ...endParts));

    P.progress = 0;

    // your notes, right
    const hl = (AX.hand && !AX.hand.holding && AX.hand.layout) || {};
    const notesMode = hl.notes || 'margin';
    P._notesMode = notesMode;
    const items = { left: [], right: [] };

    const blockIdSet = new Set(blocks.map(b => b.id).concat(footnotes.map(f => f.id)));
    const allAnn = annsForPage(text, work, kind, blockIdSet);
    allAnn.forEach(a => {
      if (!a.note) return;
      const bId = annBlock(a);
      const anchor = P.col.querySelector(`mark[data-a~="${escSel(a.id)}"]`)
        || (bId ? P.col.querySelector(`[data-block="${escSel(bId)}"]`) : null);
      if (!anchor) return;
      const it = herNote(a, anchor, P);
      if (notesMode === 'inline') {
        it.el.classList.add('inline');
        const blk = anchor.closest('[data-block]');
        if (blk) (blk._notes = blk._notes || []).push(it.el);
      } else {
        P.right.append(it.el);
        items.right.push(it);
      }
    });
    if (notesMode === 'inline') {
      P.col.querySelectorAll('[data-block]').forEach(b => {
        if (b._notes) b.after(h('div', { class: 'inline-notes' }, b._notes));
      });
    }
    if (bookNote) {
      const noTextEl = P.col.querySelector('.no-text');
      if (notesMode === 'inline' && noTextEl) {
        noTextEl.after(bookNote);
      } else {
        P.right.append(bookNote);
        items.right.push({ el: bookNote, anchor: noTextEl || head, kind: 'you', id: work.id });
      }
    }

    // agents, left
    const firstBlockId = blocks.length ? blocks[0].id : null;
    agentGlossesFor(blockIdSet, kind === 'text' ? text.id : null, firstBlockId).forEach(g => {
      const blk = g.target ? P.col.querySelector(`[data-block="${escSel(g.target)}"]`) : null;
      if (!blk) return;
      P.left.append(g.el);
      items.left.push({ el: g.el, anchor: blk, agent: g.agent, summons: g.summons });
    });

    P.items = items;
    if (hl.glosses === 'folded') P.page.classList.add('glosses-folded');

    // Click handler for bare marks (add note or remove mark) and noted marks (flash margin note)
    P.col.addEventListener('click', e => {
      const s = getSelection();
      if (s && !s.isCollapsed) return;
      const markEl = e.target && e.target.closest && e.target.closest('mark.hl[data-a]');
      if (!markEl || !P.col.contains(markEl)) return;
      const ids = (markEl.dataset.a || '').split(/\s+/).filter(Boolean);
      const anns = ids.map(findAnnotation).filter(Boolean);
      const bare = anns.find(a => !a.note);
      if (bare) {
        e.preventDefault();
        openMarkCard(P, bare, markEl);
        return;
      }
      const noted = anns.find(a => a.note);
      if (noted) {
        const noteEl = P.right.querySelector(`.note[data-a="${escSel(noted.id)}"]`)
          || P.col.querySelector(`.note[data-a="${escSel(noted.id)}"]`);
        if (noteEl) {
          noteEl.classList.remove('flash');
          void noteEl.offsetWidth;
          noteEl.classList.add('flash');
          setTimeout(() => noteEl.classList.remove('flash'), 1200);
        }
      }
    });

    main.append(h('div', { class: 'scroller' }, P.page));
    settle(P);

    const sc = main.querySelector('.scroller');
    sc.addEventListener('scroll', () => {
      const p = sc.scrollTop / Math.max(1, sc.scrollHeight - sc.clientHeight);
      P.progress = p;
      if (P.onProgress) P.onProgress(p);
    }, { passive: true });

    if (!isSummon) keepPlace('reader', text.id, sc);
    AX.focusTarget = () => { P.col.tabIndex = -1; return P.col; };

    if (at && !suppressAtJump) {
      const atTimer = setTimeout(() => {
        if (!P.col.isConnected) return;
        const el = P.col.querySelector(`mark[data-a~="${escSel(at)}"]`)
          || P.col.querySelector(`[data-block="${escSel(at)}"]`);
        if (el) {
          sc.scrollTop = el.getBoundingClientRect().top - sc.getBoundingClientRect().top + sc.scrollTop - 220;
          el.classList.add('flash');
          const n = P.right.querySelector(`[data-a="${escSel(at)}"]`)
            || P.col.querySelector(`.note[data-a="${escSel(at)}"]`);
          if (n) n.classList.add('flash');
        }
      }, 420);
      addCleanup(P, () => clearTimeout(atTimer));
    }

    // Dynamic [ and ] chapter/text stepping (never stale load-time array)
    const stepChapter = dir => {
      const liveWork = A.get(work.id) || work;
      const liveBookTexts = (liveWork.anchorTexts || []).map(id => A.get(id)).filter(Boolean);
      if (kind === 'text' && liveBookTexts.length > 1) {
        const curIdx = liveBookTexts.findIndex(t => t.id === text.id);
        const nextIdx = curIdx + dir;
        if (nextIdx >= 0 && nextIdx < liveBookTexts.length) {
          AX.go('#reader/' + liveBookTexts[nextIdx].id);
        } else {
          AX.toast(dir > 0 ? 'Last chapter of this book.' : 'First chapter of this book.');
        }
        return;
      }
      const liveTexts = (A.texts || []).map(t => t.id);
      if (liveTexts.length <= 1) return;
      const i = liveTexts.indexOf(text.id);
      const next = i < 0 ? 0 : (i + dir + liveTexts.length) % liveTexts.length;
      AX.go('#reader/' + liveTexts[next]);
    };

    AX.onKey([']'], () => stepChapter(1));
    AX.onKey(['['], () => stepChapter(-1));
    AX.onKey(['j', 'ArrowDown'], () => sc.scrollBy({ top: 120 }));
    AX.onKey(['k', 'ArrowUp'], () => sc.scrollBy({ top: -120 }));
    AX.onKey([' '], e => sc.scrollBy({ top: (e.shiftKey ? -1 : 1) * (sc.clientHeight - 120) }));
    AX.onKey(['m', 'M'], () => markSelection(P));
    AX.onKey(['n', 'N'], () => AX.writeNote(P));
    AX.onKey(['K', 'C', 'X'], e => AX.verdictOnSummon && AX.verdictOnSummon(e.key.toUpperCase()));

    AX.selectionBar(P);
    if (isSummon && A.get('s-01')) {
      const sTimer = setTimeout(() => AX.replaySummon && AX.replaySummon('s-01', P), 700);
      addCleanup(P, () => clearTimeout(sTimer));
    }
  };

  // ================= SELECTION TOOLBAR =================
  AX.selectionBar = function (P) {
    const isReader = P && P.page && P.page.classList.contains('reader');
    const btns = [];
    if (isReader) {
      btns.push(h('button', {
        type: 'button',
        onmousedown: e => { e.preventDefault(); },
        onclick: () => markSelection(P),
      }, h('span', { class: 'k' }, 'M'), ' Mark'));
    }
    btns.push(h('button', {
      type: 'button',
      onmousedown: e => { e.preventDefault(); },
      onclick: () => AX.writeNote(P),
    }, h('span', { class: 'k' }, 'N'), ' Note'));
    btns.push(h('button', {
      type: 'button',
      onmousedown: e => { e.preventDefault(); },
      onclick: () => AX.summon && AX.summon(),
    }, h('span', { class: 'k' }, '@'), ' Ask an agent'));

    const bar = h('div', { class: 'selbar', hidden: true }, ...btns);
    P.page.append(bar);
    P._selbar = bar;

    const upd = () => {
      if (!P.page.isConnected) { bar.hidden = true; return; }
      const s = getSelection();
      if (!s || !s.rangeCount || s.isCollapsed || !P.col.contains(s.anchorNode)) {
        bar.hidden = true;
        if (!bar.contains(document.activeElement)) P._lastSel = null;
        return;
      }
      if (P.col.isContentEditable && document.activeElement === P.col && !s.toString().trim()) {
        bar.hidden = true;
        return;
      }
      if (isReader) {
        const sel = readSelection(P);
        if (!sel) { bar.hidden = true; P._lastSel = null; return; }
        P._lastSel = sel;
      }
      const rr = s.getRangeAt(0).getBoundingClientRect();
      const pr = P.page.getBoundingClientRect();
      bar.hidden = false;
      const left = Math.max(80, Math.min(pr.width - 80, rr.left - pr.left + rr.width / 2));
      const top = Math.max(6, rr.top - pr.top - 44);
      bar.style.left = left + 'px';
      bar.style.top = top + 'px';
    };

    document.addEventListener('selectionchange', upd);
    addCleanup(P, () => document.removeEventListener('selectionchange', upd));
  };

  // ================= WRITE NOTE (RIGHT MARGIN) =================
  AX.writeNote = function (P) {
    const sel = readSelection(P) || (P && P._lastSel);
    if (!sel) {
      AX.toast('Select some words first, then N.');
      return;
    }
    P._lastSel = null;
    if (P._selbar) P._selbar.hidden = true;
    closeMarkCard(P);

    if (P._composer && P._composer.el && P._composer.el.isConnected) {
      const prevTa = P._composer.el.querySelector('textarea');
      if (prevTa && !prevTa.value.trim()) P._composer.cancel();
    }

    const ta = h('textarea', {
      class: 'note-input',
      rows: 3,
      placeholder: 'Your note…',
      'aria-label': 'Your note',
    });
    const errEl = h('div', { class: 'live-note-err label', hidden: true });
    let saving = false;

    const saveBtn = h('button', { type: 'button', class: 'live-note-save', onclick: () => doSave() }, 'Save');
    const cancelBtn = h('button', { type: 'button', class: 'live-note-cancel', onclick: () => doCancel() }, 'Cancel');

    const el = h('div', { class: 'note mk-you writing' },
      h('div', { class: 'nd label' }, 'today · note on “' + shortQuote(sel.quote) + '”'),
      ta,
      errEl,
      h('div', { class: 'live-note-bar' }, saveBtn, cancelBtn)
    );

    const it = { el, anchor: sel.blk, kind: 'you' };
    if (P._notesMode === 'inline') {
      el.classList.add('inline');
      sel.blk.after(el);
    } else {
      P.right.append(el);
      P.items.right.push(it);
    }

    const doCancel = () => {
      if (P._composer && P._composer.el === el) P._composer = null;
      el.remove();
      const idx = P.items && P.items.right ? P.items.right.indexOf(it) : -1;
      if (idx >= 0) P.items.right.splice(idx, 1);
      if (P.body && P.body.isConnected) AX.layoutMargins(P);
    };

    const doSave = async () => {
      if (saving) return;
      const val = ta.value.trim();
      if (!val) {
        errEl.textContent = 'Write a note first, or Cancel.';
        errEl.hidden = false;
        if (P.body && P.body.isConnected) AX.layoutMargins(P);
        ta.focus();
        return;
      }
      saving = true;
      ta.disabled = true;
      saveBtn.disabled = true;
      cancelBtn.disabled = true;
      saveBtn.textContent = 'Saving…';
      errEl.hidden = true;
      try {
        await live.api('POST', '/api/annotations', {
          textId: P.kind === 'text' ? P.textId : null,
          block: sel.block,
          start: sel.start,
          end: sel.end,
          quote: sel.quote,
          kind: 'note',
          note: val,
        });
        await live.refreshCorpus();
        rerenderKeepScroll();
        AX.toast('Kept in your notes.');
      } catch (err) {
        saving = false;
        ta.disabled = false;
        saveBtn.disabled = false;
        cancelBtn.disabled = false;
        saveBtn.textContent = 'Save';
        errEl.textContent = (err && err.message) || 'Could not save note.';
        errEl.hidden = false;
        if (P.body && P.body.isConnected) AX.layoutMargins(P);
        ta.focus();
      }
    };

    P._composer = { el, cancel: doCancel };
    AX.layoutMargins(P);
    ta.focus();

    ta.addEventListener('keydown', e => {
      if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); e.stopPropagation(); doSave(); }
      else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); doCancel(); }
    });
  };

  // ================= YOUR MEMORY -> YOUR NOTES IN BOOKS ACTIONS =================
  live.noteActionButtons = function (a, opts = {}) {
    const notify = () => {
      if (typeof opts.onChanged === 'function') opts.onChanged();
      else AX.render({ keepScroll: true });
    };

    const editBtn = h('button', {
      type: 'button',
      class: 'live-note-act',
      onclick: () => openInlineEdit(),
    }, 'Edit');

    const delBtn = h('button', {
      type: 'button',
      class: 'live-note-act live-note-del',
      onclick: async () => {
        delBtn.disabled = true;
        editBtn.disabled = true;
        delBtn.textContent = 'Removing…';
        try {
          await live.api('DELETE', '/api/annotations/' + encodeURIComponent(a.id));
          await live.refreshCorpus();
          notify();
          AX.toast('Removed.');
        } catch (err) {
          delBtn.disabled = false;
          editBtn.disabled = false;
          delBtn.textContent = 'Delete';
          const msg = (err && err.message) || 'Could not delete note.';
          AX.toast(msg);
          const row = wrap.closest('.hn');
          if (row) {
            let errEl = row.querySelector(':scope > .live-note-err');
            if (!errEl) {
              errEl = h('div', { class: 'live-note-err label' });
              row.append(errEl);
            }
            errEl.textContent = msg;
            errEl.hidden = false;
          }
        }
      },
    }, 'Delete');

    const wrap = h('span', { class: 'live-note-acts' }, editBtn, delBtn);

    function openInlineEdit() {
      const row = wrap.closest('.hn');
      if (!row) return;
      const existing = row.querySelector('.live-hn-edit');
      if (existing) {
        const t = existing.querySelector('textarea');
        if (t) t.focus();
        return;
      }

      const origNoteP = row.querySelector(':scope > p.mk-you');
      const actionsBar = row.querySelector(':scope > .live-hn-actions');
      if (origNoteP) origNoteP.hidden = true;
      wrap.hidden = true;

      const ta = h('textarea', {
        class: 'note-input live-hn-input',
        rows: 3,
        placeholder: 'Your note…',
        'aria-label': 'Edit note',
      });
      ta.value = a.note || '';
      const errEl = h('div', { class: 'live-note-err label', hidden: true });
      let saving = false;

      const closeForm = () => {
        form.remove();
        if (origNoteP) origNoteP.hidden = false;
        wrap.hidden = false;
      };

      const doSave = async () => {
        if (saving) return;
        const val = ta.value.trim();
        if (!val) {
          errEl.textContent = 'Write a note first, or use Delete to remove.';
          errEl.hidden = false;
          ta.focus();
          return;
        }
        saving = true;
        ta.disabled = true;
        saveBtn.disabled = true;
        cancelBtn.disabled = true;
        saveBtn.textContent = 'Saving…';
        errEl.hidden = true;
        try {
          const patch = (a.kind === 'mark' || a.kind === 'highlight')
            ? { kind: 'note', note: val }
            : { note: val };
          await live.api('PATCH', '/api/annotations/' + encodeURIComponent(a.id), patch);
          await live.refreshCorpus();
          notify();
          AX.toast('Note saved.');
        } catch (err) {
          saving = false;
          ta.disabled = false;
          saveBtn.disabled = false;
          cancelBtn.disabled = false;
          saveBtn.textContent = 'Save';
          errEl.textContent = (err && err.message) || 'Could not update note.';
          errEl.hidden = false;
          ta.focus();
        }
      };

      const saveBtn = h('button', { type: 'button', class: 'live-note-save', onclick: () => doSave() }, 'Save');
      const cancelBtn = h('button', { type: 'button', class: 'live-note-cancel', onclick: () => closeForm() }, 'Cancel');
      const form = h('div', { class: 'live-hn-edit' },
        ta,
        errEl,
        h('div', { class: 'live-note-bar' }, saveBtn, cancelBtn)
      );

      ta.addEventListener('keydown', e => {
        if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); e.stopPropagation(); doSave(); }
        else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeForm(); }
      });

      if (actionsBar) actionsBar.before(form);
      else row.append(form);
      ta.focus();
      ta.setSelectionRange(ta.value.length, ta.value.length);
    }

    return wrap;
  };
})();
