// Where a chapter begins, Zwischenraum darkens the room: the title is thrown on the black cloth as a lantern slide, large and with the
// light of a long exposure around it, and the sheet with the text lies below. The first letter is a photogram, mounted on the sheet.
import { h, scale } from '../../js/theme-kit.js';

const rng = (seed) => { let a = 7; for (const c of seed) a = Math.imul(a ^ c.charCodeAt(0), 16777619) >>> 0; return () => { a = (a * 1664525 + 1013904223) >>> 0; return a / 4294967296; }; };

export function opening(el, ctx) {
  const { lines } = ctx.title; if (!lines.length || ctx.surface === 'studio') return;   // there theme.css does it, as you write
  const u = scale, r = rng(ctx.seed), I = ctx.initial, dpr = Math.min(2, devicePixelRatio || 1);
  const sheet = (name, x, y, w, hi) => { const c = h('canvas', { class: name, style: { left: x + 'px', top: y + 'px', width: w + 'px', height: hi + 'px' } }); c.width = Math.max(1, Math.round(w * dpr)); c.height = Math.max(1, Math.round(hi * dpr)); const g = c.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, -x * dpr, -y * dpr); el.append(c); return g; };
  const face = getComputedStyle(el.closest('.text-head').querySelector('.text-title')), font = (px) => `${face.fontStyle} ${face.fontWeight} ${px}px ${face.fontFamily}`;

  // ---------- the slide ----------
  if (!ctx.turned) {
    const L = -ctx.room.left, R = ctx.room.right, H = Math.ceil((ctx.text?.y ?? ctx.head.h) - 40 * u), g = sheet('z-throw', L, 0, R - L, Math.max(1, H));
    // The lamp stands to the left of the title and a little above it.
    const cx = lines[0].x + lines[0].w * (.28 + r() * .3), cy = lines[0].y + lines[0].h * .42, far = Math.max(R - L, H) * .72, glow = g.createRadialGradient(cx, cy, 0, cx, cy, far);
    for (const [at, a] of [[0, .2], [.24, .12], [.55, .04], [1, 0]]) glow.addColorStop(at, `rgba(196,186,162,${a})`); g.fillStyle = glow; g.fillRect(L, 0, R - L, H);
    // The same letters again and again, a little larger and softer each time: what the plate keeps of a lamp that moved.
    g.textBaseline = 'alphabetic'; const lean = (r() - .5) * .5, times = 13;
    for (let i = times; i > 0; i--) {
      const t = i / times, k = 1 + t * .34, soft = .6 + t * 15; g.filter = `blur(${(soft * u * dpr).toFixed(1)}px)`; g.fillStyle = `rgba(222,213,192,${(.17 * (1 - t) ** 1.2 + .022).toFixed(3)})`;
      for (const l of lines) { const px = l.used, x = cx + (l.x - cx) * k, y = cy + (l.base - cy) * k + lean * t * 46 * u; g.save(); g.translate(x, y); g.scale(k, k); g.font = font(px); g.letterSpacing = face.letterSpacing; g.fillText(l.text, 0, 0); g.restore(); }
    }
    // Towards the sheet the light goes out.
    g.filter = 'none'; g.globalCompositeOperation = 'destination-out'; const out = g.createLinearGradient(0, H - 150 * u, 0, H); out.addColorStop(0, 'rgba(0,0,0,0)'); out.addColorStop(.75, 'rgba(0,0,0,.8)'); out.addColorStop(1, '#000'); g.fillStyle = out; g.fillRect(L, H - 150 * u, R - L, 150 * u + 1);
  }

  // ---------- the photogram ----------
  if (!I) return;
  const w = I.w - 12 * u, hi = I.h - 5 * u, x = I.x, y = I.y + 5 * u, pad = 12 * u, g = sheet('z-photogram', x - pad, y - pad, w + 2 * pad, hi + 2 * pad), rim = 5 * u;
  g.save(); g.shadowColor = 'rgba(0,0,0,.34)'; g.shadowBlur = 7 * u * dpr; g.shadowOffsetY = 2 * u * dpr; g.fillStyle = '#f4efe3'; g.fillRect(x, y, w, hi); g.restore();
  g.save(); g.beginPath(); g.rect(x + rim, y + rim, w - 2 * rim, hi - 2 * rim); g.clip(); const iw = w - 2 * rim, ih = hi - 2 * rim;
  const dark = g.createLinearGradient(x, y, x + w, y + hi); dark.addColorStop(0, '#23221f'); dark.addColorStop(.5, '#0c0c0b'); dark.addColorStop(1, '#191816'); g.fillStyle = dark; g.fillRect(x, y, w, hi);
  g.textBaseline = 'alphabetic'; g.font = font(100); const m = g.measureText(I.letter), gw = m.actualBoundingBoxLeft + m.actualBoundingBoxRight, gh = m.actualBoundingBoxAscent + m.actualBoundingBoxDescent, px = 100 * Math.min(iw * .74 / gw, ih * .74 / gh);
  const put = (dx, dy, k) => { g.font = font(px * k); const q = g.measureText(I.letter); g.fillText(I.letter, x + w / 2 - (q.actualBoundingBoxRight - q.actualBoundingBoxLeft) / 2 + dx, y + hi / 2 + (q.actualBoundingBoxAscent - q.actualBoundingBoxDescent) / 2 + dy); };
  const a = r() * 6.283; for (let i = 9; i > 0; i--) { const t = i / 9; g.filter = `blur(${((.8 + t * 5) * u * dpr).toFixed(1)}px)`; g.fillStyle = `rgba(214,206,186,${(.26 * (1 - t) + .05).toFixed(3)})`; put(Math.cos(a) * t * 26 * u, Math.sin(a) * t * 22 * u, 1 + t * .35); }
  g.filter = 'none'; g.fillStyle = '#f1ebdc'; put(0, 0, 1); g.restore(); el.closest('.text-head').classList.add('mounted');
}
