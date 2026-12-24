// Pictures of an idea, not of the app: what asking an agent to work on a novel could look like, drawn over the real pages.
// The novel was made up for this.   studio/ms-the-salt-assize/07 empty mordant do=tests/looks/team-idea.mjs
import fs from 'node:fs';
import path from 'node:path';

const FILL = 'The pans lay white to the sea wall, and the women went out along the boards with their rakes over their shoulders. Nobody spoke of the assessor. The wind had gone round in the night, and what had been brine on Monday was a crust that rang when a stone was dropped on it. Ines counted the baskets and wrote the count down.';
const BEFORE = '“The pans will do without me,” she said. She could not have said why.';
const AFTER = '“The pans were measured short the year he died,” she said, “and I am the one who measured them. I cannot sit at the assize and swear to that line.”';
const seven = (mine) => [
  'Ines Quarrie had kept the key to the reckoning house for eleven years before she used it for anything but reckoning. On the night before the assize she let herself in by the yard door, set the lamp where it could not be seen from the road, and took down the books for the year her father drowned.',
  'They were in her own hand. She had been nineteen, and she had written *lost with the boat* in the column where the other women’s husbands had *wages owing*, and ruled the line under it as straight as any other.',
  'Tobit found her there toward four. He stood in the door with the rain on him.',
  '“You are going, then,” he said.',
  mine,
  'He looked at the ruled line for some time. Then he took the lamp from the shelf and held it for her while she put the books back, each in its own dust.',
  'Outside the carts had begun. The first of them was already standing at the weigh house with its shafts down, and the horse was eating somebody’s hat.',
].join('\n\n');
const CHAPTERS = [['The Assessor’s Barge', 5], ['White Ground', 3], ['The Tally', 6], ['Tobit', 4], ['A Dinner at the Weigh House', 7], ['Brine', 4], ['The Reckoning House', 0], ['The Morning Cart', 5], ['Inland', 8], ['Letters', 3], ['The Assize', 6], ['Salt', 4]];
const INES = (why) => `Keeper of the tally at Marrow Sound. Thirty. Left-handed, taught to write with the right.

## What she wants

To be the one who counts, so that nobody else can count her.

## Why she leaves

${why}

## What she never says

That she knew the boat was overloaded. She had written down the weight.
`, WHY = 'She found the short measure in her own hand, and she will not swear to it. She does not leave because of Tobit, though he will always think so.', NOT_YET = 'Not Tobit. Not the money. I don’t know yet.';
export async function prepare(dir) {
  const put = (file, text) => { const at = path.join(dir, file); fs.mkdirSync(path.dirname(at), { recursive: true }); fs.writeFileSync(at, typeof text === 'string' ? text : JSON.stringify(text, null, 2) + '\n'); };
  for (const before of [false, true]) {
  const id = before ? 'ms-salt-before' : 'ms-the-salt-assize', all = CHAPTERS.map(([title, long], i) => ({ id: `${id}/${String(i + 1).padStart(2, '0')}`, n: i + 1, title, file: `${String(i + 1).padStart(2, '0')}-${title.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.md`, long }));
  all.forEach((c) => put(`manuscripts/${id}/${c.file}`, (c.long ? Array(c.long).fill(FILL).join('\n\n') : seven(before ? BEFORE : AFTER)) + '\n'));
  put(`manuscripts/${id}/manuscript.json`, { id, title: 'The Salt Assize', kind: 'novel', parts: [], chapters: all.map(({ long, ...c }) => c) }); }
  put('memory/notes/The Salt Assize/Characters/Ines Quarrie.md', INES(WHY)); put('memory/notes/Salt/Characters/Ines Quarrie.md', INES(NOT_YET)); put('memory/notes/The Salt Assize/Characters/Tobit Quarrie.md', 'Her brother.\n'); put('memory/notes/The Salt Assize/World/The salt law.md', 'A short measure is a hanging matter if it is sworn to.\n');
}

const CSS = `
.tm { position: absolute; inset: 0; z-index: 30; pointer-events: none; font-family: var(--f-you); color: var(--ground-ink); }
.tm svg { position: absolute; left: 0; top: 0; width: 100%; height: 100%; overflow: visible; }
.tm > div, .tm > p { position: absolute; margin: 0; }
.tm p { margin: 0; }
.tm .hand { font-family: var(--f-you); color: var(--ink-you, var(--ground-ink)); text-wrap: balance; }
.tm .name { font-family: var(--f-display); font-style: italic; font-size: var(--t-5); line-height: 1.1; }
.tm .who { font-family: var(--f-label); font-size: var(--t-2); display: flex; gap: var(--s-3); white-space: nowrap; }
.tm [data-agent=claude] { --v: var(--v-claude, var(--p-claude)); --face: var(--f-claude); } .tm [data-agent=codex] { --v: var(--v-codex, var(--p-codex)); --face: var(--f-codex); } .tm [data-agent=antigravity] { --v: var(--v-antigravity, var(--p-antigravity)); --face: var(--f-antigravity); }
.tm b[data-agent] { color: var(--v); font-weight: 600; } .tm b.off { font-weight: 400; } .tm b.on { box-shadow: 0 2px 0 var(--v); }
.tm .soft { color: var(--ground-soft); font-family: var(--f-label); font-size: var(--t-2); line-height: 1.5; } .tm .soft u { text-decoration: underline dotted 1px; text-underline-offset: .22em; }
.tm .voice { font-family: var(--face); color: var(--v); font-size: var(--t-3); line-height: 1.46; text-wrap: pretty; }
.tm .act { font-family: var(--f-label); font-size: var(--t-2); color: var(--ground-ink); text-decoration: underline 1px; text-underline-offset: .25em; }
.tm .line { border-bottom: 1px solid var(--ground-ink); padding-bottom: 6px; font-size: var(--t-4); line-height: 1.32; } .tm .caret { display: inline-block; width: 2px; height: 1.05em; vertical-align: -.16em; background: var(--accent); margin-left: 2px; }
.tm .sheet { background: var(--leaf); color: var(--ink); box-shadow: 0 1px 0 color-mix(in srgb, var(--ink) 14%, transparent), 0 10px 26px color-mix(in srgb, #000 16%, transparent); outline: 1px solid color-mix(in srgb, var(--ink) 13%, transparent); overflow: hidden; box-sizing: border-box; }
.tm .sheet.theirs { background: color-mix(in srgb, var(--v) 8%, var(--leaf)); outline-color: color-mix(in srgb, var(--v) 38%, transparent); font-family: var(--face); }
.tm .sheet::after { content: ""; position: absolute; inset: auto 0 0; height: 56px; background: linear-gradient(transparent, var(--fade)); } .tm .sheet { --fade: var(--leaf); } .tm .sheet.theirs { --fade: color-mix(in srgb, var(--v) 8%, var(--leaf)); }
.tm .sheet h3 { font-family: var(--f-display); font-style: var(--title-style, normal); font-weight: 400; margin: 0 0 .5em; line-height: 1.15; text-wrap: balance; } .tm .sheet.theirs h3 { color: var(--v); }
.tm .sheet p + p { margin-top: .55em; } .tm .new { color: var(--v); text-decoration: underline 1px color-mix(in srgb, var(--v) 50%, transparent); text-underline-offset: .2em; }
.tm .num { font: 400 var(--t-1)/1 var(--f-label); color: var(--ground-soft); transform: translateX(-50%); font-variant-numeric: oldstyle-nums; }
::highlight(tm-new) { color: var(--v-claude, var(--p-claude)); text-decoration: underline 1px; }
::highlight(tm-about) { background-color: color-mix(in srgb, var(--p-you) 20%, transparent); }
`;

// Everything below runs in the page.
const draw = async ([scene, A]) => {
  const { slot, coming } = await import('/ui/js/themes.js'), { yarn } = await import('/ui/studio/strand.js'), { shape: s } = await import('/ui/js/dom.js'); await coming('strand')?.catch(() => {});
  document.querySelector('.tm')?.remove(); CSS_.highlights?.clear(); const host = document.getElementById('main'), box = host.getBoundingClientRect(), root = getComputedStyle(document.documentElement), u = parseFloat(root.getPropertyValue('--ax-scale')) || 1, W = box.width, H = box.height;
  const el = document.createElement('div'); el.className = 'tm even'; const svg = s('svg', {}); el.append(svg); if (getComputedStyle(host).position === 'static') host.style.position = 'relative'; host.append(el);
  const put = (html, css, cls = '') => { const d = document.createElement('div'); d.className = cls; d.innerHTML = html; Object.assign(d.style, css); el.append(d); return d; }, px = (n) => n + 'px';
  const ink = (a) => `var(--v-${a}, var(--p-${a}))`, path = (d, color, more = {}) => svg.append(s('path', { d, fill: 'none', stroke: color, 'stroke-width': 1.4 * u, ...more }));
  // Her thread: where she stands in the twelve chapters, drawn as the theme draws a name on the People page.
  const HITS = [.02, .04, .07, .16, .18, .19, .2, .205, .23, .27, .33, .36, .39, .4, .53, .54, .545, .55, .56, .565, .58, .62, .64, .7, .71, .72, .73, .76, .84, .97];
  const strand = (x0, x1, y, fat = 1, color = 'var(--ground-ink)') => { const hits = HITS.map((h) => x0 + h * (x1 - x0)), g = s('g', { transform: `translate(0 ${y})`, style: `color:${color}` }), w = (x1 - x0) * .012 + 3; svg.append(g); const half = (x) => Math.min(6 * u, .6 * u + fat * 1.5 * u * hits.reduce((n, h) => n + Math.exp(((h - x) / w) ** 2 / -2), 0)); slot('strand', g, { from: hits[0], to: hits.at(-1), hits, half, seed: 7, unit: u, kind: 'people', scale: u }, yarn); return { at: (f) => x0 + f * (x1 - x0), g }; };
  const knot = (x, y, a, r = 4.6) => svg.append(s('circle', { cx: x, cy: y, r: r * u, fill: ink(a), stroke: 'var(--ground)', 'stroke-width': 1.6 * u }));
  const find = (words) => { const c = document.querySelector('.cm-content, .nt-leaf, .md'), walk = document.createTreeWalker(c || host, NodeFilter.SHOW_TEXT); while (walk.nextNode()) { const n = walk.currentNode, i = n.data.indexOf(words); if (i >= 0) { const r = document.createRange(); r.setStart(n, i); r.setEnd(n, i + words.length); return r; } } return null; };
  const rel = (r) => { const b = r.getClientRects()[0]; return { x: b.left - box.left, y: b.top - box.top, h: b.height, r: r.getBoundingClientRect().right - box.left, b: r.getBoundingClientRect().bottom - box.top }; };
  const col = document.querySelector('.cm-content')?.getBoundingClientRect(), left = 52 * u, right = col ? col.left - box.left - 40 * u : 330 * u, wide = right - left;
  const names = (on) => ['claude', 'codex', 'antigravity'].map((a) => `<b data-agent="${a}" class="${on.includes(a) ? 'on' : 'off'}">${{ claude: 'Claude', codex: 'Codex', antigravity: 'Antigravity' }[a]}</b>`).join('');

  if (scene === 'ask') {
    const r = find(A.before); if (r) CSS_.highlights.set('tm-about', new Highlight(r)); const p = rel(r), top = Math.min(p.y - 74 * u, H - 330 * u), y = top + 58 * u;
    put('Ines', { left: px(left), top: px(top), fontSize: px(34 * u) }, 'name'); const t = strand(left, right, y);
    path(`M${t.at(.97)} ${y}C${right + 34 * u} ${y} ${right + 2 * u} ${p.y + p.h * .55} ${p.x - 3 * u} ${p.y + p.h * .55}`, 'var(--p-you)');
    const d = put(`<p class="hand line">Make her reasons for leaving hold up.<span class="caret"></span></p>`, { left: px(left), top: px(y + 24 * u), width: px(wide) });
    const e = put(`<p class="who">${names(['claude'])}</p>`, { left: px(left), top: px(y + 24 * u + d.offsetHeight + 14 * u) });
    put('<p class="soft"><u>Her page</u>, <u>9 chapters</u>, <u>The salt law</u></p>', { left: px(left), top: px(y + 24 * u + d.offsetHeight + 14 * u + e.offsetHeight + 10 * u), width: px(wide) });
  }
  if (scene === 'back') {
    
    const r = find(A.after); if (r) CSS_.highlights.set('tm-new', new Highlight(r)); const p = rel(r), y = 196 * u, t = strand(left, right, y, 1.15), hang = y + 34 * u, pw = wide - 26 * u;
    put('Ines', { left: px(left), top: px(y - 58 * u), fontSize: px(34 * u) }, 'name'); for (const f of [.2, .55, .72]) knot(t.at(f), y, 'claude');
    for (const [f, b] of [[.2, .12], [.55, .88]]) path(`M${t.at(f)} ${y}L${left + b * pw} ${hang}`, ink('claude'), { 'stroke-width': u });
    put('<h3 style="font-size:var(--t-4)">What Ines knows, and when</h3><p>At nineteen she writes the tally and does not see what it says.</p><p>At the dinner Hale tells her what a short measure is worth. She laughs.</p><p>In the reckoning house she reads her own line.</p><p>Inland she says half of it.</p>', { left: px(left), top: px(hang), width: px(pw), height: px(p.y - hang - 34 * u), padding: '16px 18px', fontSize: px(14.5 * u), lineHeight: 1.45 }, 'sheet theirs').dataset.agent = 'claude'; for (const b of [.12, .88]) knot(left + b * pw, hang, 'claude', 2.6);
    path(`M${t.at(.97)} ${y}C${right + 30 * u} ${y} ${right - 4 * u} ${p.y + p.h * .5} ${p.x - 5 * u} ${p.y + p.h * .5}`, ink('claude'));
    put('<p class="who"><b data-agent="claude">Claude</b></p><p class="voice" data-agent="claude" style="margin-top:3px">Now she has a reason she can say aloud.</p><p style="margin-top:7px;display:flex;gap:14px"><span class="act">Step back</span><span class="act">Answer</span></p>', { left: px(left), top: px(p.y - 6 * u), width: px(pw - 8 * u) });
  }
  if (scene === 'line' || scene === 'plies') {
    for (const c of host.children) if (c !== el) c.style.visibility = 'hidden';
    const edge = 52 * u, x0 = edge, x1 = W - edge, y = 168 * u; put('Make her reasons for leaving hold up.', { left: px(edge), top: px(38 * u), fontSize: px(32 * u), lineHeight: 1.15 }, 'hand');
    put(scene === 'line' ? '<p class="who"><b data-agent="claude">Claude Code</b><span class="act">Step back</span></p>' : `<p class="who"><b data-agent="claude">Claude Code</b><b data-agent="codex">Codex</b><b data-agent="antigravity">Antigravity</b><span class="act">Step back</span></p>`, { right: px(edge), top: px(52 * u) });
    const n = A.chapters, sum = n.reduce((a, c) => a + (c[1] || 5), 0); let at = 0; const mid = n.map(([, l]) => { const f = (at + (l || 5) / 2) / sum; at += l || 5; return x0 + f * (x1 - x0); });
    if (scene === 'line') {
      strand(x0, x1, y, 1.25); mid.forEach((x, i) => put(String(i + 1), { left: px(x), top: px(y - 34 * u) }, 'num'));
      const leaves = [
        { from: mid[2], x: .0, w: 196, h: 250, dy: 66, own: 1, t: 'The Tally', b: '<p>She ruled the line and blotted it.</p><p><span class="new" data-agent="claude">The weight stood beside it, forty and six, and she did not look at it twice; nobody had told her that a boat has a number too.</span></p><p>Then she counted the baskets, and wrote the count down.</p>' },
        { from: mid[6], x: .185, w: 318, h: 452, dy: 44, own: 1, big: 1, t: 'The Reckoning House', b: '<p>Tobit found her there toward four. He stood in the door with the rain on him and did not ask what she was reading.</p><p>“You are going, then,” he said.</p><p><span class="new" data-agent="claude">“The pans were measured short the year he died,” she said, “and I am the one who measured them. I cannot sit at the assize and swear to that line.”</span></p><p>He looked at the ruled line for some time. Then he took the lamp from the shelf and held it for her while she put the books back, each in its own dust.</p>' },
        { from: mid[8], x: .475, w: 206, h: 292, dy: 74, own: 1, t: 'Inland', b: '<p>On the third day there was no salt in the air at all, and she kept wetting her lips to find it.</p><p><span class="new" data-agent="claude">She had told Tobit the half of it that did her credit.</span></p><p>The carter sang.</p>' },
        { from: x1 - 150 * u, x: .665, w: 190, h: 330, dy: 52, own: 1, t: 'Ines Quarrie', b: '<p>To be the one who counts, so that nobody else can count her.</p><p><i>Why she leaves</i></p><p><span class="new" data-agent="claude">She found the short measure in her own hand, and she will not swear to it.</span></p>' },
        { from: x1 - 40 * u, x: .845, w: 182, h: 396, dy: 60, t: 'What Ines knows, and when', b: '<p>At nineteen she writes the tally and does not see what it says.</p><p>At the dinner Hale tells her what a short measure is worth. She laughs.</p><p>In the reckoning house she reads her own line.</p><p>Inland she says half of it.</p>' },
      ];
      for (const l of leaves) { const x = x0 + l.x * (x1 - x0), top = y + l.dy * u, w = l.w * u; for (const [a, b] of [[-7, .14], [7, .86]]) path(`M${l.from + a * u} ${y + 2 * u}C${l.from + a * u} ${y + 24 * u} ${x + b * w} ${top - 26 * u} ${x + b * w} ${top}`, ink('claude'), { 'stroke-width': u }); knot(l.from, y, 'claude', 5.4); const e = put(`<h3 style="font-size:${l.big ? 'var(--t-5)' : 'var(--t-4)'}">${l.t}</h3>${l.b}`, { left: px(x), top: px(top), width: px(w), height: px(Math.min(l.h * u, H - top - 18 * u)), padding: l.big ? `${24 * u}px ${26 * u}px` : `${16 * u}px ${17 * u}px`, fontSize: px((l.big ? 17 : 14.5) * u), lineHeight: 1.5 }, 'sheet ' + (l.own ? 'yours' : 'theirs')); e.dataset.agent = 'claude'; for (const b of [.14, .86]) svg.append(s('circle', { cx: x + b * w, cy: top + 1, r: 2.4 * u, fill: ink('claude') })); }
      svg.style.zIndex = 2;
    } else {
      // Three plies of one thread: twisted where the three hold together, apart where they do not.
      const yy = 262 * u, parts = [[.27, 92], [.7, 104]], who = ['claude', 'codex', 'antigravity'], open = (x) => parts.reduce((n, [f, h]) => n + h * u * Math.exp(-1 * ((x - (x0 + f * (x1 - x0))) / (92 * u)) ** 4), 0);
      const lines = who.map(() => []); for (let x = x0; x <= x1; x += 2) { const o = open(x), tw = 5.4 * u * (1 - Math.min(1, o / (24 * u))); who.forEach((_, i) => lines[i].push([x, yy + o * (i - 1) * .95 + tw * Math.sin(x / (15 * u) + i * 2.094)])); }
      for (const pass of [0, 1]) who.forEach((a, i) => { let d = '', pen = false; lines[i].forEach(([x, y2], k) => { const front = Math.cos(x / (15 * u) + i * 2.094) > -.2; if (pass && !front && open(x) < 10 * u) { pen = false; return; } d += (pen ? 'L' : 'M') + x.toFixed(1) + ' ' + y2.toFixed(1); pen = true; }); path(d, ink(a), { 'stroke-width': 3.6 * u, 'stroke-linecap': 'round', opacity: pass ? 1 : .8 }); });
      mid.forEach((x, i) => put(String(i + 1), { left: px(x), top: px(118 * u) }, 'num'));
      const cx = (f) => x0 + f * (x1 - x0); put('Does she know<br>about the boat?', { left: px(cx(.27) - 90 * u), top: px(yy - 70 * u), width: px(180 * u), textAlign: 'center', fontSize: px(18 * u), lineHeight: 1.25 }, 'name'); put('Would Tobit<br>let her go?', { left: px(cx(.7) - 90 * u), top: px(yy - 75 * u), width: px(180 * u), textAlign: 'center', fontSize: px(18 * u), lineHeight: 1.25 }, 'name');
      const say = (a, x, top, w, words, quote) => put(`<p class="voice" data-agent="${a}">${words}</p>${quote ? `<p style="margin-top:8px;font-family:var(--f-you);font-size:15px;color:var(--ground-soft)">${quote}</p>` : ''}`, { left: px(x), top: px(top), width: px(w * u) });
      const low = yy + 158 * u, c1 = cx(.27), c2 = cx(.7), cols = [x0, x0 + 196 * u, x0 + 392 * u].map((x) => x), far = [x1 - 560 * u, x1 - 366 * u, x1 - 172 * u];
      say('claude', cols[0], low, 172, 'She wrote the weight down. She knows.', '“forty and six”, 3'); say('codex', cols[1], low, 172, 'She wrote it and did not read it.', '“did not look at it twice”, 3'); say('antigravity', cols[2], low, 172, 'Her page says yes, the chapter says no.', 'Ines Quarrie');
      say('claude', far[0], low, 172, 'He holds the lamp for her. That is his yes.', '“held it for her”, 7'); say('codex', far[1], low, 172, 'He asks about the pans. He expects her back.', '“And the pans?”, 7'); say('antigravity', far[2], low, 172, 'He is told half of it.', '“the half of it”, 9');
      who.forEach((a, i) => { for (const [c, h, x] of [[c1, 92, cols[i]], [c2, 104, far[i]]]) { const yl = yy + h * u * (i - 1) * .95, xs = i ? c + (i - 1) * 62 * u : c - 128 * u, ys = i ? yl : yy; path(`M${xs} ${ys}C${xs} ${ys + 90 * u} ${x + 4 * u} ${low - 70 * u} ${x + 4 * u} ${low - 8 * u}`, ink(a), { 'stroke-width': 1.3 * u, 'stroke-dasharray': `${1 * u} ${4 * u}`, 'stroke-linecap': 'round' }); } });
      put('<h3 style="font-size:var(--t-5)">Why Ines leaves</h3><p><span class="new" data-agent="claude">She found the short measure in her own hand, and she will not swear to it.</span> <span class="new" data-agent="codex">She does not leave because of Tobit, though he will always think so.</span></p>', { left: px(x0), top: px(H - 150 * u), width: px(x1 - x0), height: px(170 * u), padding: `${22 * u}px ${28 * u}px`, fontSize: px(17 * u), lineHeight: 1.5 }, 'sheet yours');
    }
  }
  if (scene === 'person-ask' || scene === 'person-back') {
    const head = find('Ines Quarrie'), h = rel(head); let leaf = head.startContainer.parentElement; while (leaf && leaf.getBoundingClientRect().width < 480 * u) leaf = leaf.parentElement; const lx = leaf.getBoundingClientRect().left - box.left, l = 52 * u; let r = lx - 34 * u; while (leaf && getComputedStyle(leaf).borderLeftWidth === '0px' && leaf !== host) leaf = leaf.parentElement; if (leaf && leaf !== host) r = leaf.getBoundingClientRect().left - box.left - 30 * u;
    const day = [...host.querySelectorAll('*')].find((n) => n.childElementCount === 0 && n.textContent.trim() === 'Daybook'); if (day) { let c = day; while (c.parentElement !== host && c.parentElement.getBoundingClientRect().width < 340 * u) c = c.parentElement; c.style.visibility = 'hidden'; for (const x of c.querySelectorAll('*')) x.style.visibility = 'hidden'; }
    const w = r - l, y = h.y + h.h * .6, t = strand(l, r, y, 1.15), back = scene === 'person-back'; path(`M${t.at(.97)} ${y}C${r + 30 * u} ${y} ${h.x - 40 * u} ${y + 2 * u} ${h.x - 6 * u} ${y}`, back ? ink('claude') : 'var(--p-you)');
    if (!back) {
      const d = put('<p class="hand line">Work out why she leaves. Then make chapter 7 say it.<span class="caret"></span></p>', { left: px(l), top: px(y + 30 * u), width: px(w) }), e = put(`<p class="who">${names(['claude'])}</p>`, { left: px(l), top: px(y + 30 * u + d.offsetHeight + 14 * u) });
      put('<p class="soft"><u>Her page</u>, <u>9 chapters</u>, <u>The salt law</u></p>', { left: px(l), top: px(y + 30 * u + d.offsetHeight + 14 * u + e.offsetHeight + 10 * u), width: px(w) });
    } else {
      for (const f of [.2, .55, .72]) knot(t.at(f), y, 'claude'); const q = find(A.why); CSS_.highlights.set('tm-new', new Highlight(q)); const p = rel(q);
      const hang = y + 34 * u, pw = w - 26 * u; for (const [f, b] of [[.2, .12], [.55, .88]]) { path(`M${t.at(f)} ${y}L${l + b * pw} ${hang}`, ink('claude'), { 'stroke-width': u }); }
      put('<h3 style="font-size:var(--t-4)">What Ines knows, and when</h3><p>At nineteen she writes the tally and does not see what it says.</p><p>At the dinner Hale tells her what a short measure is worth.</p>', { left: px(l), top: px(hang), width: px(pw), height: px(Math.max(150 * u, p.y - hang - 26 * u)), padding: '16px 18px', fontSize: px(14.5 * u), lineHeight: 1.45 }, 'sheet theirs').dataset.agent = 'claude'; for (const b of [.12, .88]) knot(l + b * pw, hang, 'claude', 2.6);
      const say = put('<p class="who"><b data-agent="claude">Claude</b></p><p class="voice" data-agent="claude" style="margin-top:4px">You had the weight written down in chapter 3. It only had to be hers.</p><p style="margin-top:8px;display:flex;gap:14px"><span class="act">Step back</span><span class="act">Answer</span></p>', { left: px(l), top: px(p.y - 4 * u), width: px(w - 26 * u) }); path(`M${r - 20 * u} ${p.y + p.h * .5}L${p.x - 6 * u} ${p.y + p.h * .5}`, ink('claude')); void say;
    }
  }
};

export default async ({ page, place, shot }) => {
  await page.addStyleTag({ content: CSS }); await page.evaluate(() => { window.CSS_ = window.CSS; });
  const A = { before: BEFORE.slice(0, 60), after: AFTER, why: WHY, chapters: CHAPTERS }, scenes = place.startsWith('human-memory') ? [place.includes('Assize') ? 'person-back' : 'person-ask'] : (place.includes('salt-before') ? ['ask'] : ['back', 'line', 'plies']);
  for (const scene of scenes) { await page.evaluate(draw, [scene, A]); await page.waitForTimeout(150); await shot(scene); }
};
