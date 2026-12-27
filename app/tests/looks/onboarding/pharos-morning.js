// Direction 4 (The Pharos) — Morning & That One Setup Page stills at 1920x1080.
// 1. Morning: sky lightens, engraved sea turns into the theme's paper, tower shrinks into
//    the small mark of the app beside the real navigation arriving, and the ten books stand
//    in the Library with the real marked sentence from Moby-Dick and an open line of your own.
// 2. That one page (and no more): what is on this computer already (#1358: notes, books),
//    which installed agents may help, and six small windows into real themes (choosing one
//    changes the whole morning). Each can be left alone. Zero invented prose or agent dialogue.

function drawMorningCanvas(draws) {
  function hash2(x, y) {
    const n = Math.sin(x * 127.1 + y * 311.7) * 43758.5453123;
    return n - Math.floor(n);
  }
  function vnoise(x, y) {
    const ix = Math.floor(x), iy = Math.floor(y);
    const fx = x - ix, fy = y - iy;
    const ux = fx * fx * (3 - 2 * fx), uy = fy * fy * (3 - 2 * fy);
    const a = hash2(ix, iy), b = hash2(ix + 1, iy), c = hash2(ix, iy + 1), d = hash2(ix + 1, iy + 1);
    return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
  }
  function mix(a, b, t) { return a + (b - a) * t; }

  function drawDawn(canvas) {
    const ctx = canvas.getContext('2d'), W = canvas.width, H = canvas.height;
    // Morning sky lightening directly into Mordant's damp wove paper (#F3EDDD)
    const sky = ctx.createLinearGradient(0, 0, 0, H);
    sky.addColorStop(0, '#E9DFC9');
    sky.addColorStop(0.24, '#F1EAD8');
    sky.addColorStop(0.62, '#F3EDDD');
    sky.addColorStop(1, '#EFE7D4');
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, W, H);

    // Warm golden sunrise bloom lingering along the upper-left horizon
    const dawn = ctx.createRadialGradient(W * 0.16, H * 0.14, 10, W * 0.16, H * 0.14, W * 0.52);
    dawn.addColorStop(0, 'rgba(242, 198, 128, 0.28)');
    dawn.addColorStop(0.45, 'rgba(224, 174, 108, 0.10)');
    dawn.addColorStop(1, 'rgba(243, 237, 221, 0)');
    ctx.fillStyle = dawn;
    ctx.fillRect(0, 0, W, H);

    // Subtle wove paper tooth across the whole sheet
    ctx.fillStyle = 'rgba(110, 94, 76, 0.025)';
    for (let i = 0; i < 1600; i++) {
      ctx.fillRect(hash2(i, 1.3) * W, hash2(i, 7.9) * H, 1 + hash2(i, 3.1) * 3, 1);
    }

    // Whisper-faint ghost of the monumental Pharos dissolving into morning light on the left,
    // echoing the small Pharos mark now sitting beside "Alexandria" in the top bar!
    ctx.save();
    ctx.globalAlpha = 0.065;
    const tx = W * 0.092, base = H * 0.72, s = 0.44;
    ctx.strokeStyle = '#6E5A44';
    ctx.lineWidth = 1.1;
    // Tapering square storey, octagon, colonnade, cupola, statue silhouette in drypoint outline
    ctx.beginPath();
    ctx.moveTo(tx - 82 * s, base); ctx.lineTo(tx - 62 * s, base - 290 * s);
    ctx.lineTo(tx + 62 * s, base - 290 * s); ctx.lineTo(tx + 82 * s, base);
    ctx.moveTo(tx - 48 * s, base - 300 * s); ctx.lineTo(tx - 40 * s, base - 445 * s);
    ctx.lineTo(tx + 40 * s, base - 445 * s); ctx.lineTo(tx + 48 * s, base - 300 * s);
    ctx.moveTo(tx - 30 * s, base - 455 * s); ctx.lineTo(tx - 30 * s, base - 540 * s);
    ctx.moveTo(tx + 30 * s, base - 455 * s); ctx.lineTo(tx + 30 * s, base - 540 * s);
    ctx.moveTo(tx - 32 * s, base - 540 * s);
    ctx.quadraticCurveTo(tx, base - 590 * s, tx + 32 * s, base - 540 * s);
    ctx.stroke();
    ctx.restore();

    // The engraved sea turning into the paper of the theme (fine bistre swells dissolving
    // smoothly upward into paper fibre across the lower third)
    const seaTop = Math.round(H * 0.68);
    const seaH = H - seaTop;
    for (let i = 1; i <= 54; i++) {
      const t = i / 54;
      const tp = Math.pow(t, 1.85);
      const yBase = seaTop + tp * seaH;
      const alpha = (0.03 + tp * 0.14) * (1 - tp * 0.25);
      ctx.strokeStyle = `rgba(110, 92, 72, ${alpha.toFixed(3)})`;
      ctx.lineWidth = mix(0.45, 1.05, tp);
      ctx.beginPath();
      let pen = false;
      for (let x = 0; x <= W; x += 18) {
        const gap = vnoise(x * 0.0055 + i * 0.37, i * 0.61);
        if (gap < 0.38) { pen = false; continue; }
        const y = yBase + Math.sin(x * mix(0.012, 0.0045, tp) + i * 1.13) * mix(0.5, 3.2, tp);
        if (!pen) { ctx.moveTo(x, y); pen = true; } else ctx.lineTo(x, y);
      }
      ctx.stroke();
    }
  }

  function drawOnePageBg(canvas) {
    const ctx = canvas.getContext('2d'), W = canvas.width, H = canvas.height;
    ctx.fillStyle = '#F3EDDD';
    ctx.fillRect(0, 0, W, H);
    const dawn = ctx.createRadialGradient(W * 0.12, 0, 20, W * 0.18, H * 0.08, W * 0.60);
    dawn.addColorStop(0, 'rgba(238, 198, 134, 0.22)');
    dawn.addColorStop(1, 'rgba(243, 237, 221, 0)');
    ctx.fillStyle = dawn;
    ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = 'rgba(110, 94, 76, 0.024)';
    for (let i = 0; i < 1400; i++) {
      ctx.fillRect(hash2(i, 2.7) * W, hash2(i, 9.1) * H, 1 + hash2(i, 4.3) * 3, 1);
    }
    // Whisper-faint dissolved shoreline at very bottom edge
    const seaTop = H - 72;
    for (let i = 1; i <= 14; i++) {
      const t = i / 14;
      const y = seaTop + Math.pow(t, 1.5) * 68;
      ctx.strokeStyle = `rgba(110, 92, 72, ${(0.04 + t * 0.06).toFixed(3)})`;
      ctx.lineWidth = 0.65;
      ctx.beginPath();
      for (let x = 0; x <= W; x += 24) {
        const wy = y + Math.sin(x * 0.008 + i * 1.3) * 1.4;
        if (x === 0) ctx.moveTo(x, wy); else ctx.lineTo(x, wy);
      }
      ctx.stroke();
    }
  }

  for (const d of draws) {
    const el = document.getElementById(d.id);
    if (!el) continue;
    el.width = d.w; el.height = d.h;
    if (d.fn === 'dawn') drawDawn(el);
    else if (d.fn === 'one-page') drawOnePageBg(el);
  }
}

const PHAROS_MARK_SVG = `<svg class="ph-mark" width="14" height="22" viewBox="0 0 14 22" fill="none" stroke="currentColor" stroke-width="1.15" aria-hidden="true">
  <path d="M2.5 21h9M3.5 21l1.2-9.5h4.6L10.5 21M4.8 11.5l.5-4.2h3.4l.5 4.2M5.4 7.3V3.8h3.2v3.5"/>
  <path d="M4.8 3.8Q7 1.2 9.2 3.8M7 1.6V.5"/>
  <circle cx="7" cy="5.5" r="1.0" fill="#A93E19" stroke="none"/>
</svg>`;

const BOOKS = [
  { title: 'Phaedrus', author: 'Plato', w: 36, h: 204, bg: '#C5A03D', ink: '#1D160C' },
  { title: 'The Divine Comedy', author: 'Dante', w: 50, h: 242, bg: '#3D4226', ink: '#F2E7CF' },
  { title: 'Religio Medici', author: 'Browne', w: 38, h: 212, bg: '#5E1E18', ink: '#F4E8D0' },
  { title: 'Frankenstein', author: 'Shelley', w: 44, h: 230, bg: '#9F4E26', ink: '#F8ECD4' },
  { title: 'Essays', author: 'Emerson', w: 42, h: 222, bg: '#972730', ink: '#F6E9D0' },
  { title: 'Moby-Dick', author: 'Melville', w: 66, h: 254, bg: '#1D222B', ink: '#F6EAD2', chosen: true },
  { title: 'Walden', author: 'Thoreau', w: 48, h: 232, bg: '#C7B485', ink: '#221C14' },
  { title: 'Leaves of Grass', author: 'Whitman', w: 50, h: 246, bg: '#2B3E35', ink: '#F0E4CC' },
  { title: 'Origin of Species', author: 'Darwin', w: 56, h: 226, bg: '#2E2821', ink: '#EFE3CA' },
  { title: 'Heart of Darkness', author: 'Conrad', w: 38, h: 218, bg: '#45683B', ink: '#F2E8D2' },
];

const THEME_WINDOWS = [
  {
    id: 'mordant', name: 'Mordant', active: true,
    bg: '#F3EDDD', ink: '#24201C', soft: '#6E5E4C', accent: '#A93E19', rule: '#D8CCB2',
    display: '"IM Fell Double Pica", serif', style: 'italic', body: '"Libre Caslon Text", serif',
    book: 'Moby-Dick', quote: 'Call me Ishmael. Some years ago—never mind how long precisely—',
  },
  {
    id: 'legenda', name: 'Legenda', active: false,
    bg: '#F3F3EE', ink: '#24232B', soft: '#5B5966', accent: '#2438C8', rule: '#C8C8BF',
    display: '"Bodoni Moda", serif', style: 'italic', body: '"Junicode", serif',
    book: 'Phaedrus', quote: 'My dear Phaedrus, whence come you, and whither are you going?',
  },
  {
    id: 'zwischenraum', name: 'Zwischenraum', active: false,
    bg: '#161514', ink: '#E6E0D6', soft: '#9E978B', accent: '#C85636', rule: '#34312E',
    display: '"Instrument Serif", serif', style: 'normal', body: '"IBM Plex Serif", serif',
    book: 'The Divine Comedy', quote: 'Midway upon the journey of our life I found myself within a forest dark,',
  },
  {
    id: 'proof', name: 'Progressive Proof', active: false,
    bg: '#F6F4EE', ink: '#1E1D1B', soft: '#66635C', accent: '#C43B2B', rule: '#D4D0C6',
    display: '"Newsreader", serif', style: 'normal', body: '"Newsreader", serif',
    book: 'Walden', quote: 'I went to the woods because I wished to live deliberately,',
  },
  {
    id: 'habitus', name: 'Habitus', active: false,
    bg: '#F4EFE3', ink: '#28231D', soft: '#6E6458', accent: '#3F6248', rule: '#D6CEBE',
    display: '"EB Garamond", serif', style: 'italic', body: '"EB Garamond", serif',
    book: 'Origin of Species', quote: 'There is grandeur in this view of life, with its several powers,',
  },
  {
    id: 'lucubration', name: 'Lucubration', active: false,
    bg: '#14151D', ink: '#DBD5C8', soft: '#96928A', accent: '#C49A48', rule: '#2E303D',
    display: '"Cormorant Garamond", serif', style: 'normal', body: '"Cormorant Garamond", serif',
    book: 'Religio Medici', quote: 'We carry with us the wonders we seek without us.',
  },
];

function shell({ css = '', body = '', draws = [] }) {
  return {
    html: `<!DOCTYPE html>
<html lang="en" data-theme="mordant" data-light="day">
<head>
<meta charset="utf-8">
<title>Alexandria — Morning</title>
<link rel="stylesheet" href="/ui/fonts/fonts.css">
<link rel="stylesheet" href="/ui/css/scale.css">
<link rel="stylesheet" href="/ui/themes/mordant/theme.css">
<style>
  *, *::before, *::after { box-sizing: border-box; }
  html, body { margin: 0; width: 100%; height: 100%; overflow: hidden; background: #F3EDDD; color: #24201C; font-family: "Libre Caslon Text", Georgia, serif; -webkit-font-smoothing: antialiased; }
  main#main { position: relative; width: 100vw; height: 100vh; overflow: hidden; }
  canvas.full { position: absolute; inset: 0; width: 100%; height: 100%; display: block; }
  button { font: inherit; color: inherit; background: none; border: 0; padding: 0; cursor: pointer; }

  /* Real Alexandria navigation bar arriving softly with the Pharos mark beside Alexandria */
  .top-bar {
    position: relative; z-index: 10;
    display: flex; align-items: center; justify-content: space-between;
    height: 58px; padding: 0 56px;
    border-bottom: 1px solid rgba(36, 32, 28, 0.14);
    font-family: "Alegreya", Georgia, serif; font-size: 16.5px; color: #24201C;
  }
  .tb-left { display: flex; align-items: center; gap: 30px; }
  .tb-brand {
    display: inline-flex; align-items: center; gap: 10px;
    font-family: "IM Fell Double Pica", Georgia, serif; font-style: italic; font-size: 24px; color: #24201C;
  }
  .ph-mark { color: #24201C; flex: none; }
  .tb-nav { display: flex; align-items: center; gap: 24px; color: #5E5040; }
  .tb-nav .on { color: #24201C; border-bottom: 2px solid #A93E19; padding-bottom: 3px; }
  .tb-nav .apart { margin-left: 14px; }
  .tb-tools { display: flex; align-items: center; gap: 24px; color: #5E5040; }
  ${css}
</style>
</head>
<body class="even"><main id="main">${body}</main></body>
</html>`,
    draws,
  };
}

const TOP_BAR = `
<header class="top-bar">
  <div class="tb-left">
    <span class="tb-brand">${PHAROS_MARK_SVG}<span>Alexandria</span></span>
    <nav class="tb-nav" aria-label="Places">
      <span class="on">Library</span><span>Reader</span><span>Studio</span><span>Notes</span>
      <span class="apart">Discoveries</span><span>Graph</span>
    </nav>
  </div>
  <div class="tb-tools"><span>Search</span><span>Ask</span><span>Settings</span></div>
</header>`;

export const morningStills = [
  // 1. Morning: sky lightens, sea turns into theme paper, tower becomes app mark, ten books stand in Library with their sentence and line
  {
    name: 'pharos-morning-dawn',
    build: () => shell({
      css: `
        .mn-wrap {
          position: relative; z-index: 6;
          width: min(1420px, 88vw); margin: 5.5vh auto 0;
        }
        .mn-head {
          display: flex; align-items: baseline; justify-content: space-between;
          margin-bottom: 4.5vh;
        }
        .mn-h1 {
          margin: 0; font-family: "IM Fell Double Pica", Georgia, serif;
          font-style: italic; font-weight: 400; font-size: 62px; line-height: 1; color: #24201C;
        }
        .mn-count { font-family: "Alegreya", Georgia, serif; font-style: italic; font-size: 18px; color: #6E5E4C; }

        /* The ten starter books standing cleanly on Mordant's shelf */
        .mn-shelf {
          display: flex; align-items: flex-end; justify-content: center; gap: 10px;
          padding: 0 24px 0;
          border-bottom: 1.5px solid rgba(36, 32, 28, 0.34);
        }
        .mn-book {
          position: relative; display: flex; align-items: center; justify-content: center;
          border: 1px solid rgba(36, 32, 28, 0.22);
          box-shadow: inset 3px 0 0 rgba(255, 245, 224, 0.24), inset -4px 0 6px rgba(0, 0, 0, 0.28);
        }
        .mn-book.is-on {
          transform: translateY(-16px);
          box-shadow: 0 18px 34px rgba(36, 26, 16, 0.22), inset 3px 0 0 rgba(255, 245, 224, 0.30);
          outline: 2px solid #A93E19; outline-offset: 4px;
        }
        .mn-book::before, .mn-book::after {
          content: ""; position: absolute; left: 3px; right: 3px; height: 1.5px;
          background: rgba(232, 198, 132, 0.52);
        }
        .mn-book::before { top: 20px; }
        .mn-book::after { bottom: 20px; }
        .mn-spine {
          writing-mode: vertical-rl; transform: rotate(180deg);
          font-family: "IM Fell Double Pica", Georgia, serif; font-style: italic;
          font-size: 17px; white-space: nowrap; letter-spacing: 0.01em;
        }
        .mn-ribbon {
          position: absolute; bottom: -16px; left: 50%; transform: translateX(-50%);
          width: 8px; height: 16px; background: #A93E19;
        }

        /* Below the shelf: the sentence you marked and the open line of your own page */
        .mn-below {
          margin-top: 46px;
          display: grid; grid-template-columns: minmax(0, 1.25fr) minmax(0, 1fr); gap: 72px; align-items: start;
        }
        .mn-label {
          font-family: "Alegreya", Georgia, serif; font-style: italic;
          font-size: 17px; color: #6E5E4C; margin-bottom: 12px;
        }
        .mn-quote {
          margin: 0; font-family: "Libre Caslon Text", Georgia, serif;
          font-size: 20px; line-height: 1.62; color: #24201C;
        }
        .mn-hl {
          background: rgba(224, 169, 46, 0.36); color: inherit; padding: 1px 3px;
          box-decoration-break: clone; -webkit-box-decoration-break: clone;
        }
        .mn-own {
          padding-left: 28px; border-left: 1px solid rgba(36, 32, 28, 0.18);
        }
        .mn-own-line {
          margin: 0; font-family: "Alegreya", Georgia, serif;
          font-size: 21px; line-height: 1.6; color: #5E5040; font-style: italic;
        }
        .mn-caret {
          display: inline-block; width: 2px; height: 24px; vertical-align: -4px;
          margin-right: 6px; background: #A93E19;
        }
        .mn-foot {
          position: absolute; left: 56px; right: 56px; bottom: 38px; z-index: 8;
          display: flex; justify-content: flex-end; align-items: baseline; gap: 32px;
          font-family: "Alegreya", Georgia, serif; font-size: 17.5px;
        }
        .mn-btn {
          padding: 11px 26px; background: #24201C; color: #F3EDDD; font-size: 17px;
        }
        .mn-stay {
          color: #5E5040; border-bottom: 1px solid rgba(94, 80, 64, 0.4); padding-bottom: 2px;
        }
      `,
      body: `
        <canvas id="c-dawn" class="full"></canvas>
        ${TOP_BAR}
        <section class="mn-wrap">
          <div class="mn-head">
            <h1 class="mn-h1">Library</h1>
            <span class="mn-count">Ten books · one mark</span>
          </div>
          <div class="mn-shelf">
            ${BOOKS.map((b) => `<div class="mn-book ${b.chosen ? 'is-on' : ''}" style="width:${b.w}px;height:${b.h}px;background:${b.bg};color:${b.ink};">
              <span class="mn-spine">${b.title}</span>
              ${b.chosen ? '<i class="mn-ribbon" aria-hidden="true"></i>' : ''}
            </div>`).join('')}
          </div>
          <div class="mn-below">
            <div>
              <div class="mn-label">Moby-Dick · Loomings</div>
              <p class="mn-quote"><mark class="mn-hl">Some years ago—never mind how long precisely—having little or no money in my purse, and nothing particular to interest me on shore, I thought I would sail about a little and see the watery part of the world.</mark></p>
            </div>
            <div class="mn-own">
              <div class="mn-label">Your page</div>
              <p class="mn-own-line"><span class="mn-caret" aria-hidden="true"></span>Open beside Moby-Dick</p>
            </div>
          </div>
        </section>
        <div class="mn-foot">
          <button class="mn-stay" type="button">Begin reading</button>
          <button class="mn-btn" type="button">Bring in your things</button>
        </div>
      `,
      draws: [{ id: 'c-dawn', w: 1920, h: 1080, fn: 'dawn' }],
    }),
  },

  // 2. That one page and no more: what is on this computer already, installed agents, and 6 small windows into real themes
  {
    name: 'pharos-morning-page',
    build: () => shell({
      css: `
        .op-wrap {
          position: relative; z-index: 6;
          width: min(1460px, 88vw); margin: 4.2vh auto 0;
        }
        .op-title {
          margin: 0 0 3.2vh;
          font-family: "IM Fell Double Pica", Georgia, serif;
          font-style: italic; font-weight: 400; font-size: 52px; line-height: 1.05; color: #24201C;
        }
        .op-band {
          display: grid; grid-template-columns: 248px minmax(0, 1fr); gap: 48px;
          padding: 24px 0;
          border-top: 1px solid rgba(36, 32, 28, 0.16);
          align-items: start;
        }
        .op-k {
          margin: 0;
          font-family: "IM Fell Double Pica", Georgia, serif; font-style: italic;
          font-weight: 400; font-size: 24px; line-height: 1.25; color: #24201C;
        }
        /* Band 1: What is on this computer already (#1358) */
        .op-found { display: flex; flex-direction: column; gap: 14px; }
        .op-row {
          display: flex; align-items: baseline; justify-content: space-between; gap: 24px;
          padding-bottom: 12px; border-bottom: 1px solid rgba(36, 32, 28, 0.09);
        }
        .op-row:last-child { border-bottom: 0; padding-bottom: 0; }
        .op-name {
          font-family: "IM Fell Double Pica", Georgia, serif; font-style: italic;
          font-size: 26px; color: #24201C;
        }
        .op-meta {
          margin-left: 16px; font-family: "Alegreya", Georgia, serif;
          font-size: 16.5px; color: #6E5E4C;
        }
        .op-act {
          font-family: "Alegreya", Georgia, serif; font-size: 17px; color: #A93E19;
          border-bottom: 1.5px solid #A93E19; padding-bottom: 2px; white-space: nowrap;
        }
        .op-quiet {
          font-family: "Alegreya", Georgia, serif; font-size: 16.5px; color: #6E5E4C;
          border-bottom: 1px solid rgba(110, 94, 76, 0.4); padding-bottom: 2px;
        }

        /* Band 2: Installed agents (plain typography, agent inks, no invented dialogue) */
        .op-agents { display: flex; flex-wrap: wrap; gap: 48px; align-items: baseline; }
        .op-ag { display: flex; align-items: baseline; gap: 14px; font-size: 18px; }
        .op-ag-box {
          display: inline-block; width: 16px; height: 16px; vertical-align: -2px;
          border: 1.5px solid currentColor;
        }
        .op-ag-name { font-family: "Alegreya", Georgia, serif; font-size: 21px; font-weight: 500; }
        .op-ag-st { font-family: "Alegreya", Georgia, serif; font-size: 16px; color: #6E5E4C; }

        /* Band 3: Six small windows into real themes (square corners, real classic openings) */
        .op-looks {
          display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 18px;
        }
        .op-win {
          padding: 18px 20px 20px; text-align: left;
          border: 1px solid var(--r); background: var(--bg); color: var(--ink);
          display: flex; flex-direction: column; gap: 8px;
          min-height: 152px;
        }
        .op-win.is-on { outline: 2px solid #A93E19; outline-offset: 3px; }
        .op-win-head {
          display: flex; justify-content: space-between; align-items: baseline;
          border-bottom: 1px solid var(--r); padding-bottom: 6px;
        }
        .op-win-name { font-size: 22px; line-height: 1.1; }
        .op-win-book { font-size: 15px; color: var(--soft); font-style: italic; }
        .op-win-text { margin: 2px 0 0; font-size: 16px; line-height: 1.48; }

        .op-foot {
          position: absolute; left: 56px; right: 56px; bottom: 36px; z-index: 8;
          display: flex; justify-content: flex-end; align-items: baseline; gap: 32px;
          font-family: "Alegreya", Georgia, serif; font-size: 17.5px;
        }
        .op-go { padding: 12px 28px; background: #24201C; color: #F3EDDD; font-size: 17.5px; }
      `,
      body: `
        <canvas id="c-onepage" class="full"></canvas>
        ${TOP_BAR}
        <section class="op-wrap">
          <h1 class="op-title">Make it yours</h1>

          <div class="op-band">
            <h2 class="op-k">On this computer</h2>
            <div class="op-found">
              <div class="op-row">
                <div><span class="op-name">Marrow Sound Vault</span><span class="op-meta">Obsidian</span></div>
                <button class="op-act" type="button">Bring in</button>
              </div>
              <div class="op-row">
                <div><span class="op-name">Calibre Library</span><span class="op-meta">Calibre</span></div>
                <button class="op-act" type="button">Bring in</button>
              </div>
              <div><button class="op-quiet" type="button">Another folder</button></div>
            </div>
          </div>

          <div class="op-band">
            <h2 class="op-k">Who may help</h2>
            <div class="op-agents">
              <div class="op-ag" style="color:#274764;">
                <span class="op-ag-box" aria-hidden="true"></span>
                <span class="op-ag-name">Claude Code</span>
                <span class="op-ag-st">Installed</span>
              </div>
              <div class="op-ag" style="color:#27483B;">
                <span class="op-ag-box" aria-hidden="true"></span>
                <span class="op-ag-name">Codex</span>
                <span class="op-ag-st">Installed</span>
              </div>
              <div class="op-ag" style="color:#6E5E4C;">
                <span class="op-ag-name">Antigravity</span>
                <span class="op-ag-st">Not installed</span>
              </div>
            </div>
          </div>

          <div class="op-band">
            <h2 class="op-k">The look</h2>
            <div class="op-looks">
              ${THEME_WINDOWS.map((w) => `
              <button class="op-win ${w.active ? 'is-on' : ''}" type="button"
                style="--bg:${w.bg};--ink:${w.ink};--soft:${w.soft};--r:${w.rule};font-family:${w.body};">
                <div class="op-win-head">
                  <span class="op-win-name" style="font-family:${w.display};font-style:${w.style};">${w.name}</span>
                  <span class="op-win-book">${w.book}</span>
                </div>
                <p class="op-win-text">${w.quote}</p>
              </button>`).join('')}
            </div>
          </div>
        </section>

        <div class="op-foot">
          <button class="op-quiet" type="button">Leave all as they are</button>
          <button class="op-go" type="button">Open your library</button>
        </div>
      `,
      draws: [{ id: 'c-onepage', w: 1920, h: 1080, fn: 'one-page' }],
    }),
  },
];

export async function captureMorningStills({ page, shot }) {
  for (const still of morningStills) {
    const { html, draws } = still.build();
    await page.setContent(html, { waitUntil: 'load' });
    await page.evaluate(async () => {
      await Promise.all([
        document.fonts.ready,
        document.fonts.load('italic 400 56px "IM Fell Double Pica"'),
        document.fonts.load('400 20px "Libre Caslon Text"'),
        document.fonts.load('italic 400 20px "Alegreya"'),
        document.fonts.load('italic 400 22px "Bodoni Moda"'),
        document.fonts.load('400 18px "Junicode"'),
        document.fonts.load('400 22px "Instrument Serif"'),
        document.fonts.load('400 22px "Newsreader"'),
        document.fonts.load('italic 400 22px "EB Garamond"'),
        document.fonts.load('400 22px "Cormorant Garamond"'),
      ]).catch(() => {});
    });
    if (draws.length) await page.evaluate(drawMorningCanvas, draws);
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    await shot(still.name);
  }
}
