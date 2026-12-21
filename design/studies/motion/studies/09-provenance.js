// 09 — Whose words? Holding a key sorts a mixed page by provenance, then focuses each voice in turn.
import { el, rectIn, put, op, fonts, INK, clamp, lerp } from '../lib/kit.js';

const T = { down: 700, sep: 760, sepDur: 720, focus: [2000, 3000, 3900, 4700, 5500], fDur: 380, up: 6500, upDur: 460, end: 8600 };
const COL = { x: 560, w: 540 };
const NOTES = [
  { who: 'human', ref: 'a-017', q: 'a dumb blankness, full of meaning', text: null, date: '23 Jan 2011', mark: 'hl' },
  { who: 'human', ref: 'a-019', q: 'the visible absence of colour; and at the same time the concrete of all colours', date: '11 Nov 2012', mark: 'ul' },
  { who: 'human', ref: 'a-020', q: 'like wilful travellers in Lapland, who refuse to wear coloured and colouring glasses upon their eyes', date: '21 Mar 2019', mark: 'ul' },
  { who: 'human', ref: 'a-018', q: 'a dumb blankness, full of meaning', date: '14 Feb 2021', mark: null },
  { who: 'claude', ref: 'cl-i-02', q: 'dumb blankness', text: 'Dumb is mute, not stupid. The blankness has something to say and no means of saying it.', date: 'interpretation · 0.7' },
  { who: 'codex', ref: 'cx-u-04', q: 'colourless', text: '“colourless” here, “colorless” eighteen lines on: both are the edition’s own. Two of her 13 inexact quotations are this.', date: 'understanding · cx-u-04' },
  { who: 'antigravity', ref: 'ag-i-01', q: 'natural philosophers', text: 'Locke’s secondary qualities by way of Newton’s Opticks: colour as a product of light and eye, not a property of the tulip.', date: 'interpretation · 0.7' },
];
const ORDER = ['book', 'human', 'claude', 'codex', 'antigravity'];

export default {
  id: 'provenance', n: '09', title: 'Whose words?',
  question: 'How can a mixed page show, at a keystroke, which words belong to the book, to Ines and to each agent?',
  answer: 'Holding Alt leaves the book’s text where it is and sorts everything else by its owner. Her highlights lift off the text into her column as quoted lemmas. Each agent’s glosses gather under its own name. A tap then pulls one voice into focus while the others drop back in depth and blur. Letting go recombines the page faster than it came apart.',
  ground: 'paper', duration: T.end, poster: 3300,
  frames: [500, 1350, 1900, 2500, 3300, 4300, 6750, 8300],
  phases: [{ at: 0, name: 'mixed' }, { at: T.down, name: 'Alt held' }, { at: T.focus[0], name: 'book' }, { at: T.focus[1], name: 'Ines' }, { at: T.focus[2], name: 'Claude' }, { at: T.focus[3], name: 'Codex' }, { at: T.focus[4], name: 'Antigravity' }, { at: T.up, name: 'released' }],
  spec: [
    { name: 'Notes travel to their owners', at: T.sep, dur: T.sepDur, ease: 'settle', stagger: { each: 60, count: 7 }, note: 'agents re-sort in the right margin (FLIP); hers never cross the text: they leave rightward and arrive in her column, a dissolve with direction' },
    { name: 'Her marks lift off the text', at: T.sep, dur: 420, ease: 'breath', voice: 'human', note: 'highlight and underlines fade from the text as they reappear as lemmas in her column' },
    { name: 'Column heads', at: T.sep + 300, dur: 400, ease: 'breath' },
    { name: 'Focus: one voice forward', at: T.focus[0], dur: T.fDur, ease: 'breath', stagger: { each: 900, count: 5 }, note: 'focused 100% and sharp; the rest 22% and blur 1.6 px (the Talmud Project’s focal depth)' },
    { name: 'Release: recombine', at: T.up, dur: T.upDur, ease: 'settle', note: '460 ms against 720: coming apart is the event; coming back is housekeeping' },
  ],
  css: `
  [data-study=provenance] .bk { position:absolute; left:${COL.x}px; top:120px; width:${COL.w}px; font:400 18.5px/1.62 "Literata"; color:#2b2823; font-variant-numeric:oldstyle-nums; }
  [data-study=provenance] .bk .m { transition:none; }
  [data-study=provenance] .bk .hl { background:rgba(154,59,31,.14); }
  [data-study=provenance] .bk .ul { box-shadow: inset 0 -1.5px 0 rgba(154,59,31,.7); }
  [data-study=provenance] .bk .ag { box-shadow: inset 0 -1px 0 currentColor; }
  [data-study=provenance] .rh { position:absolute; left:${COL.x}px; top:70px; width:${COL.w}px; font:400 14px "EB Garamond"; letter-spacing:.1em; font-variant-caps:all-small-caps; color:#7a7265; }
  [data-study=provenance] .n { position:absolute; left:0; top:0; width:330px; will-change:transform,opacity,filter; }
  [data-study=provenance] .n small { display:block; font:400 9.5px "Departure Mono"; letter-spacing:.08em; text-transform:uppercase; margin-bottom:3px; opacity:.75; font-style:normal; }
  [data-study=provenance] .n.human { font:italic 400 16.5px/1.32 "Alegreya"; color:${INK.human}; }
  [data-study=provenance] .n.human .lem { font:400 14.5px/1.4 "Literata"; color:#5c554b; font-style:normal; }
  [data-study=provenance] .n.claude { font:italic 400 15px/1.42 "Source Serif 4"; color:${INK.claude}; }
  [data-study=provenance] .n.codex { font:400 12.5px/1.5 "IBM Plex Mono"; color:${INK.codex}; }
  [data-study=provenance] .n.antigravity { font:400 14.5px/1.4 "Bricolage Grotesque"; color:${INK.antigravity}; }
  [data-study=provenance] .head { position:absolute; font:400 11px "Departure Mono"; letter-spacing:.16em; text-transform:uppercase; padding-bottom:6px; border-bottom:1px solid currentColor; width:330px; }
  [data-study=provenance] .key { position:absolute; left:740px; top:920px; display:flex; gap:12px; align-items:center; font:400 10.5px "Departure Mono"; letter-spacing:.1em; color:#958c7d; text-transform:uppercase; }
  [data-study=provenance] .key kbd { font:400 12px "Departure Mono"; color:#2b2823; border:1px solid #b9ae9b; border-bottom-width:3px; padding:4px 9px 3px; border-radius:2px; background:#f3ede1; }
  `,
  async mount(stage, ctx) {
    await fonts(['400 18.5px Literata', '400 14.5px Literata', 'italic 400 16.5px Alegreya', 'italic 400 15px "Source Serif 4"', '400 12.5px "IBM Plex Mono"', '400 14.5px "Bricolage Grotesque"', '400 10px "Departure Mono"', '400 14px "EB Garamond"']);
    const A = ctx.A;
    el(stage, 'div', 'rh', 'Moby-Dick · xlii · The Whiteness of the Whale · ¶26');
    const full = A.get('t-moby-dick-42:26').text;
    const cut = full.indexOf('upon their eyes') + 'upon their eyes'.length;
    let txt = full.slice(0, cut + 1);
    // mark the spans (non-overlapping wrapping, longest first where they nest)
    const spans = [];
    NOTES.forEach((n, i) => { const s = txt.indexOf(n.q); n.s = s; n.e = s + n.q.length; });
    // build html: book text with mark spans
    const cuts = new Set([0, txt.length]); NOTES.forEach((n) => { cuts.add(n.s); cuts.add(n.e); });
    const pts = [...cuts].sort((a, b) => a - b);
    let html = '';
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i], b = pts[i + 1]; const seg = txt.slice(a, b);
      const cover = NOTES.filter((n) => n.s <= a && n.e >= b);
      const cls = cover.map((n) => (n.who === 'human' ? n.mark : 'ag-' + n.who)).filter(Boolean);
      html += cls.length ? `<span class="m ${cls.join(' ')}" data-i="${cover.map((n) => NOTES.indexOf(n)).join(',')}">${seg}</span>` : seg;
    }
    const bk = el(stage, 'div', 'bk'); bk.innerHTML = html;
    bk.querySelectorAll('.ag-claude').forEach((e) => { e.classList.add('ag'); e.style.color = 'inherit'; e.style.boxShadow = `inset 0 -1px 0 ${INK.claude}`; });
    bk.querySelectorAll('.ag-codex').forEach((e) => { e.classList.add('ag'); e.style.boxShadow = `inset 0 -1px 0 ${INK.codex}`; });
    bk.querySelectorAll('.ag-antigravity').forEach((e) => { e.classList.add('ag'); e.style.boxShadow = `inset 0 -1px 0 ${INK.antigravity}`; });
    const marks = [...bk.querySelectorAll('.hl, .ul')];
    const agMarks = [...bk.querySelectorAll('.ag')];
    // note elements
    const notes = NOTES.map((n, i) => {
      const e = el(stage, 'div', 'n ' + n.who);
      const a = A.get(n.ref);
      if (n.who === 'human') {
        const body = a.note ? a.note : '';
        e.innerHTML = `<small>${n.date} · ${a.kind}</small>${body || '<span class="lem">“' + n.q + '”</span>'}`;
        e.dataset.lem = `<small>${n.date} · ${a.kind}</small><span class="lem">“${n.q.length > 56 ? n.q.slice(0, n.q.lastIndexOf(' ', 50)) + ' …' : n.q}”</span>${body ? '<br>' + body : ''}`;
      } else e.innerHTML = `<small>${n.date}</small>${n.text}`;
      const anc = bk.querySelector(`[data-i*="${i}"]`);
      const ar = rectIn(anc, stage);
      return { n, e, ay: ar.y, i };
    });
    // mixed positions: right margin, near the anchor, pushed down to avoid overlap
    let y = 0; const mixed = [...notes].sort((a, b) => a.ay - b.ay || a.i - b.i);
    mixed.forEach((o) => { o.mx = 1150; o.my = Math.max(o.ay - 2, y); y = o.my + o.e.offsetHeight + 14; });
    // separated: hers left, with the lemma; agents right, under their names
    const heads = {};
    const hx = { human: 120, claude: 1150, codex: 1150, antigravity: 1150 };
    const hy = { human: 150 };
    heads.human = el(stage, 'div', 'head', 'Ines Varley', { color: INK.human, left: '120px', top: '120px' });
    // measure lemma heights
    notes.filter((o) => o.n.who === 'human').forEach((o) => { const tmp = el(stage, 'div', 'n human'); tmp.innerHTML = o.e.dataset.lem; o.lh = tmp.offsetHeight; tmp.remove(); });
    let yy = 150; notes.filter((o) => o.n.who === 'human').forEach((o) => { o.sx = 120; o.sy = yy; yy += o.lh + 18; });
    yy = 120;
    ['claude', 'codex', 'antigravity'].forEach((w) => {
      heads[w] = el(stage, 'div', 'head', A.meta.provenance[w].label, { color: INK[w], left: '1150px', top: yy + 'px' });
      yy += 30;
      notes.filter((o) => o.n.who === w).forEach((o) => { o.sx = 1150; o.sy = yy; yy += o.e.offsetHeight + 34; });
    });
    const key = el(stage, 'div', 'key'); key.innerHTML = '<kbd>Alt</kbd><span>held — whose words?</span>';
    const kbd = key.firstChild;
    const P = ctx.p, O = ctx.o;
    return {
      render(t) {
        const held = t >= T.down && t < T.up;
        kbd.style.transform = held ? 'translateY(2px)' : 'none'; kbd.style.borderBottomWidth = held ? '1px' : '3px';
        kbd.style.background = held ? '#e6dece' : '#f3ede1';
        const back = P(t, T.up, T.upDur, 'settle');
        // focus weights per provenance
        const fw = {};
        ORDER.forEach((w) => (fw[w] = 1));
        if (t >= T.focus[0]) {
          ORDER.forEach((w, i) => {
            let f = 0;
            T.focus.forEach((ft, j) => { const k = O(t, ft, T.fDur) * (j < T.focus.length - 1 ? 1 - O(t, T.focus[j + 1], T.fDur) : 1); if (ORDER[j] === w) f += k; });
            fw[w] = lerp(lerp(0.22, 1, f), 1, O(t, T.up, T.upDur * 0.6));
          });
        }
        const blur = (w) => (ctx.reduced ? 0 : (1 - fw[w]) / 0.78 * 1.6);
        op(bk, fw.book); bk.style.filter = blur('book') > 0.05 ? `blur(${blur('book').toFixed(2)}px)` : 'none';
        // her marks lift from the text while sorted, return when her voice is in focus or on release
        const lift = O(t, T.sep, 420) * (1 - O(t, T.up, T.upDur));
        marks.forEach((m) => { m.style.background = m.classList.contains('hl') ? `rgba(154,59,31,${(0.14 * (1 - lift * 0.85)).toFixed(3)})` : ''; m.style.boxShadow = m.classList.contains('ul') ? `inset 0 -1.5px 0 rgba(154,59,31,${(0.7 * (1 - lift * 0.85)).toFixed(3)})` : ''; });
        agMarks.forEach((m) => (m.style.opacity = '1'));
        notes.forEach((o, i) => {
          const k = P(t, T.sep + i * 60, T.sepDur, 'settle') * (1 - back);
          let x = lerp(o.mx, o.sx, k), y = lerp(o.my, o.sy, k), a = 1;
          if (o.n.who === 'human') {
            // never drag a note across the text being read: leave rightward-out, arrive leftward-in
            const out = clamp(k * 2), inn = clamp(k * 2 - 1);
            if (k < 0.5) { x = o.mx + 26 * out; y = o.my; a = 1 - out; } else { x = o.sx - 26 * (1 - inn); y = o.sy; a = inn; }
          }
          put(o.e, x, y, 1, fw[o.n.who] * a);
          const b = blur(o.n.who); o.e.style.filter = b > 0.05 ? `blur(${b.toFixed(2)}px)` : 'none';
          if (o.n.who === 'human') { const want = k > 0.5 ? 'lem' : 'note'; if (o.e._s !== want) { o.e._s = want; if (want === 'lem') { o.e._n = o.e._n || o.e.innerHTML; o.e.innerHTML = o.e.dataset.lem; } else if (o.e._n) o.e.innerHTML = o.e._n; } }
        });
        Object.entries(heads).forEach(([w, h]) => { op(h, O(t, T.sep + 300, 400) * (1 - O(t, T.up, 260)) * fw[w]); });
      },
    };
  },
};
