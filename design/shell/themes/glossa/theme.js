/* Glossa — theme manifest and slots. Ported from design/directions/07-gloss.
   Pure Swiss-Talmudic typography: a central text surrounded by commentary rings. */
(function () {
  'use strict';

  const NS = 'http://www.w3.org/2000/svg';
  const svgEl = (tag, attrs) => {
    const e = document.createElementNS(NS, tag);
    for (const k in attrs) e.setAttribute(k, attrs[k]);
    return e;
  };

  const GID = 'glossa-plain';
  // Registered with the skeleton before the shell builds the Graph place.
  // Set cluster heads in compact classical small-caps (matching Glossa's voice) so narrow treemap
  // blocks ("Mothers" beside "Theuth's gift") separate cleanly without running together.
  AX.registerGraph(GID, {
    name: 'The Plain',
    url: '../directions/07-gloss/index.html?hud=0#graph',
    hide: '#head, #foot, #dial, #sig, #direction, #folio, #leap',
    css: [
      '.g-hub {',
      '  text-transform: none !important;',
      '  font-variant-caps: small-caps !important;',
      '  font-weight: 500 !important;',
      '  letter-spacing: .015em !important;',
      '  padding: .08em .15em .1em !important;',
      '  background: color-mix(in srgb, var(--paper) 92%, transparent) !important;',
      '}',
    ].join('\n'),
  });

  const ROMAN_TBL = [
    [100, 'c'], [90, 'xc'], [50, 'l'], [40, 'xl'],
    [10, 'x'], [9, 'ix'], [5, 'v'], [4, 'iv'], [1, 'i'],
  ];
  function toRoman(n) {
    let r = '', v = Math.max(1, n | 0);
    for (const [val, sym] of ROMAN_TBL) {
      while (v >= val) { r += sym; v -= val; }
    }
    return r;
  }

  function yearShort(w) {
    if (w.yearLabel && w.yearLabel.length <= 9) return w.yearLabel;
    if (typeof w.year === 'number') return w.year < 0 ? (-w.year + ' BC') : String(w.year);
    return '';
  }

  function authorSurname(w) {
    if (w.authorSort) return w.authorSort.split(',')[0].trim();
    return w.author || '';
  }

  function dropInitialOf(title) {
    const clean = String(title || '').replace(/^(The|A|An)\s+/i, '').trim();
    const m = clean.match(/[A-Za-z]/);
    return m ? m[0].toUpperCase() : '§';
  }

  function confBand(c) {
    if (c < 0.36) return '1';
    if (c < 0.54) return '2';
    if (c < 0.72) return '3';
    if (c < 0.86) return '4';
    return '5';
  }

  const AGENT_SIGLA = {
    claude: { mark: '÷', short: 'Cl.' },
    codex: { mark: '§', short: 'Cx.' },
    antigravity: { mark: '‖', short: 'Ag.' },
  };

  function buildVoiceIndex(A) {
    const map = {};
    const touch = (id, who) => {
      if (!id) return;
      const rec = map[id] || (map[id] = { her: false, claude: false, codex: false, antigravity: false });
      rec[who] = true;
    };
    const workOfRef = ref => {
      if (!ref) return null;
      const base = String(ref).split(':')[0];
      const item = A.get(base);
      if (!item) return null;
      if (item.workId) return item.workId;
      if (item.manuscriptId) return item.manuscriptId;
      if (base.startsWith('w-') || base.startsWith('ms-')) return base;
      return null;
    };
    (A.works || []).forEach(w => { if (w.annotationCount > 0) touch(w.id, 'her'); });
    (A.manuscripts || []).forEach(m => touch(m.id, 'her'));
    (A.agents || []).forEach(ag => {
      const aid = ag.id;
      const mem = ag.memory || {};
      (mem.interpretations || []).forEach(x => touch(workOfRef(x.target), aid));
      (mem.hypotheses || []).forEach(h => (h.evidence || []).forEach(e => touch(workOfRef(e.ref), aid)));
      (mem.research || []).forEach(r => (r.sources || []).forEach(s => touch(workOfRef(s.ref), aid)));
    });
    (A.discoveries || []).forEach(d => {
      (d.nodes || []).forEach(n => touch(workOfRef(n.ref), d.agent));
    });
    (A.summons || []).forEach(s => touch(workOfRef(s.target), s.agent));
    return map;
  }

  function excerptFor(w, A, AX) {
    if (!w) return null;
    if (w.id.startsWith('ms-')) {
      if (w.epigraph) {
        const text = typeof w.epigraph === 'string' ? w.epigraph : (w.epigraph.text || w.epigraph.quote || '');
        const by = typeof w.epigraph === 'object' ? (w.epigraph.by || w.epigraph.source || '') : '';
        if (text) return { kind: 'quote', text: AX.lead(text, 22).lead, loc: by };
      }
      const ch = (w.chapters || []).find(c => c.summary);
      if (ch && ch.summary) return { kind: 'quote', text: AX.lead(ch.summary, 20).lead, loc: ch.title || '' };
      if (w.synopsis) return { kind: 'quote', text: AX.lead(w.synopsis, 20).lead, loc: '' };
    } else {
      if (w.passages && w.passages.length) {
        const p = w.passages[0];
        const raw = p.quote || p.text || '';
        if (raw) return { kind: 'quote', text: AX.lead(raw, 22).lead, loc: p.loc || p.label || '' };
      }
      const ann = (A.annotations || []).find(a => a.workId === w.id && a.quote);
      if (ann) return { kind: 'quote', text: AX.lead(ann.quote, 22).lead, loc: A.label(ann.target) || '' };
    }
    const motifs = (w.motifs || [])
      .map(mid => { const m = A.get(mid); return m ? m.name : null; })
      .filter(Boolean)
      .slice(0, 4);
    if (motifs.length) return { kind: 'motifs', items: motifs };
    return null;
  }

  AX.theme({
    id: 'glossa',
    name: 'Glossa',
    short: 'Glossa',
    origin: '07-gloss',
    tagline: 'Pure type, hairline rules and Wuxing marginal rings.',
    conditions: ['day', 'night'],
    conditionNames: { day: 'paper', night: 'night leaf' },
    epithets: {
      library: 'Catalogue',
      reader: 'Folio',
      studio: 'Draft',
      'human-memory': 'Chronicle',
      'agent-memory': 'Disputation',
      discovery: 'Conjectures',
      graph: 'Plain',
    },
    swatch: { ground: '#F3F0E7', leaf: '#F3F0E7', ink: '#1B1A17', accent: '#B8321A', chips: ['#F3F0E7', '#1B1A17', '#B8321A'] },
    graph: GID,
    manuscriptsOnShelf: true,
    reading: 'A person is a serif and a machine never is. The book is justified Newsreader; her hand is vermilion Alegreya italic on the right; agents stand unboxed on the left in lapis IBM Plex Sans (÷ Claude Code), malachite IBM Plex Mono (§ Codex), and ochre Bricolage Grotesque (‖ Antigravity). Solid hairlines are records; dotted hairlines are inferences; type weight reflects confidence.',

    slots: {
      // The Glossed Folio Catalogue: a central framed Title Page Island surrounded on all sides
      // by her rubricated manuscripts above and running scholiast catalogue columns around it.
      shelf(el, ctx, AX) {
        const A = AX.A;
        const voices = buildVoiceIndex(A);

        const wrap = document.createElement('div');
        wrap.className = 'gl-cat-wrap';

        const sheet = document.createElement('div');
        sheet.className = 'gl-ledger';
        const leaf = document.createElement('div');
        leaf.className = 'gl-leaf';
        sheet.append(leaf);

        const rows = {};

        // Top Ring: Her 3 manuscripts (vermilion rubrication) + Roman Folio Pager
        const topRing = document.createElement('div');
        topRing.className = 'gl-top-ring';

        const msBar = document.createElement('div');
        msBar.className = 'gl-ms-bar';
        const msLbl = document.createElement('span');
        msLbl.className = 'gl-ring-lbl her';
        msLbl.textContent = 'Manuscripts';
        msBar.append(msLbl);

        A.manuscripts.forEach((m, idx) => {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'gl-entry mine';
          btn.title = m.title;
          btn.innerHTML =
            '<span class="gl-idx">' + toRoman(idx + 1) + '</span>' +
            '<span class="gl-ti">' + AX.esc(m.title) + '</span>';
          btn.onclick = () => ctx.select(m.id);
          btn.ondblclick = () => ctx.open(m.id);
          msBar.append(btn);
          rows[m.id] = btn;
        });

        const pager = document.createElement('div');
        pager.className = 'gl-pager';
        pager.hidden = true;

        topRing.append(msBar, pager);
        leaf.append(topRing);

        // Glossed Spread: Left Catalogue Ring(s) | Centre Title-Page Island + Foot Gloss | Right Catalogue Ring(s)
        const spread = document.createElement('div');
        spread.className = 'gl-spread';
        leaf.append(spread);

        // Central Title-Page Island (updates on every selection without altering folio geometry)
        const island = document.createElement('button');
        island.type = 'button';
        island.className = 'gl-island';
        island.onclick = () => ctx.open(curCtx.selected);

        function renderIsland(id) {
          const w = A.get(id);
          if (!w) return;
          const isMs = w.id.startsWith('ms-');
          island.classList.toggle('is-ms', isMs);
          island.title = AX.openLabel(w);
          const init = dropInitialOf(w.title);
          const au = isMs ? ('Her manuscript · ' + w.kind) : (w.author || '');
          const meta = isMs
            ? (w.status || '')
            : [yearShort(w), w.kind, w.status].filter(Boolean).join(' · ');
          const ex = excerptFor(w, A, AX);
          const v = voices[w.id] || {};
          const sigParts = [];
          if (v.her) sigParts.push('<span class="gl-sig s-her">I.V.</span>');
          if (v.claude) sigParts.push('<span class="gl-sig s-cl">÷ Cl.</span>');
          if (v.codex) sigParts.push('<span class="gl-sig s-cx">§ Cx.</span>');
          if (v.antigravity) sigParts.push('<span class="gl-sig s-ag">‖ Ag.</span>');
          const pct = isMs
            ? Math.max(4, Math.min(100, Math.round((w.words / Math.max(1, w.targetWords)) * 100)))
            : (w.timesRead > 1 ? 100 : Math.max(0, Math.min(100, Math.round((w.progress || 0) * 100))));

          let bodyHtml = '';
          if (ex && ex.kind === 'quote') {
            bodyHtml =
              '<div class="gl-isl-quote">“' + AX.md(ex.text) + '”</div>' +
              (ex.loc ? '<div class="gl-isl-loc">' + AX.esc(ex.loc) + '</div>' : '');
          } else if (ex && ex.kind === 'motifs') {
            bodyHtml = '<div class="gl-isl-motifs">' + ex.items.map(x => '<span>' + AX.esc(x) + '</span>').join(' · ') + '</div>';
          }

          island.innerHTML =
            '<span class="gl-isl-head">' +
              '<span class="gl-isl-init" aria-hidden="true">' + AX.esc(init) + '</span>' +
              '<span class="gl-isl-titles">' +
                '<span class="gl-isl-au">' + AX.esc(au) + '</span>' +
                '<span class="gl-isl-ti">' + AX.esc(w.title) + '</span>' +
                (meta ? '<span class="gl-isl-meta">' + AX.esc(meta) + '</span>' : '') +
              '</span>' +
            '</span>' +
            '<span class="gl-isl-rule" aria-hidden="true"></span>' +
            '<span class="gl-isl-body">' + bodyHtml + '</span>' +
            '<span class="gl-isl-foot">' +
              '<span class="gl-isl-sigs">' + sigParts.join(' ') + '</span>' +
              '<span class="gl-isl-prog"><i style="width:' + pct + '%"></i></span>' +
            '</span>';
        }

        // Build running typographic scholiast entries for all books
        const bookRows = [];
        const bookIds = [];
        ctx.works.forEach((w, j) => {
          const num = j + 1;
          const prog = w.timesRead > 1 ? 100 : Math.max(0, Math.min(100, Math.round((w.progress || 0) * 100)));
          const v = voices[w.id] || {};
          const sigs = [];
          if (v.claude) sigs.push('<i class="gl-pip s-cl" title="Claude Code"></i>');
          if (v.codex) sigs.push('<i class="gl-pip s-cx" title="Codex"></i>');
          if (v.antigravity) sigs.push('<i class="gl-pip s-ag" title="Antigravity"></i>');

          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'gl-entry' + (w.status === 'abandoned' ? ' st-abandoned' : '');
          btn.title = w.title + (w.author ? ' — ' + w.author : '') + ' (' + yearShort(w) + ')';
          btn.style.setProperty('--gl-p', prog + '%');
          btn.innerHTML =
            '<span class="gl-idx">' + toRoman(num) + '</span>' +
            '<span class="gl-line">' +
              '<span class="gl-au">' + AX.esc(authorSurname(w)) + '</span> ' +
              '<span class="gl-ti">' + AX.esc(w.short || w.title) + '</span>' +
              '<span class="gl-tail">' +
                '<span class="gl-yr">' + AX.esc(yearShort(w)) + '</span>' +
                (sigs.length ? '<span class="gl-pips" aria-hidden="true">' + sigs.join('') + '</span>' : '') +
              '</span>' +
            '</span>';
          btn.onclick = () => ctx.select(w.id);
          btn.ondblclick = () => ctx.open(w.id);
          bookRows.push(btn);
          bookIds.push(w.id);
          rows[w.id] = btn;
        });

        wrap.append(sheet);
        el.append(wrap);

        // Folio packing state: every book placed into Left Ring(s), Foot Ring (under Title Page), Right Ring(s)
        // Zero scrolling, zero half-cut rows at every viewport.
        let pages = [];     // array of { left: [[idx...], ...], foot: [idx...], right: [[idx...], ...] }
        let bookPage = {};
        let curPage = 0;
        let curCtx = ctx;
        let lastFit = '';
        let layoutCfg = { sidePerHalf: 1, islH: 230, z: 1 };

        function packOneFolio(startIdx, heights, sidePerHalf, sideH, footH) {
          let i = startIdx;
          const n = heights.length;
          const fillCol = maxH => {
            const col = [];
            let h = 0;
            while (i < n) {
              const rh = heights[i];
              if (col.length && h + rh > maxH) break;
              if (!col.length && rh > maxH && maxH < 44) break;
              col.push(i);
              h += rh;
              i++;
            }
            return col;
          };
          const left = [];
          for (let c = 0; c < sidePerHalf; c++) left.push(fillCol(sideH));
          const foot = footH >= 38 ? fillCol(footH) : [];
          const right = [];
          for (let c = 0; c < sidePerHalf; c++) right.push(fillCol(sideH));
          return { folio: { left, foot, right }, next: i };
        }

        function packAllFolios(heights, sidePerHalf, sideH, footH) {
          const out = [];
          let i = 0;
          while (i < heights.length) {
            const step = packOneFolio(i, heights, sidePerHalf, sideH, footH);
            if (step.next === i) {
              // Safety progress guard
              step.folio.left[0].push(i);
              step.next = i + 1;
            }
            out.push(step.folio);
            i = step.next;
          }
          // Balance the final folio if it has items only on the left so the spread stays symmetrical around the island
          if (out.length > 0) {
            const last = out[out.length - 1];
            const allIdxs = [...last.left.flat(), ...last.foot, ...last.right.flat()];
            const totalSlots = sidePerHalf * 2;
            const totalH = allIdxs.reduce((s, idx) => s + heights[idx], 0);
            if (allIdxs.length > 1 && totalH <= sideH * totalSlots * 0.92) {
              const target = Math.max(Math.max(...allIdxs.map(idx => heights[idx])), Math.ceil(totalH / totalSlots) + 6);
              const balLeft = [], balRight = [];
              let p = 0;
              const take = limit => {
                const col = []; let h = 0;
                while (p < allIdxs.length) {
                  const rh = heights[allIdxs[p]];
                  if (col.length && h + rh > limit) break;
                  col.push(allIdxs[p]); h += rh; p++;
                }
                return col;
              };
              for (let c = 0; c < sidePerHalf; c++) balLeft.push(take(Math.min(sideH, target)));
              for (let c = 0; c < sidePerHalf; c++) balRight.push(take(c === sidePerHalf - 1 ? sideH : Math.min(sideH, target)));
              const rem = allIdxs.slice(p);
              if (!rem.length) {
                last.left = balLeft;
                last.foot = [];
                last.right = balRight;
              }
            }
          }
          return out;
        }

        function drawPager() {
          pager.innerHTML = '';
          if (pages.length <= 1) { pager.hidden = true; return; }
          pager.hidden = false;

          const prev = document.createElement('button');
          prev.type = 'button';
          prev.className = 'gl-pg-btn gl-pg-arrow';
          prev.textContent = '‹';
          prev.title = 'Previous folio';
          prev.setAttribute('aria-label', 'Previous folio');
          prev.disabled = curPage <= 0;
          prev.onclick = () => showPage(curPage - 1);
          pager.append(prev);

          pages.forEach((pg, pi) => {
            const allIdx = [...pg.left.flat(), ...pg.foot, ...pg.right.flat()];
            const hasMatch = !!(curCtx.matches && allIdx.some(i => curCtx.matches.has(bookIds[i])));
            const b = document.createElement('button');
            b.type = 'button';
            b.className = 'gl-pg-btn gl-pg-num' + (pi === curPage ? ' on' : '') + (hasMatch ? ' has-match' : '');
            b.textContent = toRoman(pi + 1);
            b.title = 'Folio ' + toRoman(pi + 1);
            b.setAttribute('aria-label', 'Folio ' + (pi + 1));
            b.onclick = () => showPage(pi);
            pager.append(b);
          });

          const next = document.createElement('button');
          next.type = 'button';
          next.className = 'gl-pg-btn gl-pg-arrow';
          next.textContent = '›';
          next.title = 'Next folio';
          next.setAttribute('aria-label', 'Next folio');
          next.disabled = curPage >= pages.length - 1;
          next.onclick = () => showPage(curPage + 1);
          pager.append(next);
        }

        function showPage(pi) {
          if (!pages.length) return;
          curPage = Math.max(0, Math.min(pages.length - 1, pi));
          const pg = pages[curPage];
          spread.innerHTML = '';
          spread.dataset.sides = String(layoutCfg.sidePerHalf);

          // Left gloss ring(s)
          pg.left.forEach((colIdxs, ci) => {
            const col = document.createElement('div');
            col.className = 'gl-ring-col gl-ring-left' + (ci === pg.left.length - 1 ? ' gl-inner-edge' : '');
            colIdxs.forEach(i => col.append(bookRows[i]));
            spread.append(col);
          });

          // Centre Title-Page Island + Foot Gloss Ring
          const center = document.createElement('div');
          center.className = 'gl-center-track';
          island.style.height = layoutCfg.islH + 'px';
          center.append(island);

          if (pg.foot.length) {
            const footCol = document.createElement('div');
            footCol.className = 'gl-foot-ring';
            pg.foot.forEach(i => footCol.append(bookRows[i]));
            center.append(footCol);
          }
          spread.append(center);

          // Right gloss ring(s)
          pg.right.forEach((colIdxs, ci) => {
            const col = document.createElement('div');
            col.className = 'gl-ring-col gl-ring-right' + (ci === 0 ? ' gl-inner-edge' : '');
            colIdxs.forEach(i => col.append(bookRows[i]));
            spread.append(col);
          });

          drawPager();
        }

        function measureAt(sidePerHalf, z) {
          leaf.style.setProperty('--gl-z', z);
          spread.dataset.sides = String(sidePerHalf);
          spread.innerHTML = '';
          const probe = document.createElement('div');
          probe.className = 'gl-ring-col gl-ring-left';
          bookRows.forEach(b => probe.append(b));
          spread.append(probe);
          // Populate dummy center & right so CSS grid gives probe its exact rendered column width
          for (let k = 1; k < sidePerHalf; k++) spread.append(document.createElement('div'));
          const dummyCenter = document.createElement('div');
          dummyCenter.className = 'gl-center-track';
          spread.append(dummyCenter);
          for (let k = 0; k < sidePerHalf; k++) spread.append(document.createElement('div'));

          const heights = bookRows.map(b => Math.ceil(b.offsetHeight));
          const topH = topRing.offsetHeight + 10;
          return { heights, topH };
        }

        function fit() {
          const want = AX.scale || 1;
          const W = sheet.clientWidth, H = sheet.clientHeight;
          const key = W + 'x' + H + 'x' + want;
          if (!H || !W || key === lastFit) return;
          lastFit = key;

          const logW = W / want;
          // Use 2 flanking columns per side (4 gloss columns around the central island) on wide monitors
          const sidePerHalf = logW >= 1420 ? 2 : 1;
          // Ensure pager height is accounted for in topRing
          pager.hidden = false;
          if (!pager.childElementCount) {
            const stub = document.createElement('button');
            stub.type = 'button';
            stub.className = 'gl-pg-btn gl-pg-num';
            stub.textContent = 'i';
            pager.append(stub);
          }

          const z = want;
          const { heights, topH } = measureAt(sidePerHalf, z);
          const availH = Math.max(180, Math.floor((H - 14) / z) - topH);
          // Size the central Title-Page Island comfortably so it holds initial, title, excerpt & sigla
          // while leaving space below for the foot gloss ring when height permits.
          const islH = availH >= 390 ? Math.min(256, Math.round(availH * 0.56)) : Math.min(230, Math.round(availH * 0.62));
          const footH = Math.max(0, availH - islH - 14);

          layoutCfg = { sidePerHalf, islH, z };
          pages = packAllFolios(heights, sidePerHalf, availH, footH);
          bookPage = {};
          pages.forEach((pg, pi) => {
            [...pg.left.flat(), ...pg.foot, ...pg.right.flat()].forEach(i => { bookPage[bookIds[i]] = pi; });
          });

          const selPage = bookPage[curCtx.selected];
          showPage(selPage != null ? selPage : 0);
          renderIsland(curCtx.selected);
        }

        // Gentle wheel turn between folios when paged
        let lastWheel = 0;
        sheet.addEventListener('wheel', e => {
          if (pages.length <= 1) return;
          const now = performance.now();
          if (now - lastWheel < 260) { e.preventDefault(); return; }
          const dy = Math.abs(e.deltaY) >= Math.abs(e.deltaX) ? e.deltaY : e.deltaX;
          if (Math.abs(dy) < 12) return;
          e.preventDefault();
          lastWheel = now;
          showPage(curPage + (dy > 0 ? 1 : -1));
        }, { passive: false });

        function update(c) {
          curCtx = c;
          for (const id in rows) {
            const r = rows[id];
            const isSel = id === c.selected;
            r.classList.toggle('on', isSel);
            r.classList.toggle('dim', !!(c.matches && !c.matches.has(id) && !isSel));
          }
          renderIsland(c.selected);
          const targetPage = bookPage[c.selected];
          if (targetPage != null && targetPage !== curPage) showPage(targetPage);
          else drawPager();
        }

        el._update = update;
        fit();
        if (document.fonts) document.fonts.ready.then(() => { lastFit = ''; fit(); update(curCtx); });
        if (typeof ResizeObserver !== 'undefined') new ResizeObserver(() => { if (el.isConnected) { fit(); update(curCtx); } }).observe(sheet);
        requestAnimationFrame(() => update(ctx));
      },

      // Sheet trim / printer's double-hairline corner chase marks (zero grain, zero washes; skip on graph)
      ornament(el, ctx) {
        if (ctx.surface === 'graph') return;
        ['tl', 'tr', 'bl', 'br'].forEach(pos => {
          const m = document.createElement('i');
          m.className = 'gl-chase ' + pos;
          el.append(m);
        });
      },

      // Reading page furniture: nested double Talmudic ring hairlines, quiet concentric rings emblem,
      // optional monumental faint chapter numeral when margin is clear, and hairline progress rule.
      furniture(el, ctx) {
        const P = ctx.page;
        if (!P || !P.col || !P.body) return;

        const pageR = P.page.getBoundingClientRect();
        const bodyR = P.body.getBoundingClientRect();
        const colR = P.col.getBoundingClientRect();
        const leftR = P.left.getBoundingClientRect();
        const rightR = P.right.getBoundingClientRect();
        const z = AX.scale || 1;

        const top = Math.max(12, bodyR.top - pageR.top + 16 * z);
        const bot = top + Math.max(bodyR.height, P.body.offsetHeight * z) - 24 * z;
        const W = pageR.width;
        const H = Math.max(bot + 32, pageR.height);

        // Keep left ring rule close to the agent margin so two-digit paragraph numbers (.pn) stay clear
        const gutterL = Math.max(0, colR.left - leftR.right);
        const xLeftRule = leftR.right + Math.max(5, Math.min(18 * z, gutterL * 0.24)) - pageR.left;
        const xRightRule = (colR.right + rightR.left) / 2 - pageR.left;
        const cs = getComputedStyle(document.documentElement);
        const ruleCol = cs.getPropertyValue('--rule').trim() || '#BFB8A6';
        const faintCol = cs.getPropertyValue('--gl-faint').trim() || '#DAD5C7';
        const cap = Math.round(6 * z * 10) / 10;
        const dbl = Math.round(3 * z * 10) / 10;

        const svg = svgEl('svg', { class: 'gl-furn-svg', width: W, height: H, 'aria-hidden': 'true' });

        // Nested double Talmudic column hairlines (left and right of central text island)
        [
          [xLeftRule, -dbl],
          [xRightRule, dbl],
        ].forEach(([x, offset]) => {
          svg.append(svgEl('line', {
            x1: x.toFixed(1), y1: top.toFixed(1),
            x2: x.toFixed(1), y2: bot.toFixed(1),
            stroke: ruleCol, 'stroke-width': 0.9,
          }));
          svg.append(svgEl('line', {
            x1: (x + offset).toFixed(1), y1: (top + 6 * z).toFixed(1),
            x2: (x + offset).toFixed(1), y2: (bot - 6 * z).toFixed(1),
            stroke: faintCol, 'stroke-width': 0.8,
          }));
          // Hairline miter caps top and bottom
          svg.append(svgEl('line', { x1: (x - cap).toFixed(1), y1: top.toFixed(1), x2: (x + cap).toFixed(1), y2: top.toFixed(1), stroke: ruleCol, 'stroke-width': 1 }));
          svg.append(svgEl('line', { x1: (x - cap).toFixed(1), y1: bot.toFixed(1), x2: (x + cap).toFixed(1), y2: bot.toFixed(1), stroke: ruleCol, 'stroke-width': 1 }));
        });

        // Quiet geometric Glossa concentric-rings printer's mark in top-right outer margin when room permits
        if (W >= 1180 && rightR.width >= 180) {
          const ex = Math.min(W - 44, rightR.right - pageR.left - 34 * z);
          const ey = top + 2 * z;
          const ew = 28 * z, eh = 18 * z;
          [0, 3 * z, 6 * z].forEach((ins, idx) => {
            svg.append(svgEl('rect', {
              x: (ex + ins).toFixed(1),
              y: (ey + ins * 0.7).toFixed(1),
              width: Math.max(4, ew - ins * 2).toFixed(1),
              height: Math.max(4, eh - ins * 1.4).toFixed(1),
              fill: idx === 2 ? ruleCol : 'none',
              stroke: idx === 0 ? ruleCol : faintCol,
              'stroke-width': idx === 0 ? 1 : 0.8,
            }));
          });
        }

        el.append(svg);

        // Quiet monumental chapter numeral in left margin ONLY when completely clear of any left gloss
        const chapEl = P.col.querySelector('.chap');
        const chapMatch = chapEl && (chapEl.textContent || '').match(/\b(\d+)\b/);
        if (chapMatch && leftR.width >= 185) {
          const leftKids = [...P.left.children].filter(k => k.offsetHeight > 0);
          const firstTop = leftKids.length
            ? Math.min(...leftKids.map(k => k.getBoundingClientRect().top - pageR.top))
            : bot;
          if (firstTop - top > 175 * z) {
            const num = document.createElement('div');
            num.className = 'gl-chap-num';
            num.setAttribute('aria-hidden', 'true');
            num.textContent = chapMatch[1];
            const sz = Math.round(Math.min(118 * z, (firstTop - top - 52 * z) * 0.72));
            num.style.fontSize = sz + 'px';
            num.style.left = Math.round(leftR.left - pageR.left + 8 * z) + 'px';
            num.style.top = Math.round(top + 14 * z) + 'px';
            el.append(num);
          }
        }

        // Razor-thin hairline progress rule tracking scroll progress
        const bar = document.createElement('div');
        bar.className = 'gl-prog-bar';
        const fill = document.createElement('i');
        fill.className = 'gl-prog-fill';
        bar.append(fill);
        el.append(bar);

        const setProg = p => {
          const v = Math.max(0, Math.min(1, p || 0));
          fill.style.width = (v * 100).toFixed(2) + '%';
        };
        setProg(ctx.progress || P.progress || 0);
        P.onProgress = p => setProg(p);
      },
    },

    // Presentation-only pass: confidence-as-weight + authentic glossed-page apparatus on
    // Her memory (chronicle rule), Agents' memory (critical-sign rail + Bayle apparatus),
    // and Discoveries (canon numerals + Eusebian equivalence gutter).
    decorate(main, ctx, AX) {
      // 1. Confidence-as-weight across Agent Memory, Discoveries, and Reader glosses
      main.querySelectorAll('.am-mi, .dl').forEach(row => {
        const txt = row.textContent || '';
        const m = txt.match(/\b(0\.\d{2}|1\.00)\b/);
        if (m) {
          const t = row.querySelector('.mt, .dt');
          if (t) t.dataset.confBand = confBand(parseFloat(m[1]));
        }
      });
      main.querySelectorAll('.conf').forEach(confEl => {
        const v = parseFloat(confEl.style.getPropertyValue('--c'));
        if (!isNaN(v)) {
          const band = confBand(v);
          const target = confEl.closest('.am-entry')?.querySelector('.am-title') ||
            confEl.closest('.thesis')?.querySelector('p');
          if (target) target.dataset.confBand = band;
        }
      });
      main.querySelectorAll('.gloss .who').forEach(who => {
        const m = (who.textContent || '').match(/\b(0\.\d{2}|1\.00)\b/);
        if (m) {
          const gt = who.parentElement && who.parentElement.querySelector('.gt');
          if (gt) gt.dataset.confBand = confBand(parseFloat(m[1]));
        }
      });

      // 2. Her memory: 16-year Chronicle Rule along the foot (entries mode)
      if (ctx.surface === 'human-memory') {
        const page = main.querySelector('.page.memory.her');
        const isEntries = !!(page && page.querySelector('.mem-index .yr'));
        if (page && isEntries && AX && AX.A && AX.A.memories && AX.A.memories.length) {
          const curOn = page.querySelector('.mem-index .mi.on');
          const curId = curOn ? curOn.dataset.id : null;
          const mems = AX.A.memories;
          const y0 = 2011, y1 = 2026;
          const span = (y1 - y0 + 1);
          const toPct = iso => {
            const p = String(iso || '').split('-');
            const yr = parseInt(p[0], 10) || y0;
            const mo = (parseInt(p[1], 10) || 1) - 1;
            const da = (parseInt(p[2], 10) || 1) - 1;
            const frac = (yr - y0 + (mo + da / 31) / 12) / span;
            return Math.max(0.5, Math.min(99.5, frac * 100));
          };
          const foot = document.createElement('div');
          foot.className = 'gl-chronicle';
          foot.setAttribute('aria-label', 'Chronicle timeline');

          const track = document.createElement('div');
          track.className = 'gl-chr-track';

          mems.forEach(m => {
            const pct = toPct(m.date);
            const hPx = Math.max(6, Math.min(18, Math.round(6 + Math.sqrt(m.words || 100) * 0.45)));
            const isCur = m.id === curId;
            const tick = document.createElement('a');
            tick.href = '#human-memory/' + m.id;
            tick.className = 'gl-chr-tick' + (m.voice === 'correspondent' ? ' is-co' : '') + (isCur ? ' on' : '');
            tick.style.left = pct.toFixed(2) + '%';
            tick.style.height = hPx + 'px';
            tick.title = m.title + ' (' + AX.date(m.date) + ')';
            tick.setAttribute('aria-label', m.title + ' ' + AX.date(m.date));
            track.append(tick);
          });

          const years = document.createElement('div');
          years.className = 'gl-chr-years';
          for (let yr = y0; yr <= y1; yr++) {
            const sp = document.createElement('span');
            sp.className = 'gl-chr-yr';
            sp.style.left = (((yr - y0) / span) * 100).toFixed(2) + '%';
            sp.textContent = String(yr);
            years.append(sp);
          }

          foot.append(track, years);
          page.append(foot);
        }
      }

      // 3. Agents' memory: Left monumental critical-sign rail + Bayle waterline apparatus grouping
      if (ctx.surface === 'agent-memory') {
        const entry = main.querySelector('.am-entry');
        if (entry) {
          const aid = entry.dataset.agent || 'claude';
          const sig = AGENT_SIGLA[aid] || AGENT_SIGLA.claude;
          const rail = document.createElement('div');
          rail.className = 'gl-am-rail';
          rail.setAttribute('aria-hidden', 'true');
          rail.innerHTML =
            '<span class="gl-am-glyph">' + sig.mark + '</span>' +
            '<span class="gl-am-sig">' + sig.short + '</span>' +
            '<span class="gl-am-rule"></span>';
          entry.prepend(rail);

          const secs = [...entry.querySelectorAll(':scope > .am-sec')];
          if (secs.length) {
            const app = document.createElement('div');
            app.className = 'gl-am-apparatus' + (secs.length >= 2 ? ' two-col' : '');
            entry.insertBefore(app, secs[0]);
            secs.forEach(s => app.append(s));
          }
        }
      }

      // 4. Discoveries: Roman canon numerals + Alexandrian status glyphs + Eusebian equivalence gutter
      if (ctx.surface === 'discovery') {
        const rows = main.querySelectorAll('.disc-list .dl');
        rows.forEach((row, idx) => {
          const num = document.createElement('span');
          num.className = 'gl-can-num';
          const mark = row.classList.contains('st-new') ? '☞'
            : row.classList.contains('st-kept') ? 'I.V.'
            : row.classList.contains('st-contested') ? '†'
            : '·';
          num.innerHTML =
            '<span class="gl-can-rn">' + toRoman(idx + 1) + '</span>' +
            '<span class="gl-can-mk" aria-hidden="true">' + mark + '</span>';
          row.prepend(num);
        });

        const nodes = main.querySelector('.disc .nodes');
        const leftCol = nodes && nodes.querySelector('.nodes-col.left');
        const rightCol = nodes && nodes.querySelector('.nodes-col.right');
        if (nodes && leftCol && rightCol && leftCol.children.length && rightCol.children.length) {
          const disc = main.querySelector('.disc');
          const sign = disc && disc.classList.contains('st-contested') ? '≠' : '=';
          const gutter = document.createElement('div');
          gutter.className = 'gl-syn-gutter' + (sign === '≠' ? ' is-ne' : '');
          gutter.setAttribute('aria-hidden', 'true');
          gutter.innerHTML = '<span class="gl-syn-eq">' + sign + '</span>';
          nodes.insertBefore(gutter, rightCol);
        }
      }
    },
  });
})();
