// Calling a light: an agent summoned to a place answers there, on a plate of its own process.
// The plate develops (coarse → fine, 12 fps) while the agent is working; resolution is progress.
// The answer is laid out invisibly first and revealed word by word, so nothing reflows.
import { VOICES, voiceInk, voiceIso, voiceFull } from './tokens.js';
import { quantise, AGENT_PROCESS, sigil } from './process.js';
import { mix, oklch } from './color.js';
import { state } from './app.js';

const A = window.ALEXANDRIA;
export const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
export const md = s => esc(s).replace(/\*([^*]+)\*/g, '<em>$1</em>');
const fmt = iso => A.formatDate(iso);

// ── responses ──────────────────────────────────────────────
export function findRecorded(agent, ref) {
  return A.summons.find(s => s.agent === agent && s.anchor.ref === ref) || null;
}
export function composeResponse(agent, { ref, quote, textId, studio }) {
  const rec = findRecorded(agent, ref);
  if (rec) return { prompt: rec.prompt, response: rec.response, followups: rec.followups, residue: rec.residue, recorded: rec.id, date: rec.date };
  if (studio) return studioResponse(agent, studio, quote);
  const block = A.get(ref), text = A.get(textId);
  const words = s => (s.match(/[\p{L}’'-]+/gu) || []).length;
  const q = quote.length > 80 ? quote.slice(0, 78).replace(/\s+\S*$/, '') + ' …' : quote;
  if (agent === 'codex') {
    const bt = A.textOf(ref), all = text.blocks.map(b => A.textOf(b.id)).join('\n');
    const reW = /\bwhit(e|es|er|est|eness|ened|ening)\b/gi;
    const cP = (bt.match(reW) || []).length, cA = (all.match(reW) || []).length, wA = words(all), wP = words(bt);
    const sent = (bt.match(/[.!?](\s|$)/g) || []).length || 1;
    const mean = Math.round(wA / text.blocks.length);
    const anns = A.annotationsOn(ref);
    const n = block && block.n ? block.n : '?';
    const r = [
      `Selection: ${words(quote)} words. Paragraph ${n} of ${text.blocks.length}: ${wP} words in ${sent} sentence${sent > 1 ? 's' : ''}. Chapter mean: ${mean} words per paragraph.`,
      `“White” and its forms: ${cP} in this paragraph, ${cA} in the chapter (${(cA / wA * 1000).toFixed(1)} per 1,000 words).${cP === 0 ? ' This paragraph does not use the word it is about.' : ''}`,
      anns.length ? `Your marks here: ${anns.length}. First ${fmt(anns[0].date)}, last ${fmt(anns[anns.length - 1].date)}. ${anns.filter(a => a.kind === 'objection').length} objection${anns.filter(a => a.kind === 'objection').length === 1 ? '' : 's'}.` : `You have not marked this paragraph. It is one of ${text.blocks.filter(b => A.annotationsOn(b.id).length === 0).length} in the chapter you have not marked.`,
      `I can say where the word stops. I cannot say why it stops there, and I am not going to guess.`,
    ];
    return { prompt: `@codex count this`, response: r, followups: [], residue: { gloss: `¶${n}: ${wP} words, ${cP} × “white”, ${anns.length} of your marks. — Codex`, memory: [] }, date: A.meta.today };
  }
  if (agent === 'antigravity') {
    return {
      prompt: `@antigravity where else does this go?`,
      response: [
        `Sideways, and you can throw most of it back. “${q}”: Ishmael is describing an unstructured field, and an unstructured field is a known object in three other trades.`,
        `In perception research it is a Ganzfeld. A field with no structure does not stay white for the person looking at it: within minutes the colour drains, and some observers cannot say whether their eyes are open. Climbers call the outdoor version whiteout. The hydrographer’s version is the one Tobias gave you: white on a chart means nobody has let down a line.`,
        `So three disciplines arrive at one finding. An empty field is not perceived as empty, and the perceiver fills it in. Ishmael’s catalogue of white things is him filling it in.`,
        `I would stand behind the Ganzfeld. The link to Tobias is mine, not his, and I have been wrong about links like it before (see my list of misses).`,
      ],
      followups: [], residue: { gloss: `An unstructured field is not seen as empty: Ganzfeld, whiteout, the unsounded chart. Ishmael fills it in. Speculative. — Antigravity`, memory: [] }, date: A.meta.today,
    };
  }
  // claude
  return {
    prompt: `@claude what is this sentence doing?`,
    response: [
      `It is doing two things, and only one of them is saying something. “${q}” makes a claim about whiteness. It also slows you down, so that by the time the claim arrives you have been made to wait for it, and the waiting is part of the argument.`,
      `Melville does this throughout the chapter. He piles up instances until the list itself becomes the evidence, and then he declines to draw the conclusion the list seems to require. You marked this in 2011 as the place where “everything else in the book is weather”. I think that is right, and I think he knew it, which is why he keeps apologising for the chapter while he writes it.`,
      `I am confident about the delay. I am less confident that it is deliberate in this sentence rather than a habit of the whole book, and I would want to read the chapters on either side before saying so.`,
    ],
    followups: [], residue: { gloss: `The sentence delays its claim until the delay is part of the argument; the list becomes the evidence. Unsure it is deliberate here. — Claude`, memory: [] }, date: A.meta.today,
  };
}

// ── the plate ──────────────────────────────────────────────
// opts: { agent, margin (el), top (px within margin), anchorEls[], quote, ref, textId, layout(), onDone, auto }
export function openPlate(opts) {
  const { agent, margin } = opts;
  const v = VOICES[agent];
  const data = composeResponse(agent, opts);
  const plate = document.createElement('div');
  plate.className = `plate v-${agent}`;
  plate.dataset.agent = agent;
  plate.innerHTML = `<canvas class="ground"></canvas><div class="inner">
    <div class="head lab"><span class="sg"></span><span>${esc(v.label)}</span><span class="when">${opts.recordedLabel || 'called · ' + fmt(A.meta.today)}</span></div>
    <p class="prompt">${md(opts.prompt || data.prompt)}</p>
    <div class="resp">${data.response.map(p => `<p>${wrapWords(md(p))}</p>`).join('')}</div>
    ${data.followups && data.followups.length ? `<div class="follow">${data.followups.map(f => `<p class="${f.who === 'ines' ? 'ines' : ''}">${wrapWords(md(f.text))}</p>`).join('')}</div>` : ''}
    <div class="status lab"></div>
    <div class="acts lab" hidden><button data-a="keep"><b>K</b> keep</button><button data-a="contest"><b>X</b> contest</button><button data-a="fold"><b>Esc</b> fold</button><button data-a="dismiss"><b>D</b> dismiss</button></div>
  </div>`;
  plate.style.top = opts.top + 'px';
  margin.appendChild(plate);
  const sg = plate.querySelector('.sg');
  const words = [...plate.querySelectorAll('.resp w, .follow w')];
  words.forEach(w => w.classList.add('pending'));
  const status = plate.querySelector('.status');
  const cv = plate.querySelector('canvas.ground');
  const P = { plate, data, agent, done: false, timers: [] };

  const colours = () => {
    const g = state.ground;
    return { g, iso: voiceIso(agent, g, 0.09), ink: voiceInk(agent, g), full: voiceFull(agent) };
  };
  const drawSigil = () => { sg.innerHTML = ''; const c = colours(); sg.appendChild(sigil(agent, c.ink, null)); };
  drawSigil();

  // develop: where the agent speaks, the ground itself changes to its hue at the ground's lightness.
  // There is no rectangle: the area thins out into the ground in the agent's own process (Claude diffuses,
  // Codex steps in Bayer order, Antigravity grows), so its edge is its signature. Under the letters it is flat.
  const proc = AGENT_PROCESS[agent];
  const PAD = { l: 44, r: 64, t: 44, b: 44 };
  const draw = (cell, final) => {
    const w = plate.offsetWidth, h = plate.offsetHeight; if (!w || !h) return;
    // the light runs out to the window's edge, where it joins the field: no right-hand edge at all
    const fr = document.querySelector('.r-field .fr'), frL = fr && fr.width ? fr.getBoundingClientRect().left : null;
    const open = frL != null && frL > plate.getBoundingClientRect().right - 4;
    PAD.r = open ? Math.max(2, Math.round(frL - plate.getBoundingClientRect().right) + 2) : 64;
    const ow = w + PAD.l + PAD.r, oh = h + PAD.t + PAD.b;
    const W = Math.ceil(ow / cell), H = Math.ceil(oh / cell), c = colours();
    // the shape of the light is the shape of the words: every line box, ragged right, spilling a little
    const pr = plate.getBoundingClientRect(), rects = [], rg = document.createRange();
    plate.querySelectorAll('p, .lab, .q, .who, .acts, li').forEach(el => { rg.selectNodeContents(el); for (const r of rg.getClientRects()) if (r.width > 2) rects.push([(r.left - pr.left + PAD.l) / cell, (r.top - pr.top + PAD.t - 3) / cell, (r.right - pr.left + PAD.l) / cell, (r.bottom - pr.top + PAD.t + 3) / cell]); });
    if (!rects.length) rects.push([PAD.l / cell, PAD.t / cell, (PAD.l + w) / cell, (PAD.t + h) / cell]);
    const sig = 22 / cell, core = 6 / cell;
    // other people's words nearby keep their own calm ground: the light stops short of them
    const others = []; for (const n of (plate.parentElement ? plate.parentElement.children : [])) { if (n === plate || n.contains(plate) || !n.offsetHeight) continue; const r = n.getBoundingClientRect(); others.push([(r.left - pr.left + PAD.l) / cell - 2, (r.top - pr.top + PAD.t) / cell - 3, (r.right - pr.left + PAD.l) / cell + 2, (r.bottom - pr.top + PAD.t) / cell + 3]); }
    const lv = quantise(proc, W, H, (x, y) => {
      let d = 1e9;
      for (const [l, t, r, bt] of rects) { const dx = Math.max(l - x, 0, open ? 0 : x - r), dy = Math.max(t - y, 0, y - bt); const dd = dx * dx + dy * dy; if (dd < d) d = dd; }
      d = Math.sqrt(d);
      let calm = 1; for (const [l, t, r, bt] of others) { const ex = Math.max(l - x, 0, x - r), ey = Math.max(t - y, 0, y - bt); calm = Math.min(calm, Math.min(1, Math.hypot(ex, ey) / (12 / cell))); }
      if (calm < 1) { const v0 = d <= core ? 1 : Math.exp(-((d - core) ** 2) / (2 * sig * sig)); return v0 * calm * calm; }
      const inside = d <= core ? 1 : Math.exp(-((d - core) ** 2) / (2 * sig * sig));
      if (final) return inside;
      const u = x / W, vv = y / H;
      return inside * (0.25 + 0.5 * (0.5 + 0.5 * Math.sin(u * 5.1 + vv * 3.7 + cell)));
    }, 3, { ox: 5, oy: 11 });
    // levels: 0 the ground (transparent), 1 the agent's hue at the ground's L, 2 the agent's ink (only while developing)
    const pal = final ? [null, mix(c.g, c.iso, 0.5), c.iso] : [null, c.iso, c.ink];
    cv.width = W; cv.height = H; cv.style.width = W * cell + 'px'; cv.style.height = H * cell + 'px';
    const ctx = cv.getContext('2d'), img = ctx.createImageData(W, H);
    for (let i = 0; i < W * H; i++) { const k = lv[i]; if (!k) continue; const col = pal[k].rgb; img.data.set([col[0], col[1], col[2], 255], i * 4); }
    ctx.putImageData(img, 0, 0);
  };
  P.redraw = () => { draw(2, P.resolved); drawSigil(); };

  const octaves = [32, 32, 16, 16, 16, 8, 8, 4, 4, 2];
  const instant = opts.instant || matchMedia('(prefers-reduced-motion: reduce)').matches;
  let k = 0;
  status.textContent = instant ? '' : 'developing';
  const develop = () => {
    if (k < octaves.length && !instant) {
      draw(octaves[k], false); status.textContent = `developing · cell ${octaves[k]} px`;
      k++; P.timers.push(setTimeout(develop, 1000 / 12 * (k < 3 ? 2.2 : 1)));
      return;
    }
    P.resolved = true; draw(2, true); status.textContent = '';
    stream();
  };
  let i = 0;
  const stream = () => {
    if (instant) { words.forEach(w => w.classList.remove('pending')); return finish(); }
    const n = 1 + ((Math.random() * 3) | 0);
    for (let j = 0; j < n && i < words.length; j++, i++) words[i].classList.remove('pending');
    if (i < words.length) P.timers.push(setTimeout(stream, 34 + Math.random() * 60));
    else finish();
  };
  const finish = () => {
    P.done = true; plate.querySelector('.acts').hidden = false;
    opts.layout && opts.layout();
    opts.onDone && opts.onDone(P);
  };
  P.timers.push(setTimeout(develop, 30));
  plate.querySelector('.acts').addEventListener('click', e => { const b = e.target.closest('button'); if (b) opts.onAct && opts.onAct(b.dataset.a, P); });
  P.stop = () => P.timers.forEach(clearTimeout);
  return P;
}

function wrapWords(html) {
  // wrap words (outside tags) in <w> so they can be revealed without reflow
  return html.replace(/(<[^>]+>)|([^<\s]+)(\s*)/g, (m, tag, word, sp) => tag ? tag : `<w>${word}</w>${sp || ''}`);
}

// the gloss: what is left after the plate folds
export function makeGloss(agent, text, top, margin) {
  const v = VOICES[agent];
  const g = document.createElement('div');
  g.className = `gloss v-${agent}`; g.dataset.agent = agent;
  const body = text.replace(/\s*—\s*(Claude|Codex|Antigravity)\s*$/, '');
  g.innerHTML = `<div class="who lab"><span class="sg"></span><span style="color:var(--v-${agent})">${esc(v.label)}</span><span style="color:var(--ink-3)">gloss</span></div><div class="body">${md(body)}</div><div class="stamp lab"></div>`;
  g.querySelector('.sg').appendChild(sigil(agent, voiceInk(agent, state.ground), null));
  g.style.top = top + 'px';
  margin.appendChild(g);
  return g;
}

// a kept gloss travels to the agent's position on the band: one pixel of its light
export function travelTo(fromEl, agent) {
  const t = document.getElementById('travel');
  const label = document.querySelector(`#band-labels a[data-pos="${agent}"]`);
  if (!label) return Promise.resolve();
  const a = fromEl.getBoundingClientRect(), b = label.getBoundingClientRect();
  const c = voiceFull(agent);
  t.style.background = c.hex; t.style.display = 'block';
  const x0 = a.left + 4, y0 = a.top + 4, x1 = b.left + b.width / 2 - 5, y1 = 2;
  const anim = t.animate([
    { transform: `translate(${x0}px,${y0}px) scale(${Math.min(30, a.width / 10)}, ${Math.min(12, a.height / 10)})`, opacity: 0.9 },
    { transform: `translate(${x0}px,${y0}px) scale(1,1)`, opacity: 1, offset: 0.28 },
    { transform: `translate(${x1}px,${y1}px) scale(1,1)`, opacity: 1 },
  ], { duration: 900, easing: 'cubic-bezier(.5,0,.2,1)' });
  return anim.finished.then(() => {
    t.style.display = 'none';
    label.animate([{ background: c.hex, color: '#fff' }, { background: 'transparent' }], { duration: 900, easing: 'steps(6)' });
  });
}

// in the studio: her own chapter. Codex counts; Claude reads closely; Antigravity goes sideways.
function studioResponse(agent, st, quote) {
  const words = s => (s.match(/[\p{L}’'-]+/gu) || []).length;
  const ch = st.chapter, paras = st.paras, n = st.n, pt = paras[n - 1] || '';
  if (agent === 'codex') {
    const all = paras.join(' '), wA = words(all), wP = words(pt);
    const re = /\bwhit(e|es|er|eness)\b/gi;
    const commits = (A.get(ch.manuscriptId).repo.recentCommits || []).filter(c => new RegExp('ch0?' + ch.n + '\\b').test(c.message));
    return { prompt: '@codex', response: [
      `Paragraph ${n} of ${paras.length}: ${wP} words. Chapter: ${wA.toLocaleString('en-GB')} words now; ${ch.words.toLocaleString('en-GB')} at the last commit.`,
      `“White” and its forms: ${(pt.match(re) || []).length} here, ${(all.match(re) || []).length} in the chapter.`,
      commits.length ? `Commits naming this chapter: ${commits.length}. Latest ${commits[0].hash}, ${A.formatDate(commits[0].date)}: “${commits[0].message}”` : 'No commit message names this chapter.',
      'That is what I can count. Whether the paragraph should stay is not a count.',
    ], followups: [], residue: { gloss: `¶${n}: ${wP} words; chapter ${wA}. — Codex`, memory: [] }, date: A.meta.today };
  }
  if (agent === 'antigravity') return { prompt: '@antigravity', response: [
    'Sideways. Garrow’s blank is a surveyor’s decision, but the same decision has a name in printing: a *reserve*, the part of the plate the engraver protects so it prints as paper. It is not left white; it is kept white, which takes work.',
    'If that is useful, the paragraph might want one physical act of keeping: a hand over the sheet, a weight on the corner. If not, discard it. I have been wrong about your chapters more often than right.',
  ], followups: [], residue: { gloss: 'A blank kept, not left: the engraver’s “reserve”. Speculative. — Antigravity', memory: [] }, date: A.meta.today };
  return { prompt: '@claude', response: [
    `I would keep it, and I would look at one word. The paragraph does work the chapter needs: it turns what Garrow has not drawn into something he has to defend. What I am less sure of is whether every adverb belongs to him or to you.`,
    'Read it aloud as Garrow would think it, not as you would explain it. If a word survives that, it is his.',
  ], followups: [], residue: { gloss: 'Earns its place; check which adverbs are Garrow’s and which are yours. — Claude', memory: [] }, date: A.meta.today };
}
