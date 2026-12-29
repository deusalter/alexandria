// Legenda's left bar face: hand-hatched coloured-pencil ribbon shifting through the bestiary genera,
// wet Admiralty blue fathom corner mark (┌) and diagonal pencil hatching kept light where the active word stands,
// plus tiny blue conservator cross-stitches at the structural seams.
const tok = (cs, name, fb) => cs.getPropertyValue(name).trim() || fb;

export function bar(host, ctx) {
  const { w, h, u, night, surface, active, places, tools } = ctx;
  const dpr = Math.min(2, devicePixelRatio || 1);
  let c = host.querySelector('canvas.lg-bar-face');
  if (!c) {
    c = document.createElement('canvas');
    c.className = 'lg-bar-face';
    c.setAttribute('aria-hidden', 'true');
    host.replaceChildren(c);
  }
  const cw = Math.round(w * dpr), ch = Math.round(h * dpr);
  if (c.width !== cw || c.height !== ch) {
    c.width = cw;
    c.height = ch;
    c.style.width = w + 'px';
    c.style.height = h + 'px';
  }
  const g = c.getContext('2d');
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.clearRect(0, 0, w, h);

  const cs = getComputedStyle(document.documentElement);
  const blue = tok(cs, '--p-you', night ? '#8D9CFF' : '#2438C8');
  const tomato = tok(cs, '--lg-tomato', '#E2452B');
  const cerulean = tok(cs, '--lg-cerulean', '#39A3DC');
  const yolk = tok(cs, '--lg-yolk', night ? '#F3CD2B' : '#C99A0B');
  const pink = tok(cs, '--lg-pink', '#D98682');
  const leaf = tok(cs, '--lg-leaf', '#57AB48');

  let s = 189406;
  const rnd = () => ((s = Math.imul(s ^ (s >>> 15), 2246822507) >>> 0) / 4294967296);

  // 1. Hand-hatched coloured-pencil ribbon along the outer right edge (strictly inside outer 9px -> 0px text shift)
  const ribbonW = Math.max(6, Math.round(8 * u));
  const ribbonX = w - ribbonW - 1;
  const genera = [
    [0.02, 0.18, tomato],
    [0.18, 0.38, cerulean],
    [0.38, 0.60, yolk],
    [0.60, 0.80, pink],
    [0.80, 0.98, leaf],
  ];
  g.lineCap = 'round';
  for (const [f0, f1, col] of genera) {
    const y0 = Math.round(h * f0), y1 = Math.round(h * f1);
    g.strokeStyle = col;
    for (let y = y0; y < y1; y += 2.6 + rnd() * 1.4) {
      const x0 = ribbonX + (rnd() - 0.5) * 1.5;
      const x1 = w - 2 + (rnd() - 0.5) * 1.2;
      const bow = (rnd() - 0.5) * 1.5;
      g.globalAlpha = (night ? 0.28 : 0.34) + rnd() * (night ? 0.28 : 0.26);
      g.lineWidth = 1.05 + rnd() * 0.65;
      g.beginPath();
      g.moveTo(x0, y + 2);
      g.quadraticCurveTo((x0 + x1) / 2, y + bow, x1, y - 2);
      g.stroke();
    }
  }
  g.globalAlpha = 1;

  // 2. Active place: diagonal coloured-pencil hatching kept MUCH lighter behind the active word,
  // blooming naturally after the word with a ragged hand-lifted right edge, plus wet blue fathom mark (┌).
  if (active) {
    const activeCol =
      surface === 'studio' ? yolk
      : surface === 'human-memory' ? pink
      : surface === 'graph' ? leaf
      : surface === 'reader' ? cerulean
      : blue;
    const xStart = Math.max(18, active.textLeft - 2);
    const xEnd = Math.min(ribbonX - Math.round(14 * u), active.resumeLeft != null ? active.resumeLeft - 8 : ribbonX - Math.round(14 * u));
    const wordLo = active.textLeft - 5;
    const wordHi = active.textRight + 8;

    g.strokeStyle = activeCol;
    for (let x = xStart; x < xEnd; x += 3.1 + rnd() * 1.1) {
      const t = (x - xStart) / Math.max(1, xEnd - xStart);
      const tailFade = Math.max(0, 1 - Math.pow(t, 1.45));
      // Keep strokes whisper-light where the active word stands, richer cleanly after the word
      const overWord = x >= wordLo && x <= wordHi;
      const wordScale = overWord ? 0.24 : 1;
      const topOff = (rnd() - 0.4) * 3.5;
      const botOff = (rnd() - 0.4) * 3.5;
      const baseAlpha = night ? (0.17 + rnd() * 0.14) : (0.15 + rnd() * 0.13);
      g.globalAlpha = baseAlpha * tailFade * wordScale;
      g.lineWidth = (overWord ? 1.05 : 1.45) + rnd() * 0.65;
      g.beginPath();
      g.moveTo(x - 3.5, active.bottom - 4 + botOff);
      g.quadraticCurveTo(x + 2, active.mid + (rnd() - 0.5) * 2, x + 6.5, active.top + 4 + topOff);
      g.stroke();
    }
    g.globalAlpha = 1;

    // Wet Admiralty blue fathom corner glyph (┌) at left gutter
    g.strokeStyle = blue;
    g.lineWidth = Math.max(1.5, 1.7 * Math.min(1.2, u));
    g.lineCap = 'round';
    g.beginPath();
    g.moveTo(9, active.bottom - 5);
    g.lineTo(9, active.top + 6);
    g.moveTo(9, active.top + 11);
    g.lineTo(16, active.top + 8);
    g.stroke();
  }

  // 3. Tiny blue conservator cross-stitches (×) in the left margin at the four structural seams
  const stitch = (x, y) => {
    g.strokeStyle = blue;
    g.globalAlpha = night ? 0.65 : 0.58;
    g.lineWidth = 1.1;
    g.beginPath();
    g.moveTo(x - 2.4, y - 2.4);
    g.lineTo(x + 2.4, y + 2.4);
    g.moveTo(x - 2.4, y + 2.4);
    g.lineTo(x + 2.4, y - 2.4);
    g.stroke();
    g.globalAlpha = 1;
  };
  stitch(9, Math.round(22 * u));
  stitch(9, places.bottom);
  stitch(9, tools.top);
  stitch(9, h - Math.round(18 * u));
}
