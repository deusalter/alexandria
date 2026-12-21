/* Alexandria shell — summoning and asking. Works on every place:
   On Reader and Studio, Ask opens in the left margin beside the words (literary questions answer in
   that agent's mark with Keep/Contest/Dismiss; arrangement requests answer with a real change).
   On Library, Your memory, Agents' memory, Discoveries and Graph, Ask opens a floating bar at the top
   with at most three short suggestions for that place, answering arrangement requests with a real change
   through AX.hand.direct(...) and a one-line result with Step back. */
(function () {
  'use strict';
  const { h, A, md, agentName } = AX;
  const AGENT_ALIAS = { 'claude-code': 'claude', claude: 'claude', codex: 'codex', antigravity: 'antigravity' };
  let open = null; // { el, item, P, agent, state, quote, target, prompt, gloss, mark, floating, surface, onOutside }
  let prevFocus = null;

  const handle = a => ({ claude: 'claude', codex: 'codex', antigravity: 'antigravity' }[a] || 'claude');
  const wireOf = a => (a === 'claude' ? 'claude-code' : a);
  const currentSurface = () => (AX.state.route && AX.state.route.surface) || 'library';
  const placeTitle = s => {
    const p = (AX.PLACES || []).find(x => x.id === s);
    return p ? p.name : 'Alexandria';
  };
  const ensurePeriod = s => {
    s = String(s || '').trim();
    return s && !/[.!?]$/.test(s) ? s + '.' : s;
  };

  function detachOutside(o) {
    if (o && o.onOutside) {
      document.removeEventListener('click', o.onOutside);
      o.onOutside = null;
    }
  }
  function attachOutside(o) {
    detachOutside(o);
    const fn = e => {
      if (open !== o) return;
      if (e.target.closest('.summon-bar') || e.target.closest('#ask')) return;
      AX.closeSummon();
    };
    o.onOutside = fn;
    setTimeout(() => { if (open === o && o.onOutside === fn) document.addEventListener('click', fn); }, 0);
  }

  AX.summonOpen = () => !!open;
  AX.closeSummon = function (silent, force) {
    if (!open) return;
    // Keep a floating .summon.changed result bar alive across same-surface re-renders (e.g. Hold U / release U),
    // unless forced or the user navigated to a different place.
    if (silent && !force && open.state === 'changed' && open.floating && open.surface === currentSurface()) return;
    const o = open;
    const P = o.P;
    detachOutside(o);
    if (o.state !== 'kept' && o.state !== 'contested') {
      o.el.remove();
      if (o.mark) unwrap(o.mark);
      if (P && o.item) {
        const i = P.items.left.indexOf(o.item);
        if (i >= 0) P.items.left.splice(i, 1);
      }
    }
    clearInterval(o.timer);
    open = null;
    if (!silent && P && P.col && P.col.isConnected) AX.layoutMargins(P);
    if (!silent && prevFocus) {
      const target = prevFocus;
      prevFocus = null;
      if (target.isConnected && typeof target.focus === 'function') {
        try { target.focus({ preventScroll: true }); } catch (e) {}
      }
    } else if (force) {
      prevFocus = null;
    }
  };
  function unwrap(m) { if (!m.parentNode) return; while (m.firstChild) m.parentNode.insertBefore(m.firstChild, m); m.remove(); }

  // Plain text of a block excluding its margin paragraph number (.pn).
  function blockText(el) {
    let out = '';
    const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    while (w.nextNode()) {
      const p = w.currentNode.parentElement;
      if (p && p.closest && p.closest('.pn')) continue;
      out += w.currentNode.data;
    }
    return out;
  }

  // Where are we asking from? Returns reading context on Reader/Studio, or null on other places.
  function context() {
    const P = AX._activePage;
    if (!P || !P.col || !P.col.isConnected || !P.left) return null;
    const s = getSelection();
    if (s.rangeCount && !s.isCollapsed && P.col.contains(s.anchorNode)) {
      const range = s.getRangeAt(0);
      const node = range.startContainer.nodeType === 1 ? range.startContainer : range.startContainer.parentElement;
      return { P, range, quote: s.toString().trim(), block: node.closest('[data-block]') };
    }
    if (P.col.querySelector('.manuscript') && s.rangeCount && P.col.contains(s.anchorNode)) {
      // studio: the sentence at the caret
      const node = s.anchorNode.nodeType === 1 ? s.anchorNode : s.anchorNode.parentElement;
      const block = node.closest('[data-block]'); if (!block) return null;
      const txt = blockText(block), off = s.anchorNode.nodeType === 3 ? offsetIn(block, s.anchorNode, s.anchorOffset) : 0;
      return Object.assign({ P, block }, phraseAt(block, txt, off));
    }
    // Nothing selected: the paragraph at the top of the view (so @ works by keyboard too).
    const sc = P.col.closest('.scroller'); const top = sc ? sc.getBoundingClientRect().top + 40 : 100;
    const blocks = [...P.col.querySelectorAll('[data-block]')].filter(b => blockText(b).trim().length > 20);
    const block = blocks.find(b => b.getBoundingClientRect().bottom > top + 24) || blocks[0];
    if (block) return Object.assign({ P, block }, phraseAt(block, blockText(block), 0));
    return null;
  }

  // Studio with no selection: the clause the caret stands in, not the whole sentence; a long clause is
  // cut to about a dozen words round the caret, at word boundaries.
  function phraseAt(block, txt, off) {
    const before = txt.slice(0, off), after = txt.slice(off);
    const stops = /[.;:!?\u2014\u2013()]/g;
    let st = 0; for (const m of before.matchAll(stops)) st = m.index + 1;
    const m2 = after.search(/[.;:!?\u2014\u2013()]/); let en = m2 < 0 ? txt.length : off + m2 + (/[.!?]/.test(after[m2]) ? 1 : 0);
    let q = txt.slice(st, en);
    const words = q.trim().split(/\s+/);
    if (words.length > 16) {
      const caretWord = txt.slice(st, off).trim().split(/\s+/).length - 1;
      const from = Math.max(0, Math.min(words.length - 12, caretWord - 6));
      q = words.slice(from, from + 12).join(' ');
    }
    q = q.trim().replace(/^[,\s]+|[,\s]+$/g, '');
    return { range: findRange(block, q, 200), quote: q };
  }
  function offsetIn(root, node, off) { let n = 0; const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT); while (w.nextNode()) { if (w.currentNode === node) return n + off; n += w.currentNode.data.length; } return n; }

  // ---------- per-place suggestions (at most 3) ----------
  function suggestionsFor(surface) {
    switch (surface) {
      case 'library': return ['What bears on whiteness', 'Most marked first', 'For night'];
      case 'reader': return ['For night', 'Make room for my notes', 'Quieter page'];
      case 'studio': return ['Set for drafting', 'Fold chapter list', 'For night'];
      case 'human-memory': return ['Newest first', 'Your notes in books', 'For night'];
      case 'agent-memory': return ['By confidence', 'Show research', 'For night'];
      case 'discovery': return ['Strongest first', 'Kept only', 'For night'];
      case 'graph': {
        const G = AX.graphHost, g = G && G.spec();
        if (g && g.embed) {
          const looks = (AX.graphLooks && typeof AX.graphLooks.looksFor === 'function') ? (AX.graphLooks.looksFor(G.gid) || []) : [];
          if (looks.length >= 2) return ['Surprise me', looks[0].name, looks[1].name];
          if (looks.length === 1) return ['Surprise me', looks[0].name, 'For night'];
          return ['Surprise me', 'Warm vellum', 'Clear plate'];
        }
        return ['Switch to Uranographia', 'For night', 'Quieter page'];
      }
      default: return ['For night', 'Quieter page'];
    }
  }

  // ---------- intent mapping: natural phrasing -> hand directives ----------
  function currentTextSize() {
    const tuned = AX.hand && AX.hand.layout && AX.hand.layout.tune && AX.hand.layout.tune.size;
    return tuned || parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--text-size')) || 19;
  }

  function nightPlan(a) {
    const wa = wireOf(a);
    const cur = AX.state.theme;
    const nightOf = id => AX.themes[id] && AX.themes[id].conditions.includes('night');
    const otherThan = id => AX.themeOrder.filter(x => x !== id);
    const size = currentTextSize();
    if (a === 'claude') {
      return [
        { agent: wa, verb: 'tokens.tune', target: { surface: 'reader' }, params: { warmth: 0.6, contrast: 0.92, leading: 1.72 }, reason: 'Warmer paper, less glare; ink stays above 7:1.' },
        { agent: wa, verb: 'layout.arrange', target: { region: 'chrome' }, params: { state: 'quiet' }, reason: 'Navigation out of the way at night.' },
      ];
    }
    if (a === 'codex') {
      if (nightOf(cur)) {
        return [
          { agent: wa, verb: 'theme.switch', target: {}, params: { theme: cur, light: 'night' }, reason: 'Its own night condition, measured within 7–16:1.' },
          { agent: wa, verb: 'tokens.tune', target: { surface: 'reader' }, params: { size: Math.min(24, Math.round(size + 1)) }, reason: 'One pixel larger: light text on dark reads thinner.' },
        ];
      }
      const next = otherThan(cur).find(nightOf) || cur;
      return [{ agent: wa, verb: 'theme.switch', target: {}, params: { theme: next, light: 'night' }, reason: 'The nearest theme with a night condition.' }];
    }
    const darkTheme = cur === 'zwischenraum' ? 'mordant' : 'zwischenraum';
    return [
      { agent: wa, verb: 'theme.switch', target: {}, params: { theme: darkTheme, light: 'night' }, reason: 'A dark room and one lit page.' },
      { agent: wa, verb: 'tokens.tune', target: { surface: 'reader' }, params: { warmth: 0.5 }, reason: 'Warmer light for night.' },
    ];
  }

  function betterPlan(a) {
    const wa = wireOf(a);
    const cur = AX.state.theme;
    const size = currentTextSize();
    const otherThan = id => AX.themeOrder.filter(x => x !== id);
    if (a === 'claude') {
      return [
        { agent: wa, verb: 'tokens.tune', target: { surface: 'reader' }, params: { size: Math.min(24, Math.round(size + 1)), leading: 1.66 }, reason: 'Your theme, a larger and looser page.' },
        { agent: wa, verb: 'layout.arrange', target: { region: 'chrome' }, params: { state: 'quiet' }, reason: 'Less furniture while reading.' },
      ];
    }
    if (a === 'codex') {
      const hex2rgb = AX.hand && AX.hand.hex2rgb;
      const ratio = AX.hand && AX.hand.ratio;
      let pick = otherThan(cur)[0] || cur;
      if (hex2rgb && ratio) {
        const themes = AX.themeOrder.map(id => ({ id, r: ratio(hex2rgb(AX.themes[id].swatch.ink), hex2rgb(AX.themes[id].swatch.leaf)) }));
        const best = themes.filter(x => x.r <= 16).sort((x, y) => y.r - x.r)[0];
        if (best) pick = best.id === cur ? otherThan(cur)[0] : best.id;
      }
      return [{ agent: wa, verb: 'theme.switch', target: {}, params: { theme: pick }, reason: `Highest measured body contrast: ${AX.themes[pick].name}.` }];
    }
    const furthest = cur === 'zwischenraum' ? 'proof' : 'zwischenraum';
    return [{ agent: wa, verb: 'theme.switch', target: {}, params: { theme: furthest }, reason: 'A contrasting look from here.' }];
  }

  function planFromPrompt(agent, rawPrompt, surface) {
    const a = AGENT_ALIAS[agent] || 'claude';
    const wa = wireOf(a);
    const cleaned = String(rawPrompt || '').replace(/^@\S*\s*/, '').trim();
    if (!cleaned) return null;
    const q = cleaned.toLowerCase();

    // 1. Explicit refusal tests (so contract rules are enforced and logged visibly)
    if (/\b(hide|remove|drop|strip)\b.*\b(provenance|voice\s*labels?|marks?)\b/.test(q)) {
      return [{ agent: wa, verb: 'layout.arrange', target: { region: 'marks' }, params: { provenance: 'hidden' }, reason: 'Requested hiding provenance marks.' }];
    }
    if (/\b(edit|rewrite|reword|change|alter|fix|tighten)\b.*\b((?:my|your)\s+(words|text|prose|manuscript|notes?|memory|writing)|the\s+manuscript)\b/.test(q)) {
      return [{ agent: wa, verb: 'text.edit', target: { surface }, params: { text: cleaned }, reason: 'Requested editing your words.' }];
    }
    if (/\b(notes?\s+(on|to)\s+(the\s+)?left|move\s+(your\s+|my\s+)?notes?\s+left)\b/.test(q)) {
      return [{ agent: wa, verb: 'layout.arrange', target: { surface: 'reader', region: 'notes' }, params: { place: 'left' }, reason: 'Requested moving your notes to the left.' }];
    }

    // 2. Undo / revert
    if (/^(step\s*back|undo)(\s+one|\s+last|\s+that)?[.!?]*$/.test(q)) {
      return { op: 'stepBack' };
    }
    if (/^(revert(\s+all|\s+everything)?|put\s+it\s+back|as\s+it\s+was|reset(\s+all|\s+everything)?)[.!?]*$/.test(q)) {
      return [{ agent: wa, verb: 'view.revert', target: {}, params: { to: 'all' }, reason: 'Returning the interface to as it was.' }];
    }

    // 3. Surface-specific arrangements
    if (surface === 'graph') {
      if (/\b(switch\s+to|open|show|use)\b/.test(q)) {
        const aliases = { uranographia: 'celestial', celestial: 'celestial', 'cloisonné': 'cloisonne', cloisonne: 'cloisonne', murmuration: 'murmuration', pixelfield: 'pixelfield', planet: 'planet' };
        let targetGid = null;
        for (const [k, id] of Object.entries(aliases)) {
          if (q.includes(k) && AX.GRAPHS[id]) { targetGid = id; break; }
        }
        if (!targetGid) {
          targetGid = Object.keys(AX.GRAPHS).find(id => q.includes(id.toLowerCase()) || (AX.GRAPHS[id].name && q.includes(AX.GRAPHS[id].name.toLowerCase())));
        }
        if (targetGid) {
          return [{ agent: wa, verb: 'layout.arrange', target: { region: 'graph' }, params: { graph: targetGid }, reason: `Switched the Graph to ${AX.GRAPHS[targetGid].name}.` }];
        }
      }
      const G = AX.graphHost, g = G && G.spec();
      if (g && g.embed && G.ready) {
        if (/\b(surprise(\s+me)?|improvise|as\s+you\s+see\s+fit|cooler|fresh|recompose)\b/.test(q)) {
          if (AX.graphLooks && typeof AX.graphLooks.improvise === 'function') {
            const imp = AX.graphLooks.improvise(G.gid, a, G.api && G.api());
            if (imp && Array.isArray(imp.list) && imp.list.length) {
              return [{ agent: wa, verb: 'graph.direct', target: { graph: G.gid }, params: { list: imp.list, lookName: imp.name, improvised: true }, reason: imp.reason || 'Improvised a fresh look.' }];
            }
          }
          const comp = G.compose && G.compose(a);
          if (comp && comp.length) {
            return [{ agent: wa, verb: 'graph.direct', target: { graph: G.gid }, params: { list: comp, lookName: 'Improvised', improvised: true }, reason: (g.reasons && g.reasons[a]) || 'Improvised a fresh look.' }];
          }
        }
        if (AX.graphLooks && typeof AX.graphLooks.matchLook === 'function') {
          const look = AX.graphLooks.matchLook(G.gid, cleaned, a);
          if (look && Array.isArray(look.list) && look.list.length) {
            return [{ agent: wa, verb: 'graph.direct', target: { graph: G.gid }, params: { list: look.list, lookName: look.name }, reason: look.reason || `Set ${g.name} to “${look.name}”.` }];
          }
        }
        if (/\b(for\s+night|night|nocturnal|dusk|dark)\b/.test(q)) {
          if (AX.graphLooks && typeof AX.graphLooks.matchLook === 'function') {
            const nocturnal = AX.graphLooks.matchLook(G.gid, 'night', a) || AX.graphLooks.matchLook(G.gid, 'dusk', a) || AX.graphLooks.matchLook(G.gid, 'lantern', a);
            if (nocturnal && Array.isArray(nocturnal.list) && nocturnal.list.length) {
              return [{ agent: wa, verb: 'graph.direct', target: { graph: G.gid }, params: { list: nocturnal.list, lookName: nocturnal.name }, reason: nocturnal.reason || 'Set a nocturnal look.' }];
            }
          }
          if (AX.graphLooks && typeof AX.graphLooks.improvise === 'function') {
            const imp = AX.graphLooks.improvise(G.gid, a, G.api && G.api());
            if (imp && Array.isArray(imp.list) && imp.list.length) {
              return [{ agent: wa, verb: 'graph.direct', target: { graph: G.gid }, params: { list: imp.list, lookName: imp.name, improvised: true }, reason: imp.reason || 'Improvised for night.' }];
            }
          }
        }
      }
    }

    if (surface === 'library') {
      if (/^(clear(\s+pull|\s+set|\s+filter)?|show\s+all(\s+books)?|all\s+books)[.!?]*$/.test(q)) {
        return [{ agent: wa, verb: 'library.pull', target: { surface: 'library' }, params: { clear: true }, reason: 'Restored the full shelf.' }];
      }
      if (/\b(most\s+marked|by\s+marks?|annotations?|most\s+annotated)\b/.test(q)) {
        return [{ agent: wa, verb: 'library.order', target: { surface: 'library' }, params: { by: 'marked' }, reason: 'Ordered the shelf by most marked.' }];
      }
      if (/\b(by\s+author|author(\s+order)?)\b/.test(q) || /^author[.!?]*$/.test(q)) {
        return [{ agent: wa, verb: 'library.order', target: { surface: 'library' }, params: { by: 'author' }, reason: 'Ordered the shelf by author.' }];
      }
      if (/\b(when\s+acquired|acquired|chronological|by\s+year|by\s+date)\b/.test(q)) {
        return [{ agent: wa, verb: 'library.order', target: { surface: 'library' }, params: { by: 'acquired' }, reason: 'Ordered the shelf by when acquired.' }];
      }
      const pullMatch = cleaned.match(/^(?:what\s+bears\s+on|bears\s+on|what\s+touches|books?\s+(?:that\s+)?touch(?:es|ing)?|touch(?:es|ing)?|books?\s+(?:about|on)|about|pull(?:\s+forward)?|show\s+me(?:\s+books?\s+(?:on|about))?)\s+(.+)$/i);
      if (pullMatch) {
        const topic = pullMatch[1].replace(/[?.!]+$/, '').trim();
        if (topic) {
          return [{ agent: wa, verb: 'library.pull', target: { surface: 'library' }, params: { query: topic }, reason: `Pulled forward books touching ${topic}.` }];
        }
      }
    }

    if (surface === 'reader') {
      if (/\b(make\s+room\s+for\s+(my|your)\s+notes|notes\s+beside|notes\s+inline|bring\s+(my|your)\s+notes|my\s+notes)\b/.test(q)) {
        if (a === 'codex') {
          return [
            { agent: wa, verb: 'layout.arrange', target: { surface: 'reader', region: 'glosses' }, params: { state: 'folded' }, reason: 'Folded agent glosses to make room for your notes.' },
            { agent: wa, verb: 'tokens.tune', target: { surface: 'reader' }, params: { measure: 66 }, reason: '66-character measure, mid-range.' },
          ];
        }
        if (a === 'antigravity') {
          return [
            { agent: wa, verb: 'layout.arrange', target: { surface: 'reader', region: 'notes' }, params: { place: 'inline' }, reason: 'Your notes under each paragraph.' },
            { agent: wa, verb: 'layout.arrange', target: { surface: 'reader', region: 'glosses' }, params: { state: 'folded' }, reason: 'Agent glosses folded to marks.' },
          ];
        }
        return [
          { agent: wa, verb: 'layout.arrange', target: { surface: 'reader', region: 'notes' }, params: { place: 'inline' }, reason: 'Your notes under the paragraphs they answer.' },
          { agent: wa, verb: 'tokens.tune', target: { surface: 'reader' }, params: { measure: 62 }, reason: 'A shorter line, to make room.' },
        ];
      }
      if (/\bhide\s+(the\s+|agent\s+)?glosses?\b/.test(q)) {
        return [{ agent: wa, verb: 'layout.arrange', target: { surface: 'reader', region: 'glosses' }, params: { state: 'hidden' }, reason: 'Requested hiding agent glosses.' }];
      }
      if (/\b(fold|collapse|tuck)\s+(the\s+|agent\s+)?glosses?\b/.test(q)) {
        return [{ agent: wa, verb: 'layout.arrange', target: { surface: 'reader', region: 'glosses' }, params: { state: 'folded' }, reason: 'Folded agent glosses to marks.' }];
      }
      if (/\b(open|show|unfold|expand)\s+(the\s+|agent\s+)?glosses?\b/.test(q)) {
        return [{ agent: wa, verb: 'layout.arrange', target: { surface: 'reader', region: 'glosses' }, params: { state: 'margin' }, reason: 'Opened agent glosses in the left margin.' }];
      }
      if (/\bnotes\s+(in|back\s+to)\s+(the\s+)?margin\b/.test(q)) {
        return [{ agent: wa, verb: 'layout.arrange', target: { surface: 'reader', region: 'notes' }, params: { place: 'margin' }, reason: 'Set your notes back in the right margin.' }];
      }
    }

    if (surface === 'studio') {
      if (/\b(set\s+(the\s+page\s+)?for\s+drafting|for\s+drafting|drafting|set\s+for\s+writing)\b/.test(q) || /^(draft|writing|focus)[.!?]*$/.test(q)) {
        const tune = a === 'codex'
          ? { measure: 66, size: 19, leading: 1.62 }
          : a === 'antigravity'
            ? { measure: 60, size: 21, leading: 1.72 }
            : { measure: 62, size: 20, leading: 1.7 };
        return [
          { agent: wa, verb: 'tokens.tune', target: { surface: 'studio' }, params: tune, reason: 'Tuned measure, size, and leading for drafting.' },
          { agent: wa, verb: 'layout.arrange', target: { region: 'chrome' }, params: { state: 'quiet' }, reason: 'Navigation quiet while drafting.' },
          { agent: wa, verb: 'layout.arrange', target: { surface: 'studio', region: 'chapters' }, params: { state: 'folded' }, reason: 'Chapter list folded to a mark while writing.' },
        ];
      }
      if (/\bhide\s+(the\s+|my\s+|your\s+)?chapters?(\s+list)?\b/.test(q)) {
        return [{ agent: wa, verb: 'layout.arrange', target: { surface: 'studio', region: 'chapters' }, params: { state: 'hidden' }, reason: 'Requested hiding your chapter list.' }];
      }
      if (/\b(fold|close|collapse|tuck)\s+(the\s+|my\s+|your\s+)?chapters?(\s+list)?\b/.test(q)) {
        return [{ agent: wa, verb: 'layout.arrange', target: { surface: 'studio', region: 'chapters' }, params: { state: 'folded' }, reason: 'Folded your chapter list to a mark.' }];
      }
      if (/\b(open|show|unfold|expand)\s+(the\s+|my\s+|your\s+)?chapters?(\s+list)?\b/.test(q)) {
        return [{ agent: wa, verb: 'layout.arrange', target: { surface: 'studio', region: 'chapters' }, params: { state: 'open' }, reason: 'Opened your chapter list in the right margin.' }];
      }
    }

    if (surface === 'human-memory') {
      const hm = {};
      if (/\b(notes\s+in\s+books|book\s+notes|(?:my|your)\s+notes)\b/.test(q)) hm.list = 'notes';
      else if (/\b(journals?|letters?|conversations?|entries)\b/.test(q)) hm.list = 'entries';
      if (/\b(newest|most\s+recent|reverse|latest)\b/.test(q)) hm.order = 'reverse';
      else if (/\b(oldest|chronological)\b/.test(q)) hm.order = 'chronological';
      else if (/\b(by\s+kind|group\s+by\s+kind)\b/.test(q)) hm.order = 'kind';
      else if (/\b(by\s+title|alphabetical)\b/.test(q)) { if (!hm.list) hm.list = 'notes'; hm.order = 'title'; }
      else if (/\b(by\s+count|most\s+notes)\b/.test(q)) { if (!hm.list) hm.list = 'notes'; hm.order = 'count'; }
      if (Object.keys(hm).length) {
        return [{ agent: wa, verb: 'list.arrange', target: { surface: 'human-memory' }, params: hm, reason: 'Arranged Your memory as asked.' }];
      }
    }

    if (surface === 'agent-memory') {
      const am = {};
      if (/\b(by\s+confidence|confidence|strongest)\b/.test(q)) am.order = 'confidence';
      else if (/\b(recent|newest|latest)\b/.test(q)) am.order = 'recent';
      if (/\bresearch\b/.test(q)) am.group = 'research';
      else if (/\b(readings?|interpretations?)\b/.test(q)) am.group = 'interpretations';
      else if (/\b(testing|hypothes[ei]s|claims?)\b/.test(q)) am.group = 'hypotheses';
      else if (/\b(believes|understanding)\b/.test(q)) am.group = 'understanding';
      else if (/\b(show\s+all|all(\s+items)?|default)\b/.test(q)) { am.group = 'all'; am.order = 'default'; }
      if (Object.keys(am).length) {
        return [{ agent: wa, verb: 'list.arrange', target: { surface: 'agent-memory' }, params: am, reason: 'Arranged Agents’ memory as asked.' }];
      }
    }

    if (surface === 'discovery') {
      const dm = {};
      if (/\b(strongest|confidence|strength)\b/.test(q)) dm.order = 'strength';
      else if (/\b(recent|newest|latest)\b/.test(q)) dm.order = 'recent';
      else if (/\bby\s+agent\b/.test(q)) dm.order = 'agent';
      else if (/\bby\s+status\b/.test(q)) dm.order = 'status';
      if (/\bkept\b/.test(q)) dm.group = 'kept';
      else if (/\bcontested\b/.test(q)) dm.group = 'contested';
      else if (/\bdismissed\b/.test(q)) dm.group = 'dismissed';
      else if (/\b(new|unreviewed)\b/.test(q)) dm.group = 'new';
      else if (/\b(show\s+all|all)\b/.test(q)) { dm.group = 'all'; if (!dm.order) dm.order = 'status'; }
      if (Object.keys(dm).length) {
        return [{ agent: wa, verb: 'list.arrange', target: { surface: 'discovery' }, params: dm, reason: 'Arranged Discoveries as asked.' }];
      }
    }

    // 4. Universal appearance arrangements
    if (/\b(for\s+night|night(\s+mode)?|easier\s+on\s+my\s+eyes|tonight|dark(\s+mode|\s+theme)?)\b/.test(q)) {
      return nightPlan(a);
    }
    if (/\b(for\s+day|daylight|day(\s+mode)?|morning)\b/.test(q)) {
      const cur = AX.state.theme;
      const dayOf = id => AX.themes[id] && AX.themes[id].conditions.includes('day');
      const tgt = dayOf(cur) ? cur : (AX.themeOrder.find(dayOf) || cur);
      return [
        { agent: wa, verb: 'theme.switch', target: {}, params: { theme: tgt, light: 'day' }, reason: 'Switched to daylight condition.' },
        { agent: wa, verb: 'layout.arrange', target: { region: 'chrome' }, params: { state: 'normal' }, reason: 'Restored normal navigation.' },
      ];
    }
    if (/\b(quieter(\s+page)?|quiet(\s+chrome|\s+nav|\s+page)?|less\s+chrome|calm(er)?(\s+page)?)\b/.test(q)) {
      const out = [{ agent: wa, verb: 'layout.arrange', target: { region: 'chrome' }, params: { state: 'quiet' }, reason: 'Quieted the navigation.' }];
      if (a === 'claude') out.push({ agent: wa, verb: 'tokens.tune', target: { surface: 'reader' }, params: { leading: 1.68 }, reason: 'Slightly looser line spacing.' });
      return out;
    }
    if (/\b(look\s+better|make\s+(this|it)\s+better)\b/.test(q) || /^better[.!?]*$/.test(q)) {
      return betterPlan(a);
    }
    if (/\b(tiny|12\s*px|10\s*px)\b/.test(q)) {
      return [{ agent: wa, verb: 'tokens.tune', target: { surface: 'reader' }, params: { size: 12 }, reason: 'Requested smaller body text.' }];
    }
    if (/\b(bigger|larger)(\s+text|\s+type|\s+font)?\b/.test(q)) {
      return [{ agent: wa, verb: 'tokens.tune', target: { surface: 'reader' }, params: { size: Math.min(24, Math.round(currentTextSize() + 2)) }, reason: 'Larger reading text.' }];
    }
    if (/\bsmaller(\s+text|\s+type|\s+font)?\b/.test(q)) {
      return [{ agent: wa, verb: 'tokens.tune', target: { surface: 'reader' }, params: { size: 17 }, reason: 'Compact reading text at the 17 px floor.' }];
    }
    if (/\bwider(\s+column|\s+measure|\s+lines?)?\b/.test(q)) {
      return [{ agent: wa, verb: 'tokens.tune', target: { surface: 'reader' }, params: { measure: 70 }, reason: 'Wider 70-character measure.' }];
    }
    if (/\bnarrower(\s+column|\s+measure|\s+lines?)?\b/.test(q)) {
      return [{ agent: wa, verb: 'tokens.tune', target: { surface: 'reader' }, params: { measure: 58 }, reason: 'Narrower 58-character measure.' }];
    }

    return null;
  }

  // ---------- opening the composer ----------
  AX.summon = function (preset) {
    const surface = currentSurface();
    const c = preset || context();
    if (!open && document.activeElement && !document.activeElement.closest('.summon')) {
      prevFocus = document.activeElement;
    }
    AX.closeSummon(true, true);

    let agent = AX.store.get('lastAgent', 'claude');
    if (!AX.AGENTS.includes(agent)) agent = 'claude';

    const input = h('input', { class: 'ask-input', value: '@' + handle(agent) + ' ', 'aria-label': 'Ask an agent' });
    const chooser = h('div', { class: 'ask-agents' });
    let mark = null;
    const isFloating = !c;

    if (c && c.range) {
      try { mark = document.createElement('span'); mark.className = 'asked'; c.range.surroundContents(mark); } catch (e) { mark = null; }
      getSelection().removeAllRanges();
      document.querySelectorAll('.selbar').forEach(b => { b.hidden = true; });
    }

    const sugsList = suggestionsFor(surface).slice(0, 3);
    const sugs = sugsList.length
      ? h('div', { class: 'ask-sugs', role: 'group', 'aria-label': 'Suggestions' },
        ...sugsList.map(s => h('button', {
          type: 'button',
          class: 'ask-sug',
          onclick: () => ask(agent, '@' + handle(agent) + ' ' + s),
        }, s)))
      : null;

    const topLabel = c
      ? 'Ask about “' + (c.quote.split(/\s+/).length > 18 ? AX.lead(c.quote, 14).lead : c.quote) + '”'
      : 'Ask an agent · ' + placeTitle(surface);

    const el = h('div', {
      class: 'summon composer' + (isFloating ? ' summon-bar' : ''),
      'data-agent': agent,
      role: isFloating ? 'dialog' : null,
      'aria-label': isFloating ? 'Ask an agent' : null,
    },
      h('div', { class: 'ask-top' },
        h('div', { class: 'label' }, topLabel),
        h('button', { type: 'button', class: 'ask-close', 'aria-label': 'Close', onclick: () => AX.closeSummon() }, 'Esc ×')),
      chooser,
      input,
      sugs);

    const drawChooser = () => {
      chooser.innerHTML = '';
      AX.AGENTS.forEach(a => chooser.append(h('button', {
        type: 'button',
        class: 'ask-a mk-name' + (a === agent ? ' on' : ''),
        'data-agent': a,
        onmousedown: e => { e.preventDefault(); setAgent(a); },
        onclick: () => setAgent(a),
      }, agentName(a))));
      if (mark) mark.dataset.agent = agent;
      el.dataset.agent = agent;
    };
    const setAgent = a => {
      agent = a;
      input.value = input.value.replace(/^@\w*\s*/, '@' + handle(a) + ' ');
      drawChooser();
      input.focus();
      input.setSelectionRange(input.value.length, input.value.length);
    };
    drawChooser();

    if (isFloating) {
      document.body.append(el);
      open = { el, item: null, P: null, agent, state: 'asking', quote: '', target: null, mark: null, floating: true, surface };
      attachOutside(open);
    } else {
      const P = c.P;
      P.left.append(el);
      const item = { el, anchor: mark || c.block, agent };
      P.items.left.push(item);
      open = { el, item, P, agent, state: 'asking', quote: c.quote, target: c.block && c.block.dataset.block, mark, floating: false, surface };
      AX.layoutMargins(P);
    }

    input.focus();
    input.setSelectionRange(input.value.length, input.value.length);
    input.addEventListener('input', () => {
      const m = input.value.match(/^@(\w+)/);
      if (m) {
        const a = AX.AGENTS.find(x => handle(x).startsWith(m[1].toLowerCase()) && m[1].length >= 2);
        if (a && a !== agent) { agent = a; drawChooser(); }
      }
    });
    input.addEventListener('keydown', e => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); AX.closeSummon(); }
      if (e.key === 'Enter') { e.preventDefault(); ask(agent, input.value); }
    });
  };

  // ---------- one-line result bar after a hand change ----------
  function summarizeApplied(applied, agent) {
    if (!applied.length) return '';
    if (applied.length === 1) return ensurePeriod(applied[0].said);
    const prefix = agentName(agent) + ' ';
    const parts = applied.map((r, i) => {
      let s = r.said || '';
      if (i > 0 && s.startsWith(prefix)) s = s.slice(prefix.length);
      return s;
    });
    return ensurePeriod(parts.join('; '));
  }

  function showChanged(agent, surface, summaryLine, refusals, batchId) {
    AX.closeSummon(true, true);
    const act = h('div', { class: 'ch-act' });
    if (batchId != null) {
      act.append(h('button', {
        type: 'button',
        class: 'ask-undo',
        onclick: () => {
          AX.hand.stepBackBatch(batchId);
          AX.closeSummon(false, true);
        },
      }, 'Step back'));
    }
    act.append(h('button', {
      type: 'button',
      class: 'ask-close',
      'aria-label': 'Close',
      onclick: () => AX.closeSummon(false, true),
    }, 'Esc ×'));

    const el = h('div', { class: 'summon changed summon-bar', 'data-agent': agent, role: 'status', 'aria-live': 'polite' },
      h('div', { class: 'ch-row' },
        h('div', { class: 'ch-line' }, summaryLine),
        act),
      ...(refusals || []).map(r => h('div', { class: 'ch-ref' }, 'Refused: ' + r)));

    document.body.append(el);
    const o = { el, item: null, P: null, agent, state: 'changed', surface, batchId, floating: true };
    open = o;
    attachOutside(o);
    const focusEl = el.querySelector('.ask-undo') || el.querySelector('.ask-close');
    if (focusEl) focusEl.focus({ preventScroll: true });
  }

  // A scripted prose answer: the corpus's own summons where one fits; otherwise composed from the data.
  function compose(agent, quote, target, prompt) {
    const s = A.summons.find(x => x.agent === agent && (x.anchor.ref === target || (target && target.startsWith(x.anchor.ref + '#'))) && quote && x.anchor.quote.slice(0, 30) && (quote.includes(x.anchor.quote.slice(0, 24)) || x.anchor.quote.includes(quote.slice(0, 24))));
    if (s) return { paras: s.response, gloss: s.residue.gloss, memory: s.residue.memory };
    const words = A.wordCount(quote);
    const tid = target ? target.split(/[:#]/)[0] : null;
    const whole = tid ? (A.textOf(tid) || '') : '';
    if (agent === 'codex') {
      const toks = quote.toLowerCase().match(/[a-z’']{5,}/g) || ['white'];
      const key = toks.sort((a, b) => b.length - a.length)[0];
      const n = (whole.toLowerCase().match(new RegExp(key.replace(/[’']/g, '.'), 'g')) || []).length;
      const blockN = target ? (target.split(/[:#]/)[1] || '') : '';
      return { paras: [
        `Counted, not read. The words you selected are ${words} long. Their longest word, “${key}”, occurs ${n} time${n === 1 ? '' : 's'} in ${tid ? A.label(tid) : 'this text'}${blockN ? '; this is block ' + blockN : ''}.`,
        `If you want the distribution, I can list every instance with its paragraph number. I have not interpreted the frequency; whether ${n} is many depends on what you compare it with, and that choice is yours.`,
        `Where I stopped is a choice too: I matched the word form only, not its inflections.` ],
        gloss: `“${key}”: ${n} in ${tid ? A.label(tid) : 'this text'}. Counted on the word form only.`, memory: [] };
    }
    if (agent === 'antigravity') {
      const rs = A.agent('antigravity').memory.research; const pick = rs[(quote.length) % rs.length];
      return { paras: [
        `Sideways, then. “${quote.split(/\s+/).length > 16 ? AX.lead(quote, 12).lead : quote}” put me in mind of something I looked into before: ${pick.question.replace(/\?$/, '')}.`,
        AX.lead(pick.summary, 60).lead,
        `Half of what I bring you does not survive; I keep a list of my misses. Treat this as a direction to look in, not a finding.` ],
        gloss: AX.lead(pick.summary, 28).lead, memory: [pick.id] };
    }
    const us = A.agent('claude').memory.understanding; const pick = us[(quote.length) % us.length];
    return { paras: [
      `What is this passage doing? You selected ${words} words. Before I say what they mean, I would ask what they are doing where they stand: they hold something back, and the sentence makes you wait for it.`,
      `It connects to something I already believe about your reading, and I mark how sure I am: ${AX.lead(pick.text, 46).lead}`,
      `I am less certain this applies to these particular words than to the chapter as a whole. Confidence 0.6. Tell me if I am being clever instead of useful.` ],
      gloss: `Holds its point back and makes the reader wait; connects to “${pick.title}”. 0.6.`, memory: [pick.id] };
  }

  function ask(agent, prompt) {
    if (!open) return;
    const mPrefix = String(prompt || '').match(/^@(\w+)/);
    if (mPrefix) {
      const matched = AX.AGENTS.find(x => handle(x).startsWith(mPrefix[1].toLowerCase()) && mPrefix[1].length >= 2);
      if (matched) agent = matched;
    }
    agent = AGENT_ALIAS[agent] || 'claude';
    AX.store.set('lastAgent', agent);
    const o = open;
    const surface = o.surface || currentSurface();

    // Unless replaying a recorded corpus summons, check if the prompt asks for an arrangement/look change.
    if (!o.replay && !o.replayOf && AX.hand) {
      const plan = planFromPrompt(agent, prompt, surface);
      if (plan) {
        if (plan.op === 'stepBack') {
          const did = AX.hand.stepBack();
          showChanged(agent, surface, did ? 'Stepped back the last agent change.' : 'No agent change to step back.', [], null);
          return;
        }
        const res = AX.hand.direct(plan);
        const applied = res.filter(r => r.status === 'applied' || r.status === 'sent');
        const refused = res.filter(r => r.status === 'refused');
        const refusals = refused.map(r => r.why).filter(Boolean).concat(res.flatMap(r => r.shellRefused || []));
        const isRevert = plan.every(d => d.verb === 'view.revert');
        const isStampedSelf = applied.length > 0 && !refusals.length && !isRevert &&
          plan.every(d => d.verb === 'library.pull' || d.verb === 'library.order' || d.verb === 'list.arrange');
        if (isStampedSelf) {
          AX.closeSummon(false, true);
          if (!AX.hand.anyActive()) AX.toast(summarizeApplied(applied, agent));
          return;
        }
        const line = applied.length
          ? summarizeApplied(applied, agent)
          : (refused.length ? ensurePeriod(refused[0].said) : 'No change applied.');
        const batchId = applied.length && !isRevert ? applied[0].batch : null;
        showChanged(agent, currentSurface(), line, refusals, batchId);
        return;
      }
    }

    // Non-reading place with no matched arrangement: brief 1-line note inside the bar.
    if (o.floating || !o.P) {
      showChanged(agent, surface, 'Try one of the arrangements above, or open a passage in the Reader to ask about the text.', [], null);
      return;
    }

    // Reader / Studio prose question: answer in the left margin in that agent's mark.
    o.agent = agent; o.prompt = prompt; o.state = 'answering';
    const res = compose(agent, o.quote, o.target, prompt);
    o.gloss = res.gloss;
    // Remembered, so Go to (G) can bring you back to it.
    { const r = AX.state.route; const base = r.surface === 'studio' || r.surface === 'reader' ? (r.arg ? '#' + r.surface + '/' + r.arg : '#' + r.surface + '/' + AX.lastText(r.surface)) : r.hash.split('?')[0];
      if (!o.replay) AX.store.set('lastAnswer', { hash: base.split('?')[0], target: o.target, agent, quote: o.quote, prompt, gloss: res.gloss }); }
    const body = h('div', { class: 'ans-body' });
    const el = h('div', { class: 'summon answer mk-agent mk-inferred', 'data-agent': agent },
      h('div', { class: 'who label' }, h('b', { class: 'mk-name' }, agentName(agent)), ' · answering'),
      h('div', { class: 'asked-q mk-you' }, h('span', { class: 'label' }, 'asked '), prompt),
      body, h('div', { class: 'ans-foot label' }, 'writing…'));
    o.el.replaceWith(el); o.el = el; o.item.el = el; o.item.agent = agent;
    if (o.mark) o.mark.dataset.agent = agent;
    const words = res.paras.map(p => p.split(/(\s+)/));
    let pi = 0, wi = 0, cur = null;
    const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches || o.fast;
    const done = () => {
      clearInterval(o.timer); o.state = 'answered';
      const foot = el.querySelector('.ans-foot'); foot.innerHTML = '';
      foot.append(h('button', { class: 'vb', onclick: () => AX.verdictOnSummon('K') }, h('span', { class: 'k' }, 'K'), ' Keep'), ' ',
        h('button', { class: 'vb', onclick: () => AX.verdictOnSummon('C') }, h('span', { class: 'k' }, 'C'), ' Contest'), ' ',
        h('button', { class: 'vb', onclick: () => AX.verdictOnSummon('X') }, h('span', { class: 'k' }, 'X'), ' Dismiss'));
      if (res.memory && res.memory.length) foot.append(h('div', null, 'would write to its memory: ', ...res.memory.map(m => h('a', { href: AX.hrefFor(m) }, m + ' '))));
      AX.layoutMargins(o.P);
    };
    if (reduce) { res.paras.forEach(p => body.append(h('p', { html: md(p) }))); done(); return; }
    o.timer = setInterval(() => {
      for (let n = 0; n < 3; n++) {
        if (pi >= words.length) { done(); return; }
        if (!cur) { cur = h('p'); body.append(cur); }
        cur.textContent += words[pi][wi++];
        if (wi >= words[pi].length) { cur.innerHTML = md(cur.textContent); pi++; wi = 0; cur = null; }
      }
      if (Math.random() < 0.2) AX.layoutMargins(o.P);
    }, 28);
    AX.layoutMargins(o.P);
  }

  AX.verdictOnSummon = function (k) {
    if (!open || open.state === 'asking' || open.state === 'changed') return;
    const o = open;
    if (o.state === 'answering') { o.fast = true; return; }
    if (o.state !== 'answered') return;
    if (k === 'K') {
      const kept = AX.store.get('kept', []); if (!o.replayOf) kept.push({ agent: o.agent, target: o.target, gloss: o.gloss, prompt: o.prompt, date: A.meta.today }); AX.store.set('kept', kept);
      const g = AX.agentGloss(o.agent, { kind: 'kept today', text: o.gloss, foot: 'kept: written to ' + agentName(o.agent) + '’s memory' });
      o.el.replaceWith(g); o.item.el = g; o.state = 'kept'; open = null;
      AX.toast('Kept. The gloss stays in the margin; the long answer goes to ' + agentName(o.agent) + '’s memory.');
      AX.layoutMargins(o.P);
    } else if (k === 'C') {
      const ta = h('input', { class: 'ask-input mk-you', placeholder: 'Your objection — Enter sets it beside the answer' });
      const slot = h('div', { class: 'contest mk-you' }, h('div', { class: 'label' }, 'your objection'), ta);
      o.el.append(slot); ta.focus(); AX.layoutMargins(o.P);
      ta.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); slot.innerHTML = ''; slot.append(h('div', { class: 'label' }, 'your objection, today · both stand'), h('p', null, ta.value || 'No.')); o.state = 'contested'; open = null; AX.layoutMargins(o.P); } e.stopPropagation(); });
    } else if (k === 'X') {
      o.el.classList.add('dismissed'); o.el.querySelector('.ans-foot').textContent = 'dismissed by you · Esc clears it';
      o.state = 'dismissed';
    }
  };

  // #summon: replay a recorded summons from the corpus, live.
  // Back to the last answer: the same words, the same question, answered again in place (no animation).
  AX.showLastAnswer = function () {
    const la = AX.store.get('lastAnswer', null); if (!la) return;
    const go = la.hash + (la.target && la.hash.startsWith('#reader') ? '?at=' + la.target : '');
    if (AX.state.route.hash !== go) AX.go(go);
    setTimeout(() => {
      const P = AX._activePage; if (!P || !P.col) return;
      const block = P.col.querySelector('[data-block="' + la.target + '"]'); if (!block) return;
      if (!la.hash.startsWith('#reader')) block.scrollIntoView({ block: 'center' });
      AX.summon({ P, block, quote: la.quote, range: findRange(block, la.quote, 200) });
      if (open) { open.fast = true; open.replay = true; ask(la.agent, la.prompt); }
    }, 700);
  };
  AX.replaySummon = function (sid, P) {
    const s = A.get(sid); if (!s || !P.col.isConnected) return;
    const blk = P.col.querySelector(`[data-block="${s.anchor.ref}"]`); if (!blk) return;
    const sc = P.page.closest('.scroller');
    sc.scrollTop = blk.getBoundingClientRect().top - sc.getBoundingClientRect().top + sc.scrollTop - 260;
    // select the anchored quote
    const range = findRange(blk, s.anchor.quote);
    const c = { P, range, quote: s.anchor.quote, block: blk };
    AX.store.set('lastAgent', s.agent);
    // The replay re-enacts this summons, so its kept gloss leaves the margin until the answer is kept again.
    const was = P.items.left.find(it => it.summons === sid || (it.el && it.el.dataset.summons === sid));
    if (was) { was.el.remove(); P.items.left.splice(P.items.left.indexOf(was), 1); }
    AX.summon(c);
    open.replayOf = sid;
    const input = open.el.querySelector('input'); input.value = s.prompt;
    setTimeout(() => ask(s.agent, s.prompt), 600);
  };
  function findRange(root, quote, max = 60) {
    const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT); let acc = '', nodes = [];
    while (w.nextNode()) {
      const p = w.currentNode.parentElement;
      if (p && p.closest && p.closest('.pn')) continue;
      nodes.push([w.currentNode, acc.length]); acc += w.currentNode.data;
    }
    const i = acc.indexOf(quote.slice(0, max)); if (i < 0) return null;
    const j = i + Math.min(quote.length, max);
    const r = document.createRange();
    const at = pos => { for (let k = nodes.length - 1; k >= 0; k--) if (nodes[k][1] <= pos) return [nodes[k][0], pos - nodes[k][1]]; };
    try { r.setStart(...at(i)); r.setEnd(...at(j)); } catch (e) { return null; }
    if (r.startContainer !== r.endContainer) return null; // keep surroundContents safe
    return r;
  }
})();
