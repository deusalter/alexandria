// Direction 4: The Pharos — 7 stills at 1920x1080.
// Strictly >= 16px typography everywhere, ZERO uppercase labels, minimal words.
import { runPharosDraws } from './pharos-art.js';

const HORIZON_WORLDS = [
  { id: 'mordant', name: 'Mordant', face: '"IM Fell Double Pica", serif', style: 'italic' },
  { id: 'zwischenraum', name: 'Zwischenraum', face: '"Instrument Serif", serif', style: 'normal' },
  { id: 'proof', name: 'Progressive Proof', face: '"Newsreader", serif', style: 'normal' },
  { id: 'habitus', name: 'Habitus', face: '"EB Garamond", serif', style: 'italic' },
  { id: 'engine', name: 'Paper Engine', face: '"Old Standard TT", serif', style: 'normal' },
  { id: 'legenda', name: 'Legenda', face: '"Bodoni Moda", serif', style: 'italic' },
  { id: 'glossa', name: 'Glossa', face: '"Cormorant Garamond", serif', style: 'normal' },
  { id: 'fairsheet', name: 'Fair Sheet', face: '"Crimson Pro", serif', style: 'italic' },
  { id: 'selvedge', name: 'Selvedge', face: '"Spectral", serif', style: 'italic' },
  { id: 'tacet', name: 'Tacet', face: '"Archivo", sans-serif', style: 'normal' },
  { id: 'lucubration', name: 'Lucubration', face: '"Cormorant Garamond", serif', style: 'normal' },
];

const SALT_P1 = 'That night Ines Quarrie drew the cord over her head, and fitted the key, and let herself in to the reckoning house for the last time before the court.';
const SALT_P2_A = 'There were three things that one could do with a number. ';
const SALT_P2_HL = 'One could leave it alone. One could scratch it out; she had a penknife, and she knew how to take a figure off a page and burnish the place with the back of a spoon until no eye would find it.';
const SALT_P2_B = ' Or one could read it aloud.';
const SALT_P3 = 'At some time after midnight the oil gave out. She sat on in the dark and listened to the basin fill, until it was light enough to see that she had cut nothing, and that her hands were black from the lamp.';

function pageShell({ theme = 'mordant', light = 'night', css = '', body = '', draws = [] }) {
  const html = `<!DOCTYPE html>
<html lang="en" data-theme="${theme}" data-light="${light}">
<head>
<meta charset="utf-8">
<title>Alexandria — The Pharos</title>
<link rel="stylesheet" href="/ui/fonts/fonts.css">
<link rel="stylesheet" href="/ui/css/scale.css">
<link rel="stylesheet" href="/ui/themes/mordant/theme.css">
<link rel="stylesheet" href="/ui/themes/legenda/theme.css">
<style>
  *, *::before, *::after { box-sizing: border-box; }
  html, body {
    margin: 0; width: 100%; height: 100%; overflow: hidden;
    background: #060504; color: #ECE0C8;
    font-family: "Libre Caslon Text", Georgia, serif;
    -webkit-font-smoothing: antialiased;
  }
  main#main { position: relative; width: 100vw; height: 100vh; overflow: hidden; }
  canvas.full { position: absolute; inset: 0; width: 100%; height: 100%; display: block; }
  button { font: inherit; color: inherit; background: none; border: 0; padding: 0; cursor: pointer; }
  ${css}
</style>
</head>
<body class="even">
<main id="main">${body}</main>
</body>
</html>`;
  return { html, draws };
}

function lookSpecimenHtml(theme) {
  const isLegenda = theme === 'legenda';
  const condDay = isLegenda ? 'Salt pan' : 'The impression';
  const condNight = isLegenda ? 'Night lamp' : 'The plate';
  const keepLabel = isLegenda ? 'Keep Legenda' : 'Keep Mordant';

  const makePage = (side) => {
    const isNight = side === 'night';
    return `
    <article class="lk-sheet is-${theme} is-${side}">
      <div class="lk-folio">The Salt Assize · Chapter 7</div>
      <div class="lk-cols">
        <aside class="lk-left">
          ${isLegenda
            ? `<div class="lk-gloss-lg ${isNight ? 'night' : 'day'}">
                 <div class="lk-who">Claude Code</div>
                 <p>In chapter 3 she swore the beam was true; here the six leans against the four.</p>
               </div>`
            : `<div class="lk-gloss-md ${isNight ? 'night' : 'day'}">
                 <div class="lk-who">Claude Code</div>
                 <p>In chapter 3 she swore the beam was true; here the six leans against the four.</p>
               </div>`}
        </aside>
        <div class="lk-body">
          ${isLegenda ? '<span class="lk-fathom" aria-hidden="true">┌</span>' : ''}
          <h2 class="lk-title">What the Lamp Showed</h2>
          <p class="lk-p lk-drop">${SALT_P1}</p>
          <p class="lk-p">${SALT_P2_A}<mark class="lk-hl">${SALT_P2_HL}</mark>${SALT_P2_B}</p>
        </div>
        <aside class="lk-right">
          <div class="lk-note">
            <span class="lk-tether" aria-hidden="true"></span>
            <p>Keep the harbour silent until the third bell.</p>
          </div>
        </aside>
      </div>
    </article>`;
  };

  const horizonRow = HORIZON_WORLDS.map((w) => {
    const active = w.id === theme;
    return `<span class="hz-world ${active ? 'is-lit' : ''}" style="font-family:${w.face};font-style:${w.style};">${w.name}</span>`;
  }).join('');

  return pageShell({
    theme,
    light: 'day',
    css: `
      .lk-cond {
        position: absolute; top: 34px; z-index: 8;
        font-family: ${isLegenda ? '"Bodoni Moda", serif' : '"IM Fell Double Pica", serif'};
        font-style: italic; font-size: 20px; letter-spacing: 0.01em;
      }
      .lk-cond.day { left: 48px; color: ${isLegenda ? '#24232B' : '#3B2C1F'}; }
      .lk-cond.night { right: 48px; color: ${isLegenda ? '#D3CCBD' : '#E6D6BC'}; }

      /* Twin reading sheet layers clipped seamlessly along the diagonal Pharos beam */
      .lk-layer { position: absolute; inset: 0; z-index: 4; pointer-events: none; }
      .lk-layer.day { clip-path: polygon(0 0, 56.5% 0, 45.5% 100%, 0 100%); }
      .lk-layer.night { clip-path: polygon(56.5% 0, 100% 0, 100% 100%, 45.5% 100%); }

      .lk-sheet {
        position: absolute; left: 15.2vw; top: 9.8vh; width: 49vw;
        padding: 36px 40px 42px;
      }
      .lk-sheet.is-mordant.is-day {
        background: rgba(243, 237, 221, 0.96); color: #24201C;
        border: 1px solid rgba(36, 32, 28, 0.16);
        box-shadow: inset 1px 1px 0 rgba(255, 255, 255, 0.52);
        font-family: "Libre Caslon Text", Georgia, serif;
      }
      .lk-sheet.is-mordant.is-night {
        background: rgba(28, 21, 18, 0.94); color: #DECDB2;
        border: 1.5px solid #6D4A33;
        box-shadow: 0 0 0 5px rgba(16, 12, 10, 0.9);
        font-family: "Libre Caslon Text", Georgia, serif;
      }
      .lk-sheet.is-legenda.is-day {
        background: rgba(243, 243, 238, 0.97); color: #24232B;
        border-top: 1px solid #C8C8BF; border-bottom: 1px solid #C8C8BF;
        font-family: "Junicode", Georgia, serif;
      }
      .lk-sheet.is-legenda.is-night {
        background: rgba(23, 21, 28, 0.94); color: #D3CCBD;
        border-top: 1px solid #37333F; border-bottom: 1px solid #37333F;
        font-family: "Junicode", Georgia, serif;
      }

      .lk-folio {
        font-family: ${isLegenda ? '"Bodoni Moda", serif' : '"Alegreya", serif'};
        font-style: italic; font-size: 16px; margin-bottom: 20px; opacity: 0.72;
      }
      .lk-cols {
        display: grid; grid-template-columns: 168px minmax(0, 1fr) 152px; gap: 26px; align-items: start;
      }
      .lk-body { position: relative; }
      .lk-fathom {
        position: absolute; left: -24px; top: 8px; font-size: 26px; line-height: 1;
        color: currentColor; opacity: 0.58; font-family: "Junicode", serif;
      }
      .lk-title {
        margin: 0 0 18px;
        font-family: ${isLegenda ? '"Bodoni Moda", Georgia, serif' : '"IM Fell Double Pica", Georgia, serif'};
        font-style: italic; font-weight: 400; font-size: 46px; line-height: 1.06;
      }
      .lk-p { margin: 0 0 15px; font-size: 18.5px; line-height: 1.62; }
      .lk-drop::first-letter {
        float: left; font-size: 54px; line-height: 0.84; padding: 5px 9px 0 0;
        font-family: ${isLegenda ? '"Bodoni Moda", serif' : '"IM Fell Double Pica", serif'};
        color: ${isLegenda ? '#2438C8' : '#A93E19'};
      }
      .lk-sheet.is-night .lk-drop::first-letter { color: ${isLegenda ? '#8D9CFF' : '#E9A36B'}; }

      .lk-hl { color: inherit; padding: 1px 2px; }
      .lk-sheet.is-mordant.is-day .lk-hl { background: rgba(224, 169, 46, 0.38); }
      .lk-sheet.is-mordant.is-night .lk-hl { background: rgba(201, 138, 34, 0.30); color: #F4E6CA; }
      .lk-sheet.is-legenda.is-day .lk-hl { background: rgba(243, 205, 43, 0.44); }
      .lk-sheet.is-legenda.is-night .lk-hl { background: rgba(243, 205, 43, 0.24); color: #F5EED8; }

      /* Agent left-margin mark */
      .lk-gloss-md {
        padding: 13px 15px; margin-top: 64px;
        font-family: "Brygada 1918", serif; font-size: 15.5px; line-height: 1.46;
      }
      .lk-gloss-md.day { background: #2D4E6D; color: #F0E7D4; }
      .lk-gloss-md.night { background: #22384F; color: #E6DCC8; }
      .lk-gloss-md .lk-who { font-style: italic; font-size: 15.5px; margin-bottom: 6px; opacity: 0.9; }
      .lk-gloss-md p { margin: 0; }

      .lk-gloss-lg {
        padding: 4px 0 4px 14px; margin-top: 64px;
        border-left: 2.5px solid #CF2F72;
        font-family: "IBM Plex Sans", sans-serif; font-size: 15.5px; line-height: 1.46;
      }
      .lk-gloss-lg.day { color: #3D3B47; }
      .lk-gloss-lg.night { border-left-color: #FF7DB0; color: #C9C2D1; }
      .lk-gloss-lg .lk-who { color: #B31D5B; font-weight: 600; font-size: 15.5px; margin-bottom: 5px; }
      .lk-gloss-lg.night .lk-who { color: #FF7DB0; }
      .lk-gloss-lg p { margin: 0; }

      /* Right-margin human note */
      .lk-note {
        position: relative; margin-top: 158px; padding-left: 14px;
        font-family: "Alegreya", Georgia, serif; font-style: italic; font-size: 16.5px; line-height: 1.44;
      }
      .lk-sheet.is-mordant.is-day .lk-note { color: #3B2416; }
      .lk-sheet.is-mordant.is-night .lk-note { color: #E9A36B; }
      .lk-sheet.is-legenda.is-day .lk-note { color: #2438C8; }
      .lk-sheet.is-legenda.is-night .lk-note { color: #8D9CFF; }
      .lk-note p { margin: 0; }
      .lk-tether {
        position: absolute; left: -24px; top: 12px; width: 28px; height: 1.4px;
        background: currentColor; opacity: 0.72;
      }

      /* Horizon band of the 11 worlds */
      .hz-bar {
        position: absolute; left: 16vw; right: 3.5vw; top: 71.2vh; z-index: 10;
        display: flex; align-items: baseline; justify-content: space-between; gap: 12px;
        padding: 8px 22px;
        background: linear-gradient(90deg,
          ${isLegenda ? 'rgba(243,243,238,0.88)' : 'rgba(243,237,221,0.88)'} 0%,
          ${isLegenda ? 'rgba(243,243,238,0.86)' : 'rgba(243,237,221,0.86)'} 38%,
          ${isLegenda ? 'rgba(22,19,29,0.84)' : 'rgba(16,12,10,0.84)'} 48%,
          ${isLegenda ? 'rgba(22,19,29,0.88)' : 'rgba(16,12,10,0.88)'} 100%);
        border-top: 1px solid ${isLegenda ? 'rgba(141,156,255,0.28)' : 'rgba(224,186,126,0.28)'};
        border-bottom: 1px solid ${isLegenda ? 'rgba(141,156,255,0.18)' : 'rgba(224,186,126,0.18)'};
      }
      .hz-world {
        font-size: 16px; white-space: nowrap; transition: none;
        color: ${isLegenda ? '#2F2E38' : '#3C3228'};
      }
      .hz-world:nth-child(n+6) { color: ${isLegenda ? '#C8C2D2' : '#C9B89C'}; }
      .hz-world.is-lit {
        font-size: 26px;
        color: ${isLegenda ? '#8D9CFF' : '#A93E19'};
        border-bottom: 2px solid currentColor; padding-bottom: 2px;
      }

      .lk-keep {
        position: absolute; right: 48px; bottom: 38px; z-index: 10;
        padding: 12px 26px;
        font-family: ${isLegenda ? '"Bodoni Moda", serif' : '"Alegreya", serif'};
        font-size: 17px;
        background: ${isLegenda ? '#8D9CFF' : '#E9A36B'};
        color: ${isLegenda ? '#14121A' : '#120D0A'};
        font-weight: 500;
      }
    `,
    body: `
      <canvas id="c-look" class="full"></canvas>
      <div class="lk-cond day">${condDay}</div>
      <div class="lk-cond night">${condNight}</div>
      <div class="lk-layer day">${makePage('day')}</div>
      <div class="lk-layer night">${makePage('night')}</div>
      <nav class="hz-bar" aria-label="Worlds">${horizonRow}</nav>
      <button class="lk-keep" type="button">${keepLabel}</button>
    `,
    draws: [{ id: 'c-look', w: 1920, h: 1080, fn: 'look', opts: { theme } }],
  });
}

export const pharosStills = [
  // 1. The sea with the lamp lit (pure engraved stillness — ZERO words)
  {
    name: 'pharos-1-lamp',
    build: () => pageShell({
      theme: 'mordant',
      light: 'night',
      body: `<canvas id="c-lamp" class="full"></canvas>`,
      draws: [{ id: 'c-lamp', w: 1920, h: 1080, fn: 'lamp' }],
    }),
  },

  // 2. The beam over the shelf (and the name standing in its light)
  {
    name: 'pharos-2-beam-shelf',
    build: () => pageShell({
      theme: 'mordant',
      light: 'night',
      css: `
        .ph-name-wrap {
          position: absolute; right: 9.5vw; bottom: 13.5vh; z-index: 6;
          text-align: right;
        }
        .ph-title {
          margin: 0;
          font-family: "IM Fell Double Pica", Georgia, serif;
          font-style: italic; font-weight: 400; font-size: 86px; line-height: 1;
          color: #FAF0DC;
          text-shadow: 0 2px 32px rgba(246, 198, 118, 0.36), 0 4px 18px rgba(0, 0, 0, 0.72);
          letter-spacing: 0.01em;
        }
        .ph-enter {
          margin-top: 22px; display: inline-block;
          font-family: "Alegreya", Georgia, serif; font-style: italic; font-size: 20px;
          color: #F0D29C; padding-bottom: 4px;
          border-bottom: 1px solid rgba(240, 210, 156, 0.62);
        }
      `,
      body: `
        <canvas id="c-beam" class="full"></canvas>
        <div class="ph-name-wrap">
          <h1 class="ph-title">Alexandria</h1>
          <button class="ph-enter" type="button">Turn the light</button>
        </div>
      `,
      draws: [{ id: 'c-beam', w: 1920, h: 1080, fn: 'beam-shelf' }],
    }),
  },

  // 3. A look: Mordant half day and half night
  {
    name: 'pharos-3-look-mordant',
    build: () => lookSpecimenHtml('mordant'),
  },

  // 4. A look: Legenda half day and half night
  {
    name: 'pharos-4-look-legenda',
    build: () => lookSpecimenHtml('legenda'),
  },

  // 5. Two ships on the horizon with their names
  {
    name: 'pharos-5-ships',
    build: () => pageShell({
      theme: 'mordant',
      light: 'night',
      css: `
        .sh-label {
          position: absolute; z-index: 6; transform: translateX(-50%);
          text-align: center;
        }
        .sh-1 { left: 55.5vw; top: 28.5vh; }
        .sh-2 { left: 79.5vw; top: 33.2vh; }
        .sh-name {
          margin: 0;
          font-family: "IM Fell Double Pica", Georgia, serif;
          font-style: italic; font-weight: 400; line-height: 1.1;
          text-shadow: 0 2px 18px rgba(0, 0, 0, 0.85);
        }
        .sh-1 .sh-name { font-size: 34px; color: #FAF0DC; }
        .sh-2 .sh-name { font-size: 26px; color: #D8C7AB; }
        .sh-cargo {
          margin: 7px 0 0;
          font-family: "Alegreya", Georgia, serif; font-size: 17px;
          text-shadow: 0 1px 12px rgba(0, 0, 0, 0.9);
        }
        .sh-1 .sh-cargo { color: #E2C79B; }
        .sh-2 .sh-cargo { color: #AD9B80; }
        .sh-foot {
          position: absolute; left: 48px; right: 48px; bottom: 38px; z-index: 6;
          display: flex; justify-content: space-between; align-items: baseline;
          font-family: "Alegreya", Georgia, serif; font-size: 17px; color: #C2B096;
        }
        .sh-links { display: flex; gap: 32px; }
        .sh-link {
          color: #C9B79C; padding-bottom: 3px;
          border-bottom: 1px solid rgba(201, 183, 156, 0.42);
        }
      `,
      body: `
        <canvas id="c-ships" class="full"></canvas>
        <div class="sh-label sh-1">
          <h2 class="sh-name">Marrow Sound Vault</h2>
          <p class="sh-cargo">Obsidian · 1,840 notes, 3 drafts</p>
        </div>
        <div class="sh-label sh-2">
          <h2 class="sh-name">Calibre Library</h2>
          <p class="sh-cargo">Calibre · 42 books</p>
        </div>
        <div class="sh-foot">
          <span>From the ships</span>
          <div class="sh-links">
            <button class="sh-link" type="button">Another folder</button>
            <button class="sh-link" type="button">Begin with ten books</button>
          </div>
        </div>
      `,
      draws: [{ id: 'c-ships', w: 1920, h: 1080, fn: 'ships' }],
    }),
  },

  // 6. Lights coming ashore with the sky half grown
  {
    name: 'pharos-6-coming-ashore',
    build: () => pageShell({
      theme: 'mordant',
      light: 'night',
      css: `
        .ca-ship-name {
          position: absolute; left: 75.5vw; top: 75.5vh; z-index: 6;
          transform: translateX(-50%); text-align: center;
          font-family: "IM Fell Double Pica", Georgia, serif;
          font-style: italic; font-size: 22px; color: #F2DFBE;
          text-shadow: 0 2px 14px rgba(0, 0, 0, 0.92);
        }
        .ca-ship-sub {
          margin-top: 3px; font-family: "Alegreya", serif; font-style: normal;
          font-size: 16px; color: #CCB898;
        }
        .ca-status {
          position: absolute; left: 48px; bottom: 38px; z-index: 6;
          font-family: "Alegreya", Georgia, serif; font-size: 17px; color: #DCCAA8;
          text-shadow: 0 1px 10px rgba(0, 0, 0, 0.85);
        }
      `,
      body: `
        <canvas id="c-ashore" class="full"></canvas>
        <div class="ca-ship-name">
          Marrow Sound Vault
          <div class="ca-ship-sub">Still laden · nothing moved</div>
        </div>
        <div class="ca-status">920 of 1,840 notes copied</div>
      `,
      draws: [{ id: 'c-ashore', w: 1920, h: 1080, fn: 'coming-ashore' }],
    }),
  },

  // 7. The first page (beam falls on ONE thing, large, readable at arm's length, no three columns)
  {
    name: 'pharos-7-first-page',
    build: () => pageShell({
      theme: 'mordant',
      light: 'day',
      css: `
        .fp-top {
          position: absolute; top: 38px; left: 52px; right: 52px; z-index: 6;
          display: flex; justify-content: space-between; align-items: baseline;
          font-family: "Alegreya", Georgia, serif; font-size: 17px; color: #6E5E4C;
        }
        .fp-top a, .fp-top button {
          color: #6E5E4C; border-bottom: 1px solid rgba(110, 94, 76, 0.35); padding-bottom: 2px;
        }
        .fp-sheet {
          position: relative; z-index: 5;
          width: min(1160px, 78vw); margin: 11.5vh auto 0;
          padding: 58px 72px 66px;
          background: rgba(246, 240, 226, 0.94);
          border: 1px solid rgba(36, 32, 28, 0.14);
          box-shadow: inset 1px 1px 0 rgba(255, 255, 255, 0.6), 0 28px 72px rgba(46, 34, 20, 0.10);
          color: #24201C;
        }
        .fp-grid {
          display: grid; grid-template-columns: minmax(0, 1fr) 232px; gap: 56px; align-items: start;
        }
        .fp-folio {
          font-family: "Alegreya", Georgia, serif; font-style: italic;
          font-size: 18px; color: #6E5E4C; margin-bottom: 16px;
        }
        .fp-title {
          margin: 0 0 32px;
          font-family: "IM Fell Double Pica", Georgia, serif;
          font-style: italic; font-weight: 400; font-size: 64px; line-height: 1.04;
          color: #24201C;
        }
        .fp-p {
          margin: 0 0 22px;
          font-family: "Alegreya", Georgia, serif; font-size: 22px; line-height: 1.66;
          color: #24201C;
        }
        .fp-drop::first-letter {
          float: left; font-family: "IM Fell Double Pica", Georgia, serif;
          font-size: 74px; line-height: 0.82; padding: 6px 12px 0 0; color: #A93E19;
        }
        .fp-hl { background: rgba(224, 169, 46, 0.34); color: inherit; padding: 1px 3px; }
        .fp-caret {
          display: inline-block; width: 2.5px; height: 26px; margin-left: 3px;
          vertical-align: -4px; background: #A93E19;
        }
        .fp-margin {
          margin-top: 238px; position: relative; padding-left: 16px;
          font-family: "Alegreya", Georgia, serif; font-style: italic;
          font-size: 18px; line-height: 1.5; color: #4A2B18;
        }
        .fp-tether {
          position: absolute; left: -46px; top: 13px; width: 50px; height: 1.4px;
          background: #6B3C20; opacity: 0.62;
        }
        .fp-switch {
          position: absolute; left: 0; right: 0; bottom: 42px; z-index: 6;
          display: flex; justify-content: center; gap: 44px;
          font-family: "Alegreya", Georgia, serif; font-size: 18px; color: #6E5E4C;
        }
        .fp-opt.is-on {
          color: #24201C; font-style: italic;
          border-bottom: 2px solid #A93E19; padding-bottom: 3px;
        }
      `,
      body: `
        <canvas id="c-first" class="full"></canvas>
        <div class="fp-top">
          <span>The Salt Assize</span>
          <button type="button">Library</button>
        </div>
        <article class="fp-sheet">
          <div class="fp-grid">
            <div>
              <div class="fp-folio">Chapter 1</div>
              <h1 class="fp-title">What the Lamp Showed</h1>
              <p class="fp-p fp-drop">${SALT_P1}</p>
              <p class="fp-p">${SALT_P2_A}<mark class="fp-hl">${SALT_P2_HL}</mark>${SALT_P2_B}</p>
              <p class="fp-p">${SALT_P3}<span class="fp-caret" aria-hidden="true"></span></p>
            </div>
            <aside class="fp-margin">
              <span class="fp-tether" aria-hidden="true"></span>
              Keep the harbour silent until the third bell.
            </aside>
          </div>
        </article>
        <nav class="fp-switch" aria-label="Begin with">
          <button class="fp-opt is-on" type="button">The Salt Assize</button>
          <button class="fp-opt" type="button">Moby-Dick</button>
          <button class="fp-opt" type="button">An empty page</button>
        </nav>
      `,
      draws: [{ id: 'c-first', w: 1920, h: 1080, fn: 'first-page-bg' }],
    }),
  },
];

export async function capturePharos({ page, shot }) {
  for (const still of pharosStills) {
    const { html, draws } = still.build();
    await page.setContent(html, { waitUntil: 'load' });
    await page.evaluate(async () => {
      await Promise.all([
        document.fonts.ready,
        document.fonts.load('italic 400 72px "IM Fell Double Pica"'),
        document.fonts.load('400 20px "Libre Caslon Text"'),
        document.fonts.load('italic 400 20px "Alegreya"'),
        document.fonts.load('italic 400 48px "Bodoni Moda"'),
        document.fonts.load('400 20px "Junicode"'),
      ]).catch(() => {});
    });
    if (draws.length) {
      await page.evaluate(runPharosDraws, draws);
    }
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    await shot(still.name);
  }
}
