// The days beside your pages are the pipes of an organ, engraved: one for every day on which you wrote, as long as what you wrote. They
// lie in one wind chest, with a band round it at every name, and where there is room under them stands the engine that blows it. The
// days you see are gules, which engravers show by upright lines, and a tab hangs at the pipe of today.
import { colours, sheet } from '../../js/nothing.js';
import * as kit from '../../js/theme-kit.js';

const LEFT = 26, RIGHT = 24, TAU = Math.PI * 2; // how far the drawing goes past the column, for the chest and the tab

/** Whether a line is today's, also when today was written elsewhere and stands under the empty box. */
const isToday = (line) => { const list = line.closest('.nts'), now = list.querySelector('.db-day.today')?.dataset.date; return line.dataset.days.split(' ').some((id) => id === 'today' || now && list.querySelector(`.db-day[data-id="${CSS.escape(id)}"]`)?.dataset.date === now); };

/** How far apart the pipes may lie, so that a few are pipes and many still have room. */
function space(edge, u) {
  edge.style.setProperty('--pe-gap', '2px'); const last = edge.querySelector('i:last-of-type'), gaps = edge.children.length - 1; if (!last || !gaps) return 3;
  const each = Math.max(3, Math.min(17 * u, 3 + (edge.clientHeight * .66 - last.offsetTop) / gaps)), pitch = each < 4 ? 3 : Math.floor(each);
  edge.style.setProperty('--pe-gap', pitch - 1 + 'px'); return pitch;
}

/** One pipe: its foot in the chest, its mouth, and its body with an open end; the lower side lies in shadow. */
function pipe(p, { y, long }, t, u, ink, leaf, gules) {
  const h = t / 2, foot = Math.min(long * .4, 5 * u + t * .7), line = (d) => { p.beginPath(); d(); p.stroke(); }; p.strokeStyle = ink; p.fillStyle = leaf; p.globalAlpha = 1;
  if (t < 4.2) { p.fillStyle = ink; p.beginPath(); p.moveTo(-6 * u, y - .35); p.lineTo(foot, y - h * .72); p.lineTo(long, y - h * .72); p.lineTo(long, y + h * .72); p.lineTo(foot, y + h * .72); p.lineTo(-6 * u, y + .35); p.fill(); return; }
  p.lineWidth = Math.min(1.1 * u, .5 + t * .06); p.beginPath(); p.moveTo(-6 * u, y - h * .24); p.lineTo(foot, y - h); p.lineTo(long - h * .3, y - h); p.ellipse(long - h * .32, y, h * .32, h, 0, -Math.PI / 2, Math.PI / 2); p.lineTo(foot, y + h); p.lineTo(-6 * u, y + h * .24); p.fill(); p.stroke();
  line(() => { p.moveTo(foot, y - h); p.lineTo(foot, y + h); });
  p.lineWidth = Math.max(.5, p.lineWidth * .6); p.globalAlpha = .75;
  if (gules) line(() => { for (let x = foot + 2.6 * u; x < long - h * .7; x += 2.6 * u) { p.moveTo(x, y - h); p.lineTo(x, y + h); } });
  else line(() => { for (const f of t > 9 ? [.2, .46, .68, .86] : [.3, .68]) { p.moveTo(foot + t * 1.1 * (1 - f * .4), y + h * f); p.lineTo(long - h * .5, y + h * f); } });
  p.globalAlpha = 1; line(() => p.ellipse(long - h * .32, y, h * .32, h, 0, Math.PI / 2, Math.PI * 1.5)); // the rim of its open end
  p.fillStyle = ink; p.beginPath(); p.moveTo(foot + .8 * u, y - h * .55); p.lineTo(foot + t * .62, y); p.lineTo(foot + .8 * u, y + h * .55); p.fill(); // its mouth
}

/** What blows it: a toothed wheel, whose crank lifts the bellows. x, y: its left foot, q: its size. */
function engine(p, X, Y, q, ink, leaf, red) {
  const at = (x, y) => [X + x * q, Y + y * q], way = (pts, shut) => { p.beginPath(); pts.forEach((a, i) => p[i ? 'lineTo' : 'moveTo'](...at(...a))); if (shut) p.closePath(); }, solid = (pts) => { way(pts, true); p.fillStyle = leaf; p.fill(); p.stroke(); }, fine = (lines) => { p.save(); p.lineWidth = .7 * q; p.globalAlpha = .7; for (const l of lines) { way(l); p.stroke(); } p.restore(); };
  p.strokeStyle = ink; p.lineWidth = 1.3 * q; const C = [170, 76], turn = -2.5, pin = [C[0] + Math.cos(turn) * 21, C[1] + Math.sin(turn) * 21], lift = [118, 40];
  // The wheel, with its teeth, its graduated ring and six spokes.
  const teeth = 28, rim = []; for (let i = 0; i < teeth; i++) for (const [f, r] of [[0, 37], [.16, 42], [.46, 42], [.62, 37]]) { const a = (i + f) / teeth * TAU; rim.push([C[0] + Math.cos(a) * r, C[1] + Math.sin(a) * r]); } solid(rim);
  const ring = (r, fill) => { p.beginPath(); p.arc(...at(...C), r * q, 0, TAU); if (fill) { p.fillStyle = fill; p.fill(); } p.stroke(); }, spoke = (a, r0, r1) => [[C[0] + Math.cos(a) * r0, C[1] + Math.sin(a) * r0], [C[0] + Math.cos(a) * r1, C[1] + Math.sin(a) * r1]]; ring(34); ring(27);
  fine(Array.from({ length: 72 }, (_, i) => spoke(i / 72 * TAU, 27, i % 6 ? 31 : 34))); for (let i = 0; i < 6; i++) for (const d of [-.09, .09]) { way(spoke(i / 6 * TAU + .3 + d, 7, 27)); p.stroke(); } ring(7, leaf); ring(2.4, ink);
  // Its stand, the bellows with their folds, and a stone on them.
  solid([[166, 84], [174, 84], [184, 122], [156, 122]]); fine([.2, .4, .6, .8].map((f) => [[166 + 8 * f, 84], [156 + 28 * f, 122]]));
  const hinge = [16, 100], upper = (f) => [hinge[0] + (lift[0] - hinge[0]) * f, hinge[1] - 4 + (lift[1] + 4 - hinge[1]) * f], lower = (f) => [hinge[0] + 104 * f, 112]; solid([upper(0), upper(1), [126, 58], [115, 76], [127, 94], lower(1), lower(0)]);
  for (const f of [.34, .67]) { way([upper(0).map((v, i) => v + (lower(0)[i] - v) * f), [f < .5 ? 115 : 127, f < .5 ? 76 : 94]]); p.stroke(); }
  fine(Array.from({ length: 26 }, (_, i) => { const f = .1 + i / 25 * .88, [x, a] = upper(f), k = (112 - a) / 3; return [[x, a + k * .55 + 2], [x + 1.5, a + k + 1]]; }).concat(Array.from({ length: 26 }, (_, i) => { const f = .1 + i / 25 * .88, [x, a] = upper(f), k = (112 - a) / 3; return [[x, a + 2.5 * k], [x + 1.5, 111]]; })));
  
  const b = upper(.52), n = [-.48, -.877], v = [.877, -.48], on = (x, y) => [b[0] + v[0] * x + n[0] * y, b[1] + v[1] * x + n[1] * y]; solid([on(-15, -3), on(15, -3), on(12, 19), on(-12, 19)]); fine([7, 10, 13, 16].map((y) => [on(0, y), on(13.5 - y * .06, y)]));
  solid([[12, 112], [126, 112], [126, 118], [12, 118]]); const slope = (d) => [[14, 95 - d], [120, 37 - d]]; solid([...slope(0), [120, 43], [14, 101]]);
  // The rod from the crank, and the pipe that carries the wind up.
  p.lineWidth = 3.4 * q; way([lift, pin]); p.stroke(); p.strokeStyle = leaf; p.lineWidth = 1.2 * q; p.stroke(); p.strokeStyle = ink; p.lineWidth = 1.3 * q; for (const [x, y] of [lift, pin]) { p.beginPath(); p.arc(...at(x, y), 4 * q, 0, TAU); p.fillStyle = red; p.fill(); p.stroke(); }
  way([[-26, 122], [212, 122]]); p.stroke(); fine(Array.from({ length: 58 }, (_, i) => [[-24 + i * 4, 122], [-28 + i * 4, 127]]));
}

function draw(el, red, edge, u) {
  const pitch = space(edge, u), c = colours(el), ink = c('--ground-ink'), leaf = c('--leaf'), gules = c('--p-you'), size = { w: edge.clientWidth + (LEFT + RIGHT) * u, h: edge.clientHeight }, pen = sheet(el, size), lit = sheet(red, size), more = sheet(el, size, 'pe-chest'); for (const p of [pen, lit, more]) { p.translate(LEFT * u, 0); p.lineJoin = 'round'; }
  const t = pitch < 5 ? pitch * .72 : pitch - Math.max(1.4, pitch * .17), days = [...edge.querySelectorAll('i')].map((x) => ({ y: x.offsetTop + .5, long: x.offsetWidth, alone: x.previousElementSibling?.tagName !== 'I' && x.nextElementSibling?.tagName !== 'I' })), a = days[0].y - 13 * u, end = days.at(-1).y + 13 * u;
  for (const d of days) { const thick = d.alone ? Math.max(t, 7 * u) : t; pipe(pen, d, thick, u, ink, leaf); pipe(lit, d, thick, u, gules, leaf, true); }
  const room = size.h - end - 14 * u, q = Math.min(1.05 * u, room / 140, edge.clientWidth / 214), stands = q > .5 * u, foot = stands ? size.h - 134 * q : end;
  // It stands close under the pipes, or at the foot of the column when they reach far down.
  const Y = stands ? Math.min(foot, end + 10 * u) : 0, x0 = -20 * u, x1 = -6 * u, low = stands ? Y + 112 * q : end;
  if (stands) engine(more, 0, Y, q, ink, leaf, gules);
  more.strokeStyle = ink; more.fillStyle = leaf; more.lineWidth = 1.3 * u; more.beginPath(); if (stands) { more.moveTo(x0, a); more.lineTo(x1, a); more.lineTo(x1, Y + 97 * q); more.lineTo(17 * q, Y + 97 * q); more.lineTo(17 * q, low + 6 * q); more.lineTo(x0, low + 6 * q); more.closePath(); } else more.rect(x0, a, x1 - x0, low - a); more.fill(); more.stroke();
  more.save(); more.lineWidth = .7 * u; more.globalAlpha = .7; more.beginPath(); for (const f of [.5, .64, .77, .89]) { const x = x0 + (x1 - x0) * f; more.moveTo(x, a); more.lineTo(x, stands ? Y + 97 * q : low); } more.stroke(); more.restore();
  const band = (y, h, out) => { more.fillStyle = leaf; more.beginPath(); more.rect(x0 - out * u, y - h / 2, x1 - x0 + 2 * out * u, h); more.fill(); more.stroke(); }; more.lineWidth = 1.1 * u;
  for (const name of edge.querySelectorAll('.fe-year')) { const y = name.offsetTop + name.offsetHeight / 2; if (y > a + 6 * u) band(y, 5 * u, 2); } band(a, 5 * u, 3); if (!stands) band(low, 5 * u, 3);
  more.beginPath(); more.moveTo(x0, a - 2.5 * u); more.quadraticCurveTo((x0 + x1) / 2, a - 5 * u, (x0 + x1) / 2, a - 13 * u); more.quadraticCurveTo((x0 + x1) / 2, a - 5 * u, x1, a - 2.5 * u); more.fillStyle = leaf; more.fill(); more.stroke();
  const is = [...edge.querySelectorAll('i')].findIndex(isToday); if (is >= 0) { const { y, long } = days[is]; const x = long + 9 * u, r = 6.5 * u; more.fillStyle = gules; more.beginPath(); more.moveTo(long + .5 * u, y); more.lineTo(x - r * .6, y - r * .8); more.arc(x, y, r, -Math.PI * .7, Math.PI * .7); more.closePath(); more.fill(); more.stroke(); more.fillStyle = c('--ground'); more.beginPath(); more.arc(x + u, y, 2 * u, 0, TAU); more.fill(); more.stroke(); }
}

/** Beside these days, whenever their lines are drawn: at once, and while you write not before you rest. */
export function pipes(page) {
  const edge = page?.querySelector('.nt-side > .fe'); if (!edge || edge.dataset.pipes != null) return; edge.dataset.pipes = '';
  const el = kit.h('div', { class: 'pe-pipes', 'aria-hidden': 'true' }), red = kit.h('div', { class: 'pe-seen' }); edge.before(el); let was = '', soon = 0, lines = [], half = 2;
  // Which days you see changes as you move: all pipes are there in red too, and only those beside them are shown.
  const seen = () => { const all = lines.filter(([i]) => i.classList.contains('on')), on = all.map(([, y]) => y), [up, down] = [all[0], all.at(-1)].map((l) => l && l[0].previousElementSibling?.tagName !== 'I' && l[0].nextElementSibling?.tagName !== 'I' ? Math.max(half, 5 * kit.scale) : half); /* a day alone under its name is drawn larger */ red.hidden = !on.length; if (on.length) red.style.clipPath = `inset(${on[0] + .5 - up}px -99px ${edge.clientHeight - on.at(-1) - .5 - down}px -99px)`; };
  const key = () => [kit.scale, edge.clientWidth, edge.clientHeight, ...[...edge.children].map((x) => x.dataset.days ? x.dataset.days + x.style.width : x.textContent)].join();
  const now = () => {
    if (!edge.isConnected || document.documentElement.dataset.theme !== 'engine') { watch.disconnect(); sized.disconnect(); moved.disconnect(); el.remove(); delete edge.dataset.pipes; return; }
    const is = key(); if (is !== was && edge.clientWidth) { was = is; el.replaceChildren(red); red.replaceChildren(); if (edge.querySelector('i')) { draw(el, red, edge, kit.scale); el.append(red); } el.dataset.today = [...edge.querySelectorAll('i')].flatMap((i, n) => isToday(i) ? n : []).slice(0, 1).join(); }
    lines = [...edge.querySelectorAll('i')].map((i) => [i, i.offsetTop]); half = parseFloat(edge.style.getPropertyValue('--pe-gap')) / 2 + .5 || 2; seen();
  };
  const later = (ms) => { clearTimeout(soon); soon = setTimeout(now, ms); };
  const watch = new MutationObserver(() => later(was ? 700 : 0)), moved = new MutationObserver(() => { if (lines[0]?.[0].isConnected) seen(); }), sized = new ResizeObserver(() => later(0));
  watch.observe(edge, { childList: true }); moved.observe(edge, { subtree: true, attributeFilter: ['class'] }); sized.observe(edge);
}
