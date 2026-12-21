// C. The provenance lab — one mixed page, nine ways of saying whose words these are,
// tested under greyscale and colour-vision-deficiency filters with a one-second glance test.
import { A, lab, h, esc, md, fmt, sigil, chapterNotes, segment, renderSegments, $, $$, WHO, seeded, choice } from '../lab.js';

const { notes } = chapterNotes();
const BLOCK = 't-moby-dick-42:26';
const TEXT = A.textOf(BLOCK);
const NOTES = notes.filter((n) => n.target === BLOCK && (n.who !== 'human' || n.full));
// the book's own sentences can also be asked about
const BOOKQ = ['the palsied universe lies before us a leper', 'And of all these things the Albino whale was the symbol.', 'the heartless voids and immensities of the universe'];
const ANSWERS = ['book', 'human', 'claude', 'codex', 'antigravity'];
const FILTERS = [
  { id: 'none', label: 'normal vision' },
  { id: 'grey', label: 'greyscale' },
  { id: 'protan', label: 'protan' },
  { id: 'deutan', label: 'deutan' },
  { id: 'tritan', label: 'tritan' },
];
const KEY = 'alx-glance-v1';
const loadScores = () => { try { return JSON.parse(sessionStorage.getItem(KEY)) || {}; } catch { return {}; } };
const saveScores = (s) => sessionStorage.setItem(KEY, JSON.stringify(s));

// Machado, Oliveira & Fernandes (2009), severity 1.0, applied in linearRGB (the SVG filter default)
const MATRIX = {
  protan: '0.152286 1.052583 -0.204868 0 0  0.114503 0.786281 0.099216 0 0  -0.003882 -0.048116 1.051998 0 0  0 0 0 1 0',
  deutan: '0.367322 0.860646 -0.227968 0 0  0.280085 0.672501 0.047413 0 0  -0.011820 0.042940 0.968881 0 0  0 0 0 1 0',
  tritan: '1.255528 -0.076749 -0.178779 0 0  -0.078411 0.930809 0.147602 0 0  0.004733 0.691367 0.303900 0 0  0 0 0 1 0',
};

const SYSTEMS = [
  { id: 'control', title: 'Control: none', carries: 'Nothing but the words themselves (and the signature, if you turn it on). The chance score is one in five.' },
  { id: 'typeface', title: 'By typeface', carries: 'A face per voice: the book in Source Serif; Ines in Alegreya italic; Claude in Plex Sans; Codex in Plex Mono; Antigravity in Bodoni. One ink.' },
  { id: 'ink', title: 'By ink', carries: 'One face; four inks after the Wuxing polychrome editions: her vermilion, Claude’s lapis, Codex’s verdigris, Antigravity’s violet.' },
  { id: 'position', title: 'By position', carries: 'One face, one ink. Place is identity: her notes above the text (the eyebrow), Claude left, Codex right, Antigravity beneath.' },
  { id: 'texture', title: 'By texture', carries: 'One face, one ink. Each voice prints over its own screen: her hatching, Claude’s dots, Codex’s ruled lines, Antigravity’s waves.' },
  { id: 'process', title: 'By printing process', carries: 'Relief for the book; graphite for her; white-line (reversed) for Claude; bitten outline for Codex; blind emboss for Antigravity.' },
  { id: 'notation', title: 'By line & notation', carries: 'One face, one ink. Rule styles and a lead mark: hers solid —, Claude dotted ◦, Codex double #, Antigravity wavy ~.' },
  { id: 'resolution', title: 'By resolution', carries: 'Machine words are rasterised: Claude in Redaction 10, Codex in Redaction 35, Antigravity in Redaction 70. Hers and the book’s are smooth.' },
  { id: 'rhythm', title: 'By rhythm', carries: 'Measure and leading as voice: hers a narrow, tight, ragged column; Claude long-leaded; Codex justified and dense; Antigravity spaced and hung.' },
];

function page(sys, sigs) {
  const ranges = NOTES.map((n) => ({ id: n.id, start: n.start, end: n.end }));
  BOOKQ.forEach((q, i) => { const s = TEXT.indexOf(q); ranges.push({ id: 'bq' + i, start: s, end: s + q.length }); });
  const byId = new Map(NOTES.map((n) => [n.id, n]));
  const body = segment(TEXT, ranges).map((sg) => {
    const t = esc(sg.text);
    const ns = sg.ids.filter((i) => byId.has(i));
    const bq = sg.ids.find((i) => i.startsWith('bq'));
    let html = t;
    if (ns.length) { const w = byId.get(ns[0]).who; html = `<span class="pa a-${w}" data-ids="${ns.join(' ')}">${t}</span>`; }
    if (bq) html = `<span class="bq" data-q="${bq}">${html}</span>`;
    return html;
  }).join('');
  const sig = (n) => (sigs ? `<span class="psig">— ${esc(WHO[n.who].short)}</span>` : '');
  const note = (n, i) => `<div class="pn-note v-${n.who}" data-q="${n.id}" data-who="${n.who}"><span class="lead"></span><span class="nt">${md(n.short || n.full)}</span>${sig(n)}</div>`;
  const book = `<div class="pv-book v-book"><div class="folio">Moby-Dick · chapter 42 · ¶26</div><p class="bk">${body}</p></div>`;
  if (sys === 'position') {
    const z = (who) => NOTES.filter((n) => n.who === who).map(note).join('');
    return `<div class="pv-pos"><div class="z-top">${z('human')}</div><div class="z-left">${z('claude')}</div>${book}<div class="z-right">${z('codex')}</div><div class="z-bot">${z('antigravity')}</div></div>`;
  }
  return `<div class="pv-std">${book}<div class="pv-notes">${NOTES.map(note).join('')}</div></div>`;
}

function mount(sysId) {
  return (ctx) => {
    const S = SYSTEMS.find((s) => s.id === sysId);
    ctx.el.innerHTML = `<svg width="0" height="0" style="position:absolute" aria-hidden="true">
      ${Object.entries(MATRIX).map(([k, m]) => `<filter id="cvd-${k}"><feColorMatrix type="matrix" values="${m}"/></filter>`).join('')}
      <filter id="cvd-grey"><feColorMatrix type="saturate" values="0"/></filter></svg>
      <div class="pv-wrap"><div class="pv-stage"><div class="pv-page sys-${sysId}"></div><div class="shutter" hidden></div></div>
      <aside class="pv-panel">
        <div class="sc faint">This system</div><p class="carries">${esc(S.carries)}</p>
        <div class="legend-row"></div>
        <div class="sc faint" style="margin-top:18px">The glance test</div>
        <p class="small">Press <kbd>G</kbd>. The page shows for one second with one passage outlined; then it is covered and you say who wrote the outlined words (<kbd>1</kbd>–<kbd>5</kbd>). Score is kept per system and per filter for this session.</p>
        <p><button class="verb" data-g>take a glance</button> · <button class="verb" data-reset>clear scores</button></p>
        <div class="last small"></div>
        <table class="score"><thead><tr><th></th>${FILTERS.map((f) => `<th title="${f.label}">${({ none: 'norm.', grey: 'grey', protan: 'pro.', deutan: 'deu.', tritan: 'tri.' })[f.id] || f.id}</th>`).join('')}</tr></thead><tbody></tbody></table>
      </aside></div>`;
    const pg = $('.pv-page', ctx.el), shut = $('.shutter', ctx.el), stage = $('.pv-stage', ctx.el);
    const legend = $('.legend-row', ctx.el);
    const draw = () => {
      pg.innerHTML = page(sysId, ctx.state.sigs);
      pg.style.filter = ctx.state.filter === 'none' ? '' : `url(#cvd-${ctx.state.filter})`;
      legend.innerHTML = ANSWERS.map((w, i) => `<div class="lg-i v-${w}"><span class="k">${i + 1}</span> <span class="lg-s sys-${sysId}"><span class="pn-note v-${w}"><span class="lead"></span><span class="nt">${w === 'book' ? 'the book' : esc(WHO[w].short)}</span></span></span></div>`).join('');
      legend.style.filter = pg.style.filter;
      table();
    };
    function table() {
      const sc = loadScores();
      $('.score tbody', ctx.el).innerHTML = SYSTEMS.map((s) => `<tr class="${s.id === sysId ? 'cur' : ''}"><td>${esc(s.title.replace(/^By /, '').replace('Control: none', 'control'))}</td>${FILTERS.map((f) => {
        const c = sc[s.id + '|' + f.id]; if (!c) return '<td class="faint">·</td>';
        const r = c.ok / c.n; return `<td class="${r >= .8 ? 'hi' : r < .5 ? 'lo' : ''}" title="${c.ok} of ${c.n} · mean ${Math.round(c.ms / c.n)} ms">${c.ok}/${c.n}</td>`;
      }).join('')}</tr>`).join('');
    }
    draw();
    ctx.onState((k) => { if (k === 'filter' || k === 'sigs') draw(); });
    // the glance
    const rnd = seeded(Date.now() % 9973);
    let phase = 'idle', target = null, t0 = 0;
    function glance() {
      if (phase !== 'idle') return;
      const pool = [...NOTES.map((n) => ({ q: n.id, who: n.who })), ...BOOKQ.map((_, i) => ({ q: 'bq' + i, who: 'book' }))];
      target = pool[Math.floor(rnd() * pool.length)];
      $$('.outlined', pg).forEach((x) => x.classList.remove('outlined'));
      const el = $(`[data-q="${target.q}"]`, pg); el.classList.add('outlined');
      shut.hidden = true; phase = 'show';
      $('.last', ctx.el).textContent = 'Look…';
      ctx.timeout(() => {
        shut.hidden = false; phase = 'ask'; t0 = performance.now();
        shut.innerHTML = `<div class="ask"><p>Who wrote the outlined words?</p><p class="opts">${ANSWERS.map((w, i) => `<button class="verb" data-a="${w}"><span class="k">${i + 1}</span> ${w === 'book' ? 'the book' : esc(WHO[w].short)}</button>`).join(' ')}</p></div>`;
      }, 1000);
    }
    function answer(w) {
      if (phase !== 'ask') return;
      const ms = performance.now() - t0, ok = w === target.who;
      const sc = loadScores(); const k = sysId + '|' + ctx.state.filter;
      sc[k] = sc[k] || { ok: 0, n: 0, ms: 0 }; sc[k].n++; sc[k].ok += ok ? 1 : 0; sc[k].ms += ms; saveScores(sc);
      shut.hidden = true; phase = 'idle';
      $('.last', ctx.el).innerHTML = ok ? `Right: <b>${target.who === 'book' ? 'the book' : WHO[target.who].short}</b> (${Math.round(ms)} ms).` : `No — it was <b>${target.who === 'book' ? 'the book' : WHO[target.who].short}</b>; you said ${w === 'book' ? 'the book' : WHO[w].short}.`;
      table();
    }
    ctx.listen(ctx.el, 'click', (e) => {
      if (e.target.closest('[data-g]')) glance();
      if (e.target.closest('[data-reset]')) { sessionStorage.removeItem(KEY); table(); }
      const a = e.target.closest('[data-a]'); if (a) answer(a.dataset.a);
    });
    ctx.keys((e, ed) => {
      if (ed) return;
      if (e.key === 'g') { e.preventDefault(); glance(); }
      if (/^[1-5]$/.test(e.key) && phase === 'ask') { e.preventDefault(); answer(ANSWERS[+e.key - 1]); }
    });
    ctx.status(`${S.title}. Filters change what the eye receives, not what the page is.`);
  };
}

const VERDICT = {
  control: { good: 'The honest baseline: without a system, provenance is a reading task.', bad: 'Every glance is a guess; with signatures on it becomes a slow reading task.',
    strengths: 'Calm; nothing to learn.', weaknesses: 'Chance-level at a glance (≈ 1 in 5).', best: 'Measuring the others.', breaks: 'Always.' },
  typeface: { good: 'Massin’s principle: a voice is a letterform. Survives greyscale and every colour deficiency.', bad: 'Five faces on one page is loud; the agents’ faces read as “interface” and the hand-ish italic as decoration.',
    strengths: 'Colour-independent; works in print; distinguishes all five voices.', weaknesses: 'Typographic noise; faces must be learned; bad faces tire (Bodoni at 15px).', best: 'Glosses and margins where each voice is short.', breaks: 'In long agent answers — reading Plex Mono for 250 words is a cost.' },
  ink: { good: 'The fastest system at normal vision: colour is read pre-attentively.', bad: 'Protan and deutan collapse her vermilion toward Codex’s verdigris; greyscale leaves lightness only.',
    strengths: 'Fast; quiet; one face for everything.', weaknesses: 'Fails for ~8% of men in its pure form; night inks need retuning.', best: 'As the first of two redundant channels.', breaks: 'Under red–green deficiency, in greyscale print, on a bad projector.' },
  position: { good: 'Place is identity: once learned, provenance is known before a word is read, in any colour, at any size.', bad: 'Requires a fixed spatial grammar for every surface and eats width.',
    strengths: 'Perfect under every filter; scales to short and long notes.', weaknesses: 'Notes are far from anchors; empty zones look broken.', best: 'The Reader margin (ring or eyebrow) and the Discovery triptych.', breaks: 'When a note must appear next to its anchor (inline) or in a list out of context.' },
  texture: { good: 'Survives greyscale; a screen reads at a glance like a material.', bad: 'Texture behind words costs legibility; patterns shimmer at screen resolution.',
    strengths: 'Colour-free and distinct; can live in a thin rule instead of behind text.', weaknesses: 'Moiré; looks like a data chart; four patterns is about the limit.', best: 'Small markers (a rule, a seal, a node in the graph).', breaks: 'Behind body text — banned by the reading-comfort rule.' },
  process: { good: 'The most expressive: a printing process makes each voice a different kind of thing, not a different colour of the same thing.', bad: 'Reversed and embossed text is harder to read; blind emboss nearly vanishes.',
    strengths: 'Colour-free; strong book/human/machine split (relief / graphite / reversed).', weaknesses: 'Agents among themselves are hard to tell; legibility drops.', best: 'Short quoted fragments, seals, the “rubbing” of a quotation.', breaks: 'For any agent text longer than a line.' },
  notation: { good: 'Cheap and robust: a rule style and a lead mark carry who in any colour.', bad: 'Small marks need a legend and a glance at the margin edge, not the words.',
    strengths: 'Colour-free, quiet, compatible with every layout; underline styles also mark anchors in the text.', weaknesses: 'Dotted vs dashed is subtle at a glance; wavy reads as an error.', best: 'As the redundant second channel under ink.', breaks: 'In dense passages where underlines stack.' },
  resolution: { good: 'Says “machine” instantly and honestly: the words of a model are visibly rendered, not written.', bad: 'Telling the three agents apart by grade is nearly impossible, and coarse grades are tiring.',
    strengths: 'Book and human vs agent is unmistakable in any filter.', weaknesses: 'Agent-vs-agent fails; low grades degrade reading.', best: 'Marking agent text as agent text (one grade for all agents) plus another channel for which agent.', breaks: 'As the only channel.' },
  rhythm: { good: 'Provenance as cadence: a voice is a measure and a leading, like a part in a score.', bad: 'Only readable in blocks of several lines; one-line notes have no rhythm.',
    strengths: 'Colour-free and typographically calm (one face).', weaknesses: 'Short notes are indistinguishable; justified text needs hyphenation.', best: 'Long agent answers and dossiers, combined with position.', breaks: 'For marginal notes of a line or two.' },
};

lab({
  letter: 'C', id: 'provenance', title: 'The provenance lab',
  question: 'The most important distinction in the product: whose words are these — the book’s, hers, or an agent’s, and which agent? One page (¶26, five of her notes, three agent glosses), nine provenance systems, each tested in greyscale and under simulated colour-vision deficiency, with a one-second glance test that keeps score.',
  state: { filter: 'none', sigs: false },
  bar(bar, s) {
    const setF = choice(bar, 'See it as', FILTERS.map((f) => ({ value: f.id, label: f.label })), s.state.filter, (v) => s.set('filter', v));
    const g = h(`<span class="grp"><span class="lbl">Signatures</span><button class="verb" data-sig>off</button></span>`); bar.appendChild(g);
    const b = $('[data-sig]', g); b.addEventListener('click', () => { s.set('sigs', !s.state.sigs); b.textContent = s.state.sigs ? 'on' : 'off'; b.setAttribute('aria-pressed', s.state.sigs); });
    bar.appendChild(h(`<span class="grp hint"><kbd>G</kbd> glance · <kbd>1</kbd>–<kbd>5</kbd> answer · <kbd>V</kbd> cycles the filter</span>`));
    window.addEventListener('keydown', (e) => {
      if (e.altKey || e.ctrlKey || e.metaKey || /^(INPUT|TEXTAREA)$/.test(document.activeElement?.tagName)) return;
      if (e.key === 'v') { const i = FILTERS.findIndex((f) => f.id === s.state.filter); const n = FILTERS[(i + 1) % FILTERS.length].id; s.set('filter', n); setF(n); }
    });
  },
  verdictNote: 'Signatures are off by default, because a signature is words and this lab tests what carries provenance before words are read. The score table is yours: take ten glances per system per filter before trusting it. How each system fares under the five filters, as I read the renders, is set down in the README.',
  variants: SYSTEMS.map((s) => ({ id: s.id, title: s.title, mount: mount(s.id), ...VERDICT[s.id] })),
});


