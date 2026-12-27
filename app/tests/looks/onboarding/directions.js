import { CLASSICS, SALT_NOVEL, runCanvasDraws } from './graph-art.js';

const THEMES_LIST = [
  { id: 'mordant', name: 'Mordant', face: '"IM Fell Double Pica", serif', style: 'italic' },
  { id: 'zwischenraum', name: 'Zwischenraum', face: '"Instrument Serif", serif', style: 'normal' },
  { id: 'proof', name: 'Proof', face: '"Newsreader", serif', style: 'normal' },
  { id: 'habitus', name: 'Habitus', face: '"EB Garamond", serif', style: 'italic' },
  { id: 'engine', name: 'Engine', face: '"Old Standard TT", serif', style: 'normal' },
  { id: 'legenda', name: 'Legenda', face: '"Bodoni Moda", serif', style: 'italic' },
  { id: 'glossa', name: 'Glossa', face: '"Cormorant Garamond", serif', style: 'normal' },
  { id: 'fairsheet', name: 'Fair Sheet', face: '"Crimson Pro", serif', style: 'italic' },
  { id: 'selvedge', name: 'Selvedge', face: '"Spectral", serif', style: 'italic' },
  { id: 'tacet', name: 'TACET', face: '"Archivo", sans-serif', style: 'normal' },
  { id: 'lucubration', name: 'Lucubration', face: '"Cormorant Garamond", serif', style: 'normal' },
];

const SOURCES = [
  { kind: 'Obsidian', name: 'Marrow Sound Vault', detail: '1,620 notes · 12 chapters', active: true },
  { kind: 'Calibre', name: 'Calibre Library', detail: '142 books', active: false },
  { kind: 'Zotero', name: 'My Library', detail: '384 sources', active: false },
  { kind: 'Books', name: 'Documents / EPUBs', detail: '19 files', active: false },
];

const SALT_P1 = 'That night Ines Quarrie drew the cord over her head, and fitted the key, and let herself in to the reckoning house for the last time before the court.';
const SALT_P2_A = 'There were three things that one could do with a number. ';
const SALT_P2_HL = 'One could leave it alone. One could scratch it out; she had a penknife, and she knew how to take a figure off a page and burnish the place with the back of a spoon until no eye would find it.';
const SALT_P2_B = ' Or one could read it aloud.';
const SALT_END = 'At some time after midnight the oil gave out. She sat on in the dark and listened to the basin fill. When it was full she carried it to the door, and emptied it, and came back; and she did that until it was light enough to see that she had cut nothing, and that her hands were black from the lamp.';
const MOBY_P1 = 'Call me Ishmael. Some years ago—never mind how long precisely—having little or no money in my purse, and nothing particular to interest me on shore, I thought I would sail about a little and see the watery part of the world.';

function shell({ theme = 'mordant', light = 'day', css = '', body = '', draws = [] }) {
  const html = `<!DOCTYPE html>
<html lang="en" data-theme="${theme}" data-light="${light}">
<head>
<meta charset="utf-8">
<title>Alexandria</title>
<link rel="stylesheet" href="/ui/fonts/fonts.css">
<link rel="stylesheet" href="/ui/css/scale.css">
<link rel="stylesheet" href="/ui/themes/mordant/theme.css">
<link rel="stylesheet" href="/ui/themes/legenda/theme.css">
<link rel="stylesheet" href="/ui/themes/zwischenraum/theme.css">
<style>
  *, *::before, *::after { box-sizing: border-box; }
  html, body { margin: 0; width: 100%; height: 100%; overflow: hidden; background: var(--ground); color: var(--ground-ink, var(--ink)); font-family: var(--f-text); -webkit-font-smoothing: antialiased; }
  main#main { position: relative; width: 100vw; height: 100vh; overflow: hidden; }
  button { font: inherit; color: inherit; background: none; border: 0; border-radius: 0; padding: 0; cursor: pointer; }
  kbd { font-family: var(--f-mono); font-size: 11px; padding: 2px 6px; border: 1px solid currentColor; opacity: 0.72; letter-spacing: 0.04em; }
  .act-btn {
    display: inline-flex; align-items: center; gap: 12px;
    padding: 13px 28px;
    background: var(--accent); color: var(--leaf, #F3EDDD);
    font-family: var(--f-label); font-size: 15px; letter-spacing: var(--label-track, 0.04em);
    text-transform: var(--label-case, none);
  }
  html[data-theme=legenda][data-light=night] .act-btn { color: #12101A; font-weight: 600; }
  html[data-theme=mordant][data-light=day] .act-btn { background: #24201C; color: #F3EDDD; }
  .quiet-act {
    display: inline-flex; align-items: center; gap: 8px;
    font-family: var(--f-label); font-size: 14px; color: var(--ground-soft, var(--ink-soft));
    border-bottom: 1px solid color-mix(in srgb, currentColor 35%, transparent); padding-bottom: 2px;
  }
  ${css}
</style>
</head>
<body class="even">
<main id="main">${body}</main>
</body>
</html>`;
  return { html, draws };
}

function specimenLeafHtml(theme, light, compact = false) {
  const isLegenda = theme === 'legenda';
  const isZwisch = theme === 'zwischenraum';
  const agentHtml = isLegenda
    ? `<aside class="sp-gloss sp-gloss-legenda">
         <div class="sp-g-sig" aria-hidden="true"></div>
         <div class="sp-g-who">Claude Code</div>
         <p>In chapter 3 she swore the beam was true; here the six leans against the four. Both entries sit in the eleventh book.</p>
       </aside>`
    : isZwisch
    ? `<aside class="sp-gloss sp-gloss-zwisch">
         <div class="sp-g-notch" aria-hidden="true"></div>
         <div class="sp-g-who">Claude Code</div>
         <p>In chapter 3 she swore the beam was true; here the six leans against the four. Both entries sit in the eleventh book.</p>
       </aside>`
    : `<aside class="sp-gloss sp-gloss-mordant">
         <div class="sp-g-who">Claude Code</div>
         <p>In chapter 3 she swore the beam was true; here the six leans against the four. Both entries sit in the eleventh book.</p>
       </aside>`;

  return `
  <article class="sp-leaf ${compact ? 'is-compact' : ''} t-${theme} l-${light}">
    <div class="sp-running"><span>THE SALT ASSIZE</span><span>CHAPTER VII</span></div>
    <div class="sp-grid">
      <div class="sp-left">${agentHtml}</div>
      <div class="sp-body">
        <h2 class="sp-ch">What the Lamp Showed</h2>
        <p class="sp-p sp-drop">${SALT_P1}</p>
        <p class="sp-p">${SALT_P2_A}<mark class="sp-hl">${SALT_P2_HL}</mark>${SALT_P2_B}</p>
        ${compact ? '' : `<p class="sp-p sp-fade">${SALT_END}</p>`}
      </div>
      <div class="sp-right">
        <aside class="sp-note">
          <div class="sp-n-who">Your note</div>
          <p>She is weighing perjury against Tobit’s wagons—keep the penknife open until dawn.</p>
        </aside>
      </div>
    </div>
  </article>`;
}

const SPECIMEN_CSS = `
  .sp-leaf { background: var(--leaf); color: var(--ink); padding: 36px 40px 38px; border: 1px solid var(--rule); position: relative; }
  .sp-leaf.t-mordant.l-day { box-shadow: inset 1px 1px 0 rgba(255,255,255,0.55), 0 24px 64px rgba(18, 12, 8, 0.22); }
  .sp-leaf.t-legenda.l-night { background: #17151C; border-color: #37333F; box-shadow: 0 28px 72px rgba(0, 0, 0, 0.55); }
  .sp-leaf.t-zwischenraum { background: #EBE5D6; color: #1E1C19; border-color: #1E1C19; box-shadow: 0 24px 70px rgba(0, 0, 0, 0.72); }
  .sp-running { display: flex; justify-content: space-between; font-family: var(--f-label); font-size: 11px; letter-spacing: 0.16em; color: var(--ink-soft); padding-bottom: 14px; border-bottom: 1px solid var(--rule); margin-bottom: 24px; }
  .sp-grid { display: grid; grid-template-columns: 186px minmax(0, 1fr) 176px; gap: 26px; align-items: start; }
  .sp-leaf.is-compact .sp-grid { grid-template-columns: 158px minmax(0, 1fr) 150px; gap: 20px; }
  .sp-ch { margin: 0 0 18px; font-family: var(--f-display); font-size: 40px; line-height: 1.08; font-weight: var(--title-weight, 400); font-style: var(--title-style, normal); color: var(--ink); }
  .sp-leaf.is-compact .sp-ch { font-size: 34px; margin-bottom: 14px; }
  .sp-p { margin: 0 0 15px; font-family: var(--f-text); font-size: 16.5px; line-height: 1.62; color: var(--ink); }
  .sp-drop::first-letter { float: left; font-family: var(--f-display); font-size: 58px; line-height: 0.82; padding: 5px 10px 0 0; color: var(--accent); font-style: normal; }
  .sp-hl { background: var(--hl); color: inherit; padding: 1px 0; }
  .sp-leaf.t-zwischenraum .sp-hl { background: none; text-decoration: underline; text-decoration-color: #54514B; text-underline-offset: 3px; }
  .sp-fade { opacity: 0.56; }
  .sp-note { margin-top: 76px; padding-left: 12px; border-left: 1.5px solid var(--p-you); font-family: var(--f-you); font-size: 14px; line-height: 1.48; color: var(--ink-you); }
  .sp-n-who { font-family: var(--f-label); font-size: 10px; letter-spacing: 0.14em; text-transform: uppercase; color: var(--p-you); margin-bottom: 6px; }
  .sp-note p, .sp-gloss p { margin: 0; }
  .sp-gloss { margin-top: 64px; font-size: 13px; line-height: 1.48; position: relative; }
  .sp-g-who { font-family: var(--f-label); font-size: 10px; letter-spacing: 0.14em; text-transform: uppercase; margin-bottom: 6px; }
  .sp-gloss-mordant { background: #274764; color: #EEE5CE; padding: 12px 14px; font-family: var(--f-claude); }
  .sp-gloss-legenda { padding-left: 14px; border-left: 2px solid #FF7DB0; color: #D3CCBD; font-family: var(--f-claude); }
  .sp-gloss-legenda .sp-g-who { color: #FF7DB0; }
  .sp-gloss-legenda .sp-g-sig { width: 52px; height: 14px; margin-bottom: 6px; background: var(--lg-sig-claude-lit) no-repeat left center / contain; }
  .sp-gloss-zwisch { background: #0D0E13; color: #E4E0EC; padding: 18px 13px 13px; border: 1px solid #353430; font-family: var(--f-claude); }
  .sp-gloss-zwisch .sp-g-notch { position: absolute; top: 0; left: 10px; right: 10px; height: 9px; background: repeating-linear-gradient(90deg, #3A3744 0 5px, transparent 5px 12px); }
  .sp-gloss-zwisch .sp-g-who { color: #C2B8D4; }
`;

// =================================================================================================
// DIRECTION 1: THE CAMERA OBSCURA
// =================================================================================================
export function direction1(moment) {
  if (moment === 'arrival-1') {
    return shell({
      theme: 'mordant', light: 'night',
      css: `
        body, main#main { background: #070504; }
        canvas#fx { position: absolute; inset: 0; width: 100%; height: 100%; }
        .ob-title { position: absolute; left: 0; right: 0; top: 37%; text-align: center; font-family: "IM Fell Double Pica", serif; font-style: italic; font-weight: 400; font-size: 118px; letter-spacing: 0.01em; color: #F2E7CF; text-shadow: 0 0 42px rgba(233, 163, 107, 0.32); }
        .ob-any { position: absolute; right: 64px; bottom: 48px; font-family: "Alegreya", serif; font-size: 14px; letter-spacing: 0.14em; text-transform: uppercase; color: rgba(233, 210, 178, 0.45); }
      `,
      body: `<canvas id="fx" width="1920" height="1080"></canvas><div class="ob-title">Alexandria</div><div class="ob-any">Any key</div>`,
      draws: [{ id: 'fx', op: 'slit' }],
    });
  }

  if (moment === 'arrival-2') {
    return shell({
      theme: 'mordant', light: 'night',
      css: `
        body, main#main { background: #070504; }
        canvas#sky { position: absolute; inset: 0; width: 100%; height: 100%; }
        .shutter { position: absolute; left: 0; right: 0; height: 21%; background: #070504; z-index: 3; }
        .shutter.top { top: 0; border-bottom: 1px solid rgba(233, 186, 120, 0.45); }
        .shutter.bot { bottom: 0; border-top: 1px solid rgba(233, 186, 120, 0.45); }
        .ob-title { position: absolute; left: 0; right: 0; top: 27%; text-align: center; z-index: 2; font-family: "IM Fell Double Pica", serif; font-style: italic; font-size: 108px; color: #F4EAD4; text-shadow: 0 8px 36px rgba(0,0,0,0.85); }
        canvas#spines { position: absolute; left: 0; right: 0; bottom: 21%; width: 100%; height: 220px; z-index: 2; opacity: 0.72; }
        .ob-any { position: absolute; right: 64px; bottom: 48px; z-index: 4; font-family: "Alegreya", serif; font-size: 14px; letter-spacing: 0.14em; text-transform: uppercase; color: rgba(233, 210, 178, 0.45); }
      `,
      body: `<canvas id="sky" width="1920" height="1080"></canvas><canvas id="spines" width="1920" height="220"></canvas><div class="ob-title">Alexandria</div><div class="shutter top"></div><div class="shutter bot"></div><div class="ob-any">Any key</div>`,
      draws: [
        { id: 'sky', op: 'cloisonne', opts: { seed: 4129, progress: 0.46, noLabels: true } },
        { id: 'spines', op: 'spines', books: CLASSICS, opts: { night: true, outlinesAfter: 0, scale: 1.05, floorPad: 10 } },
      ],
    });
  }

  if (moment === 'arrival-3') {
    return shell({
      theme: 'mordant', light: 'day',
      css: `
        .ob-sky { position: absolute; inset: 0 0 46% 0; overflow: hidden; border-bottom: 1.5px solid #A93E19; }
        .ob-sky canvas { width: 100%; height: 100%; display: block; }
        .ob-floor { position: absolute; inset: 54% 0 0 0; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 28px; padding: 0 80px; }
        .ob-name { margin: 0; font-family: "IM Fell Double Pica", serif; font-style: italic; font-weight: 400; font-size: 98px; line-height: 1; color: var(--ink); letter-spacing: -0.01em; }
        .ob-bar { display: flex; align-items: center; gap: 36px; }
        .ob-spines { position: absolute; left: 0; right: 0; bottom: 0; width: 100%; height: 148px; pointer-events: none; background: linear-gradient(180deg, transparent 0%, rgba(12, 9, 8, 0.55) 65%, rgba(12, 9, 8, 0.85) 100%); }
      `,
      body: `
        <div class="ob-sky">
          <canvas id="sky" width="1920" height="584"></canvas>
          <canvas id="spines" class="ob-spines" width="1920" height="148"></canvas>
        </div>
        <section class="ob-floor">
          <h1 class="ob-name">Alexandria</h1>
          <div class="ob-bar">
            <button class="act-btn">Choose your look <kbd>Enter</kbd></button>
            <button class="quiet-act">Night <kbd>D</kbd></button>
          </div>
        </section>
      `,
      draws: [
        { id: 'sky', op: 'cloisonne', opts: { seed: 4129, progress: 1, noLabels: true, warmGround: true } },
        { id: 'spines', op: 'spines', books: CLASSICS, opts: { night: true, outlinesAfter: 10, scale: 0.68, gap: 8, floorPad: 6 } },
      ],
    });
  }

  if (moment.startsWith('look-')) {
    const [, theme, light] = moment.split('-');
    const active = THEMES_LIST.find(t => t.id === theme) || THEMES_LIST[0];
    const ribbon = THEMES_LIST.map(t => `<span class="ob-t ${t.id === theme ? 'on' : ''}" style="font-family:${t.face};font-style:${t.style}">${t.name}</span>`).join('');
    const draw = theme === 'zwischenraum'
      ? { id: 'sky', op: 'murmuration', opts: { seed: 9031 } }
      : { id: 'sky', op: 'cloisonne', opts: { seed: 4129, progress: 1, legenda: theme === 'legenda', night: light === 'night' } };

    return shell({
      theme, light,
      css: `
        ${SPECIMEN_CSS}
        .ob-world-sky { position: absolute; top: 0; right: 0; width: 54%; height: calc(100% - 88px); border-left: 1.5px solid var(--rule); }
        .ob-world-sky canvas { width: 100%; height: 100%; display: block; }
        .ob-stage { position: relative; z-index: 2; width: 100%; height: calc(100% - 88px); padding: 46px 72px; display: flex; flex-direction: column; justify-content: space-between; }
        .ob-top { display: flex; align-items: baseline; justify-content: space-between; }
        .ob-theme-title { margin: 0; font-family: var(--f-display); font-style: var(--title-style, normal); font-weight: var(--title-weight, 400); font-size: 64px; line-height: 1; color: var(--ground-ink, var(--ink)); }
        .ob-pill { background: color-mix(in srgb, var(--ground) 84%, transparent); padding: 8px 16px; border: 1px solid var(--rule); font-family: var(--f-label); font-size: 13px; letter-spacing: 0.1em; text-transform: uppercase; color: var(--ground-ink, var(--ink)); }
        .ob-leaf-wrap { width: 1020px; max-width: 62%; margin: auto 0; }
        .ob-ribbon { position: absolute; left: 0; right: 0; bottom: 0; height: 88px; z-index: 4; background: var(--ground); border-top: 1px solid var(--rule); padding: 0 52px; display: flex; align-items: center; justify-content: space-between; gap: 20px; }
        .ob-themes { display: flex; align-items: baseline; gap: 26px; overflow: hidden; }
        .ob-t { font-size: 19px; color: var(--ground-soft, var(--ink-soft)); white-space: nowrap; padding-bottom: 6px; border-bottom: 2px solid transparent; }
        .ob-t.on { font-size: 27px; color: var(--ground-ink, var(--ink)); border-bottom-color: var(--accent); }
      `,
      body: `
        <div class="ob-world-sky"><canvas id="sky" width="1230" height="992"></canvas></div>
        <div class="ob-stage">
          <header class="ob-top">
            <h1 class="ob-theme-title">${active.name}</h1>
            <span class="ob-pill">${light === 'night' ? 'Night' : 'Day'} · D</span>
          </header>
          <div class="ob-leaf-wrap">${specimenLeafHtml(theme, light, false)}</div>
        </div>
        <footer class="ob-ribbon">
          <div class="ob-themes">${ribbon}</div>
          <button class="act-btn">Keep ${active.name} <kbd>Enter</kbd></button>
        </footer>
      `,
      draws: [draw],
    });
  }

  if (moment === 'import-halfway' || moment === 'import-done') {
    const done = moment === 'import-done';
    const rows = SOURCES.map((s, i) => `
      <div class="src-row ${s.active ? 'on' : ''}">
        <div class="src-k">${s.kind}</div>
        <div class="src-n">${s.name}</div>
        <div class="src-d">${done && i === 0 ? '1,620 notes · 3,412 links' : s.detail}</div>
        ${s.active && !done ? `<div class="src-bar"><span style="width:52%"></span></div>` : ''}
      </div>
    `).join('');

    return shell({
      theme: 'mordant', light: 'day',
      css: `
        .ob-in { display: grid; grid-template-columns: ${done ? '380px' : '440px'} minmax(0, 1fr); width: 100%; height: 100%; }
        .ob-rail { background: var(--ground); border-right: 1px solid var(--rule); padding: 52px 44px; display: flex; flex-direction: column; justify-content: space-between; }
        .ob-rail h1 { margin: 0 0 36px; font-family: var(--f-display); font-style: italic; font-weight: 400; font-size: 52px; line-height: 1.05; color: var(--ink); }
        .src-row { padding: 18px 0; border-top: 1px solid var(--rule); }
        .src-row:last-child { border-bottom: 1px solid var(--rule); }
        .src-row.on .src-k { color: var(--accent); }
        .src-k { font-family: var(--f-label); font-size: 11px; letter-spacing: 0.16em; text-transform: uppercase; color: var(--ink-soft); }
        .src-n { font-family: var(--f-display); font-size: 24px; color: var(--ink); margin: 4px 0 2px; }
        .src-d { font-family: var(--f-label); font-size: 14px; color: var(--ink-soft); }
        .src-bar { margin-top: 12px; height: 2px; background: var(--rule); }
        .src-bar span { display: block; height: 100%; background: var(--accent); }
        .ob-tally { display: flex; flex-direction: column; gap: 10px; }
        .ob-tally-n { font-family: var(--f-display); font-size: 46px; line-height: 1; color: var(--ink); font-variant-numeric: tabular-nums; }
        .ob-tally-s { font-family: var(--f-label); font-size: 15px; color: var(--ink-soft); margin-bottom: 18px; }
        .ob-canvas-box { position: relative; background: #0B0908; overflow: hidden; }
        .ob-canvas-box canvas { width: 100%; height: 100%; display: block; }
        .ob-live-hud { position: absolute; left: 44px; bottom: 40px; color: #F3EDDD; text-shadow: 0 2px 14px rgba(0,0,0,0.9); }
        .ob-live-num { font-family: "IM Fell Double Pica", serif; font-size: 62px; line-height: 1; font-variant-numeric: tabular-nums; }
        .ob-live-sub { font-family: "Commit Mono", monospace; font-size: 13px; color: rgba(243, 237, 221, 0.72); margin-top: 8px; }
      `,
      body: `
        <div class="ob-in">
          <aside class="ob-rail">
            <div>
              <h1>${done ? 'Your archive' : 'Your things'}</h1>
              ${done ? `<div class="ob-tally"><div class="ob-tally-n">1,620</div><div class="ob-tally-s">notes · 10 books · 1 novel · 3,412 links</div></div>` : `<div>${rows}</div>`}
            </div>
            <div>${done ? `<button class="act-btn">Open your first page <kbd>Enter</kbd></button>` : `<button class="quiet-act">Or start with ten classics</button>`}</div>
          </aside>
          <div class="ob-canvas-box">
            <canvas id="sky" width="${done ? 1540 : 1480}" height="1080"></canvas>
            ${done ? '' : `<div class="ob-live-hud"><div class="ob-live-num">847 / 1,620</div><div class="ob-live-sub">The Salt Assize / 07-what-the-lamp-showed.md · 2,190 links</div></div>`}
          </div>
        </div>
      `,
      draws: [{ id: 'sky', op: 'cloisonne', opts: { seed: 4129, progress: done ? 1.0 : 0.52, streamFrom: done ? null : { x: 0.0, y: 0.30 } } }],
    });
  }

  return shell({
    theme: 'mordant', light: 'day',
    css: `
      .ob-cornice { position: absolute; inset: 0 0 auto 0; height: 148px; overflow: hidden; border-bottom: 1px solid var(--rule); }
      .ob-cornice canvas { width: 100%; height: 100%; display: block; opacity: 0.92; }
      .ob-cornice-bar { position: absolute; inset: 0; padding: 0 64px; display: flex; align-items: center; justify-content: space-between; background: linear-gradient(90deg, rgba(11,9,8,0.72), rgba(11,9,8,0.28), rgba(11,9,8,0.72)); color: #F3EDDD; }
      .ob-cornice-bar h1 { margin: 0; font-family: "IM Fell Double Pica", serif; font-style: italic; font-weight: 400; font-size: 46px; }
      .ob-cornice-bar span { font-family: var(--f-label); font-size: 14px; letter-spacing: 0.1em; opacity: 0.85; }
      .ob-tri { position: absolute; inset: 148px 0 0 0; display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); }
      .ob-col { padding: 58px 56px 54px; display: flex; flex-direction: column; justify-content: space-between; border-right: 1px solid var(--rule); position: relative; }
      .ob-col:last-child { border-right: 0; }
      .ob-col.is-hi { background: color-mix(in srgb, var(--ground-2) 60%, var(--ground)); }
      .ob-k { font-family: var(--f-label); font-size: 12px; letter-spacing: 0.16em; text-transform: uppercase; color: var(--accent); margin-bottom: 18px; }
      .ob-h { margin: 0 0 8px; font-family: var(--f-display); font-style: italic; font-weight: 400; font-size: 44px; line-height: 1.08; color: var(--ink); }
      .ob-by { margin: 0 0 32px; font-family: var(--f-label); font-size: 15px; color: var(--ink-soft); }
      .ob-quote { font-family: var(--f-text); font-size: 18.5px; line-height: 1.66; color: var(--ink); }
      .ob-quote.yours { font-family: var(--f-you); color: var(--ink-you); }
      .ob-drop::first-letter { float: left; font-family: var(--f-display); font-size: 62px; line-height: 0.82; padding: 6px 10px 0 0; color: var(--accent); font-style: normal; }
      .ob-spine-rule { position: absolute; left: 0; top: 58px; bottom: 54px; width: 6px; background: #1F1D1B; }
      .ob-spine-rule.yours { background: #8E3317; }
      .ob-caret { display: inline-block; width: 2px; height: 1.15em; background: var(--accent); vertical-align: -0.18em; margin-left: 3px; }
      .ob-blank { border-bottom: 1px solid var(--rule); padding-bottom: 14px; font-family: var(--f-you); font-size: 22px; color: var(--ink-soft); margin-top: 24px; }
    `,
    body: `
      <header class="ob-cornice">
        <canvas id="sky" width="1920" height="148"></canvas>
        <div class="ob-cornice-bar"><h1>Where will you begin?</h1><span>10 books · 1 manuscript · 1,620 notes</span></div>
      </header>
      <div class="ob-tri">
        <section class="ob-col">
          <div class="ob-spine-rule"></div>
          <div><div class="ob-k">Read</div><h2 class="ob-h">Moby-Dick</h2><p class="ob-by">Herman Melville · 1851</p><p class="ob-quote ob-drop">${MOBY_P1}</p></div>
          <div><button class="quiet-act">Open chapter 1 <kbd>1</kbd></button></div>
        </section>
        <section class="ob-col is-hi">
          <div class="ob-spine-rule yours"></div>
          <div><div class="ob-k">Go on writing</div><h2 class="ob-h">The Salt Assize</h2><p class="ob-by">Chapter 7 · What the Lamp Showed</p><p class="ob-quote yours">${SALT_END}<span class="ob-caret"></span></p></div>
          <div><button class="act-btn">Continue writing <kbd>Enter</kbd></button></div>
        </section>
        <section class="ob-col">
          <div><div class="ob-k">Write one sentence</div><h2 class="ob-h">26 December</h2><p class="ob-by">Today’s page</p><div class="ob-blank"><span class="ob-caret"></span> Start here</div></div>
          <div><button class="quiet-act">Begin a page <kbd>3</kbd></button></div>
        </section>
      </div>
    `,
    draws: [{ id: 'sky', op: 'cloisonne', opts: { seed: 4129, progress: 1, noLabels: true } }],
  });
}

// =================================================================================================
// DIRECTION 2: THE PRESS BED
// =================================================================================================
export function direction2(moment) {
  const regMarks = `
    <svg class="pr-reg" viewBox="0 0 1920 1080" aria-hidden="true">
      <g stroke="currentColor" stroke-width="1" fill="none" opacity="0.55">
        <path d="M36 52 H72 M54 34 V70"/><circle cx="54" cy="52" r="9"/>
        <path d="M1848 52 H1884 M1866 34 V70"/><circle cx="1866" cy="52" r="9"/>
        <path d="M36 1028 H72 M54 1010 V1046"/><circle cx="54" cy="1028" r="9"/>
        <path d="M1848 1028 H1884 M1866 1010 V1046"/><circle cx="1866" cy="1028" r="9"/>
        <line x1="960" y1="24" x2="960" y2="54"/><line x1="960" y1="1026" x2="960" y2="1056"/>
      </g>
    </svg>`;

  if (moment === 'arrival-1') {
    return shell({
      theme: 'mordant', light: 'night',
      css: `
        body, main#main { background: #0B0A09; color: #C9432A; }
        .pr-reg { position: absolute; inset: 0; width: 100%; height: 100%; pointer-events: none; }
        .pr-plate { position: absolute; inset: 92px; border: 1px solid rgba(218, 198, 168, 0.16); display: flex; flex-direction: column; align-items: center; justify-content: center; background: radial-gradient(90% 80% at 24% 48%, rgba(233, 163, 107, 0.08), transparent 62%), #0E0C0A; }
        .pr-emboss { font-family: "Bodoni Moda", serif; font-weight: 400; font-size: 162px; letter-spacing: 0.16em; color: #161310; text-shadow: -1.5px -1px 0 rgba(238, 214, 178, 0.48), 2px 2px 14px rgba(0, 0, 0, 0.95); padding-left: 0.16em; }
        .pr-meta { position: absolute; left: 118px; top: 114px; font-family: "Departure Mono", monospace; font-size: 12px; letter-spacing: 0.14em; color: rgba(233, 163, 107, 0.65); }
        .pr-any { position: absolute; right: 118px; bottom: 114px; font-family: "Departure Mono", monospace; font-size: 12px; letter-spacing: 0.14em; color: rgba(218, 200, 172, 0.45); }
      `,
      body: `${regMarks}<div class="pr-plate"><div class="pr-emboss">ALEXANDRIA</div></div><div class="pr-meta">PLATE I · IMPRESSION</div><div class="pr-any">ANY KEY</div>`,
    });
  }

  if (moment === 'arrival-2') {
    return shell({
      theme: 'mordant', light: 'day',
      css: `
        body, main#main { background: #0B0A09; }
        .pr-dark { position: absolute; inset: 0; }
        .pr-dark canvas { width: 100%; height: 100%; display: block; }
        .pr-paper-peel { position: absolute; inset: 0; background: var(--ground); color: var(--ink); clip-path: polygon(0 0, 74% 0, 56% 100%, 0 100%); padding: 120px 140px; }
        .pr-peel-edge { position: absolute; inset: 0; pointer-events: none; }
        .pr-h { margin: 0 0 28px; font-family: "IM Fell Double Pica", serif; font-style: italic; font-size: 116px; line-height: 0.95; color: #24201C; }
        .pr-verse { max-width: 44ch; font-family: "Libre Caslon Text", serif; font-size: 21px; line-height: 1.72; color: #463D34; border-left: 2px solid #A93E19; padding-left: 24px; margin-top: 44px; }
        .pr-reg { position: absolute; inset: 0; width: 100%; height: 100%; pointer-events: none; color: #A93E19; }
      `,
      body: `
        <div class="pr-dark"><canvas id="sky" width="1920" height="1080"></canvas></div>
        <div class="pr-paper-peel">
          <h1 class="pr-h">Alexandria</h1>
          <p class="pr-verse">Midway upon the journey of our life<br>I found myself within a forest dark,<br>For the straightforward pathway had been lost.</p>
        </div>
        <svg class="pr-peel-edge" viewBox="0 0 1920 1080" aria-hidden="true"><line x1="1421" y1="0" x2="1075" y2="1080" stroke="#A93E19" stroke-width="2.5"/></svg>
        ${regMarks}
      `,
      draws: [{ id: 'sky', op: 'uranographia', opts: { seed: 7711, stage: 'full', noLabels: true } }],
    });
  }

  if (moment === 'arrival-3') {
    return shell({
      theme: 'mordant', light: 'day',
      css: `
        .pr-reg { position: absolute; inset: 0; width: 100%; height: 100%; pointer-events: none; color: #A93E19; }
        .pr-sheet { position: absolute; inset: 74px 96px; border-top: 2px solid var(--ink); border-bottom: 1px solid var(--rule); display: grid; grid-template-rows: auto 1fr auto; padding: 38px 0 34px; }
        .pr-head { display: flex; justify-content: space-between; align-items: flex-end; }
        .pr-head h1 { margin: 0; font-family: "IM Fell Double Pica", serif; font-style: italic; font-weight: 400; font-size: 112px; line-height: 0.9; color: var(--ink); }
        .pr-colophon { text-align: right; font-family: "Departure Mono", monospace; font-size: 12px; letter-spacing: 0.12em; color: var(--ink-soft); line-height: 1.7; }
        .pr-mid { display: flex; align-items: center; justify-content: center; }
        .pr-foot { display: flex; justify-content: space-between; align-items: center; padding-top: 24px; border-top: 1px solid var(--rule); }
        .pr-foot-l { font-family: var(--f-label); font-size: 15px; color: var(--ink-soft); }
      `,
      body: `
        ${regMarks}
        <section class="pr-sheet">
          <header class="pr-head"><h1>Alexandria</h1><div class="pr-colophon">ELEVEN PRESSES<br>FIVE DRAWINGS<br>LOCAL ARCHIVE</div></header>
          <div class="pr-mid"><canvas id="spines" width="1600" height="390"></canvas></div>
          <footer class="pr-foot"><span class="pr-foot-l">Press <kbd>D</kbd> for night</span><button class="act-btn">Choose your press <kbd>Enter</kbd></button></footer>
        </section>
      `,
      draws: [{ id: 'spines', op: 'spines', books: [SALT_NOVEL, ...CLASSICS], opts: { night: false, scale: 1.56, gap: 12, floorPad: 30 } }],
    });
  }

  if (moment.startsWith('look-')) {
    const [, theme, light] = moment.split('-');
    const active = THEMES_LIST.find(t => t.id === theme) || THEMES_LIST[0];
    const rail = THEMES_LIST.map((t, i) => `
      <div class="pr-idx ${t.id === theme ? 'on' : ''}">
        <span class="pr-n">${String(i + 1).padStart(2, '0')}</span>
        <span class="pr-nm" style="font-family:${t.face};font-style:${t.style}">${t.name}</span>
      </div>
    `).join('');
    const skyDraw = theme === 'zwischenraum'
      ? { id: 'sky', op: 'murmuration', opts: { seed: 9031 } }
      : { id: 'sky', op: 'cloisonne', opts: { seed: 4129, progress: 1, legenda: theme === 'legenda', night: light === 'night' } };

    return shell({
      theme, light,
      css: `
        ${SPECIMEN_CSS}
        .pr-split { display: grid; grid-template-columns: 56% 44%; width: 100%; height: 100%; }
        .pr-left { background: var(--ground); border-right: 1.5px solid var(--rule); padding: 46px 52px 46px 46px; display: flex; flex-direction: column; justify-content: space-between; }
        .pr-lhead { display: flex; justify-content: space-between; align-items: baseline; padding-bottom: 18px; border-bottom: 1px solid var(--rule); }
        .pr-lhead h1 { margin: 0; font-family: var(--f-display); font-style: var(--title-style, normal); font-weight: var(--title-weight, 400); font-size: 62px; line-height: 1; color: var(--ground-ink, var(--ink)); }
        .pr-lhead span { font-family: var(--f-mono); font-size: 12px; letter-spacing: 0.14em; color: var(--accent); text-transform: uppercase; }
        .pr-right { position: relative; background: #0B0908; overflow: hidden; }
        .pr-right canvas { width: 100%; height: 100%; display: block; }
        .pr-rail { position: absolute; top: 0; right: 0; bottom: 0; width: 248px; background: color-mix(in srgb, var(--ground) 90%, transparent); border-left: 1px solid var(--rule); padding: 36px 26px; display: flex; flex-direction: column; justify-content: space-between; }
        .pr-idx { display: flex; align-items: baseline; gap: 14px; padding: 7px 0; border-bottom: 1px solid color-mix(in srgb, var(--rule) 55%, transparent); color: var(--ground-soft, var(--ink-soft)); }
        .pr-idx.on { color: var(--ground-ink, var(--ink)); border-bottom-color: var(--accent); border-bottom-width: 2px; }
        .pr-n { font-family: var(--f-mono); font-size: 11px; color: var(--accent); }
        .pr-nm { font-size: 20px; }
        .pr-idx.on .pr-nm { font-size: 26px; }
      `,
      body: `
        <div class="pr-split">
          <section class="pr-left">
            <header class="pr-lhead"><h1>${active.name}</h1><span>${light === 'night' ? 'NIGHT' : 'DAY'} · D</span></header>
            ${specimenLeafHtml(theme, light, true)}
            <div><canvas id="mini-spines" width="940" height="145"></canvas></div>
          </section>
          <section class="pr-right">
            <canvas id="sky" width="845" height="1080"></canvas>
            <nav class="pr-rail"><div>${rail}</div><button class="act-btn">Keep ${active.name} <kbd>Enter</kbd></button></nav>
          </section>
        </div>
      `,
      draws: [
        skyDraw,
        { id: 'mini-spines', op: 'spines', books: [SALT_NOVEL, ...CLASSICS.slice(0, 8)], opts: { night: light === 'night' || theme === 'zwischenraum', scale: 0.72, gap: 6, align: 'left', padLeft: 0, floorPad: 6 } },
      ],
    });
  }

  if (moment === 'import-halfway' || moment === 'import-done') {
    const done = moment === 'import-done';
    const ledger = SOURCES.map((s, i) => `
      <div class="pr-lrow ${s.active ? 'on' : ''}">
        <div class="pr-lnum">${String(i + 1).padStart(2, '0')}</div>
        <div><div class="pr-lk">${s.kind}</div><div class="pr-ln">${s.name}</div><div class="pr-ld">${s.detail}</div></div>
        <div class="pr-stamp ${s.active ? 'on' : ''}">${s.active ? '52%' : 'ADD'}</div>
      </div>
    `).join('');

    return shell({
      theme: 'mordant', light: 'day',
      css: `
        .pr-wrap { display: grid; grid-template-columns: ${done ? 'minmax(0, 1fr)' : '468px minmax(0, 1fr)'}; width: 100%; height: 100%; }
        .pr-led { background: var(--ground); border-right: 1.5px solid var(--ink); padding: 48px 40px; display: ${done ? 'none' : 'flex'}; flex-direction: column; justify-content: space-between; }
        .pr-led h1 { margin: 0 0 28px; font-family: var(--f-display); font-style: italic; font-weight: 400; font-size: 50px; color: var(--ink); }
        .pr-lrow { display: grid; grid-template-columns: 32px 1fr auto; gap: 14px; align-items: center; padding: 18px 0; border-top: 1px solid var(--rule); }
        .pr-lrow:last-child { border-bottom: 1px solid var(--rule); }
        .pr-lnum { font-family: var(--f-mono); font-size: 13px; color: var(--accent); }
        .pr-lk { font-family: var(--f-label); font-size: 11px; letter-spacing: 0.14em; text-transform: uppercase; color: var(--ink-soft); }
        .pr-ln { font-family: var(--f-display); font-size: 22px; color: var(--ink); }
        .pr-ld { font-family: var(--f-label); font-size: 13.5px; color: var(--ink-soft); }
        .pr-stamp { font-family: "Departure Mono", monospace; font-size: 11px; padding: 5px 10px; border: 1px solid var(--rule); color: var(--ink-soft); }
        .pr-stamp.on { border-color: var(--accent); color: var(--accent); background: color-mix(in srgb, var(--accent) 8%, transparent); }
        .pr-stage { display: grid; grid-template-rows: ${done ? '72px 1fr 252px' : '1fr 252px'}; height: 100%; overflow: hidden; }
        .pr-donebar { background: var(--ground); border-bottom: 1.5px solid var(--ink); padding: 0 56px; display: flex; align-items: center; justify-content: space-between; }
        .pr-donebar h1 { margin: 0; font-family: var(--f-display); font-style: italic; font-weight: 400; font-size: 36px; }
        .pr-donebar span { font-family: var(--f-mono); font-size: 13px; color: var(--ink-soft); }
        .pr-platebox { position: relative; background: #0B0908; overflow: hidden; }
        .pr-platebox canvas { width: 100%; height: 100%; display: block; }
        .pr-galley { background: var(--ground); border-top: 1.5px solid var(--ink); position: relative; display: flex; flex-direction: column; justify-content: flex-end; }
        .pr-gcap { position: absolute; left: 36px; top: 16px; font-family: "Departure Mono", monospace; font-size: 11px; letter-spacing: 0.14em; color: var(--ink-soft); }
        .pr-galley canvas { width: 100%; height: 220px; display: block; }
      `,
      body: `
        <div class="pr-wrap">
          <aside class="pr-led"><div><h1>Gathering</h1><div>${ledger}</div></div><button class="quiet-act">Or add ten classics</button></aside>
          <section class="pr-stage">
            ${done ? `<header class="pr-donebar"><h1>Your library is bound</h1><span>10 BOOKS · 1 MANUSCRIPT · 1,620 NOTES · 3,412 LINKS</span><button class="act-btn">Open your first page <kbd>Enter</kbd></button></header>` : ''}
            <div class="pr-platebox"><canvas id="sky" width="${done ? 1920 : 1452}" height="${done ? 756 : 828}"></canvas></div>
            <div class="pr-galley"><div class="pr-gcap">${done ? 'SHELF · 11 VOLUMES BOUND' : 'BINDING · 847 / 1,620 NOTES · 2,190 LINKS'}</div><canvas id="spines" width="${done ? 1920 : 1452}" height="220"></canvas></div>
          </section>
        </div>
      `,
      draws: [
        { id: 'sky', op: 'cloisonne', opts: { seed: 4129, progress: done ? 1.0 : 0.54, streamFrom: done ? null : { x: 0.0, y: 0.34 } } },
        { id: 'spines', op: 'spines', books: [SALT_NOVEL, ...CLASSICS], opts: { night: false, outlinesAfter: done ? 11 : 6, scale: 1.04, gap: 8, floorPad: 22 } },
      ],
    });
  }

  return shell({
    theme: 'mordant', light: 'day',
    css: `
      .pr-first { display: grid; grid-template-columns: 56% 44%; width: 100%; height: 100%; }
      .pr-main { padding: 72px 84px 64px; border-right: 1.5px solid var(--ink); display: flex; flex-direction: column; justify-content: space-between; }
      .pr-side { display: grid; grid-template-rows: 1fr 1fr; }
      .pr-cell { padding: 56px 68px; display: flex; flex-direction: column; justify-content: space-between; }
      .pr-cell:first-child { border-bottom: 1px solid var(--rule); }
      .pr-k { font-family: "Departure Mono", monospace; font-size: 11px; letter-spacing: 0.16em; color: var(--accent); margin-bottom: 14px; }
      .pr-big { margin: 0 0 8px; font-family: var(--f-display); font-style: italic; font-weight: 400; font-size: 64px; line-height: 1.02; color: var(--ink); }
      .pr-midh { margin: 0 0 6px; font-family: var(--f-display); font-style: italic; font-weight: 400; font-size: 42px; line-height: 1.06; color: var(--ink); }
      .pr-sub { margin: 0 0 32px; font-family: var(--f-label); font-size: 15px; color: var(--ink-soft); }
      .pr-prose { font-family: var(--f-you); font-size: 20px; line-height: 1.7; color: var(--ink-you); max-width: 56ch; }
      .pr-book { font-family: var(--f-text); font-size: 18px; line-height: 1.62; color: var(--ink); }
      .pr-caret { display: inline-block; width: 2px; height: 1.15em; background: var(--accent); vertical-align: -0.18em; margin-left: 3px; }
      .pr-line { border-bottom: 1.5px solid var(--ink); padding: 14px 0; font-family: var(--f-you); font-size: 24px; color: var(--ink-soft); }
    `,
    body: `
      <div class="pr-first">
        <section class="pr-main">
          <div><div class="pr-k">01 · GO ON WRITING</div><h1 class="pr-big">The Salt Assize</h1><p class="pr-sub">Chapter 7 · What the Lamp Showed · 24,800 words</p><p class="pr-prose">${SALT_P1}</p><p class="pr-prose">${SALT_END}<span class="pr-caret"></span></p></div>
          <div><button class="act-btn">Continue writing <kbd>Enter</kbd></button></div>
        </section>
        <div class="pr-side">
          <section class="pr-cell">
            <div><div class="pr-k">02 · READ</div><h2 class="pr-midh">Moby-Dick; or, The Whale</h2><p class="pr-sub">Herman Melville · 1851</p><p class="pr-book">${MOBY_P1}</p></div>
            <div><button class="quiet-act">Open chapter 1 <kbd>2</kbd></button></div>
          </section>
          <section class="pr-cell">
            <div><div class="pr-k">03 · WRITE ONE SENTENCE</div><h2 class="pr-midh">26 December 2026</h2><div class="pr-line"><span class="pr-caret"></span> Write here</div></div>
            <div><button class="quiet-act">Begin today’s page <kbd>3</kbd></button></div>
          </section>
        </div>
      </div>
    `,
  });
}

// =================================================================================================
// DIRECTION 3: THE PLANISPHERE
// =================================================================================================
export function direction3(moment) {
  if (moment === 'arrival-1' || moment === 'arrival-2' || moment === 'arrival-3') {
    const stage = moment === 'arrival-1' ? 'star' : moment === 'arrival-2' ? 'awake' : 'full';
    const progress = stage === 'awake' ? 0.62 : 1;
    return shell({
      theme: 'legenda', light: 'night',
      css: `
        body, main#main { background: #04050B; }
        canvas#sky { position: absolute; inset: 0; width: 100%; height: 100%; display: block; }
        .pl-word { position: absolute; left: 0; right: 0; top: ${stage === 'star' ? '59%' : '45%'}; text-align: center; font-family: "Cormorant Garamond", serif; font-weight: 400; font-size: ${stage === 'star' ? '54px' : '96px'}; letter-spacing: ${stage === 'star' ? '0.46em' : '0.24em'}; padding-left: ${stage === 'star' ? '0.46em' : '0.24em'}; color: #F4EAD4; text-shadow: 0 4px 32px rgba(4, 5, 11, 0.92); }
        .pl-meridian { position: absolute; left: 88px; right: 88px; bottom: 54px; border-top: 1px solid rgba(222, 188, 122, 0.28); padding-top: 20px; display: flex; align-items: center; justify-content: space-between; color: rgba(244, 234, 212, 0.72); font-family: "Bodoni Moda", serif; font-size: 13px; letter-spacing: 0.16em; text-transform: uppercase; }
        .pl-enter { background: #F4EAD4; color: #090C18; padding: 12px 28px; font-family: "IBM Plex Sans", sans-serif; font-size: 13px; font-weight: 500; letter-spacing: 0.14em; text-transform: uppercase; }
      `,
      body: `
        <canvas id="sky" width="1920" height="1080"></canvas>
        <div class="pl-word">ALEXANDRIA</div>
        <footer class="pl-meridian">
          <span>${stage === 'star' ? '00° 00′' : stage === 'awake' ? 'TEN CLASSICS · ONE SKY' : 'YOUR ARCHIVE'}</span>
          ${stage === 'full' ? `<button class="pl-enter">Enter <kbd>Any key</kbd></button>` : `<span>Any key</span>`}
        </footer>
      `,
      draws: [{ id: 'sky', op: 'uranographia', opts: { seed: 7711, stage, progress, noLabels: stage !== 'awake' } }],
    });
  }

  if (moment.startsWith('look-')) {
    const [, theme, light] = moment.split('-');
    const active = THEMES_LIST.find(t => t.id === theme) || THEMES_LIST[0];
    const scaleRows = THEMES_LIST.map((t, i) => `
      <div class="pl-deg ${t.id === theme ? 'on' : ''}">
        <span class="pl-tick"></span>
        <span class="pl-dnum">${String(i + 1).padStart(2, '0')}°</span>
        <span class="pl-dname" style="font-family:${t.face};font-style:${t.style}">${t.name}</span>
      </div>
    `).join('');
    const draw = theme === 'zwischenraum'
      ? { id: 'sky', op: 'murmuration', opts: { seed: 9031 } }
      : theme === 'legenda'
      ? { id: 'sky', op: 'uranographia', opts: { seed: 7711, stage: 'full', legenda: true } }
      : { id: 'sky', op: 'cloisonne', opts: { seed: 4129, progress: 1, offsetX: -0.16 } };

    return shell({
      theme, light,
      css: `
        ${SPECIMEN_CSS}
        canvas#sky { position: absolute; inset: 0; width: 100%; height: 100%; display: block; }
        .pl-veil { position: absolute; inset: 0; background: linear-gradient(90deg, rgba(10, 9, 12, 0.72) 0%, rgba(10, 9, 12, 0.25) 26%, rgba(10, 9, 12, 0.10) 100%); }
        .pl-scale { position: absolute; left: clamp(28px, 2.8vw, 54px); top: clamp(36px, 7vh, 76px); bottom: clamp(36px, 7vh, 76px); width: clamp(210px, 16vw, 300px); z-index: 3; border-left: 1px solid rgba(244, 234, 212, 0.34); display: flex; flex-direction: column; justify-content: space-between; padding: 12px 0; }
        .pl-deg { display: flex; align-items: center; gap: 12px; color: rgba(244, 234, 212, 0.62); }
        .pl-deg.on { color: #FFF8EB; }
        .pl-tick { width: 14px; height: 1px; background: currentColor; }
        .pl-deg.on .pl-tick { width: 32px; height: 2px; background: var(--accent); }
        .pl-dnum { font-family: "IBM Plex Mono", monospace; font-size: 11px; opacity: 0.72; }
        .pl-dname { font-size: clamp(16px, 1.15vw, 21px); }
        .pl-deg.on .pl-dname { font-size: clamp(24px, 1.7vw, 32px); }
        .pl-plate-frame { position: absolute; right: clamp(32px, 4vw, 76px); top: 50%; transform: translateY(-50%); width: min(1020px, calc(100vw - 340px)); z-index: 3; padding: 14px; border: 1px solid rgba(244, 234, 212, 0.42); background: color-mix(in srgb, var(--ground) 18%, transparent); }
        .pl-plate-foot { display: flex; align-items: center; justify-content: space-between; background: var(--ground); color: var(--ground-ink, var(--ink)); padding: 16px 28px; border: 1px solid var(--rule); border-top: 0; }
        .pl-pf-l { font-family: var(--f-label); font-size: 13px; letter-spacing: 0.14em; text-transform: uppercase; color: var(--ground-soft, var(--ink-soft)); }
        @media (max-width: 1400px) {
          .sp-leaf { padding: 24px 26px; }
          .sp-grid { grid-template-columns: 146px minmax(0, 1fr) 138px; gap: 18px; }
          .sp-ch { font-size: 30px; }
          .sp-p { font-size: 14.5px; }
        }
      `,
      body: `
        <canvas id="sky" width="1920" height="1080"></canvas>
        <div class="pl-veil"></div>
        <nav class="pl-scale">${scaleRows}</nav>
        <div class="pl-plate-frame">
          ${specimenLeafHtml(theme, light, false)}
          <div class="pl-plate-foot"><span class="pl-pf-l">${active.name} · ${light === 'night' ? 'Night' : 'Day'} · Press D to switch</span><button class="act-btn">Keep ${active.name} <kbd>Enter</kbd></button></div>
        </div>
      `,
      draws: [draw],
    });
  }

  if (moment === 'import-halfway' || moment === 'import-done') {
    const done = moment === 'import-done';
    const vessels = SOURCES.map(s => `
      <div class="pl-vessel ${s.active ? 'on' : ''}">
        <span class="pl-dot"></span>
        <div><div class="pl-vk">${s.kind}</div><div class="pl-vn">${s.name}</div><div class="pl-vd">${s.active && !done ? '847 / 1,620' : s.detail}</div></div>
      </div>
    `).join('');

    return shell({
      theme: 'legenda', light: 'night',
      css: `
        canvas#sky { position: absolute; inset: 0; width: 100%; height: 100%; display: block; }
        .pl-hud-top { position: absolute; left: clamp(32px, 3.8vw, 72px); top: clamp(28px, 5vh, 54px); right: clamp(32px, 3.8vw, 72px); display: flex; justify-content: space-between; align-items: baseline; color: #ECE7F8; text-shadow: 0 2px 18px rgba(0,0,0,0.85); }
        .pl-hud-top h1 { margin: 0; font-family: "Bodoni Moda", serif; font-style: italic; font-weight: 400; font-size: clamp(36px, 3vw, 56px); }
        .pl-counter { text-align: right; font-family: "IBM Plex Mono", monospace; }
        .pl-counter b { display: block; font-size: clamp(22px, 1.7vw, 32px); font-weight: 400; color: #8D9CFF; }
        .pl-counter span { font-size: 13px; color: rgba(211, 204, 189, 0.72); }
        .pl-dock { position: absolute; left: clamp(32px, 3.8vw, 72px); right: clamp(32px, 3.8vw, 72px); bottom: clamp(24px, 4vh, 44px); border-top: 1px solid rgba(141, 156, 255, 0.34); display: flex; align-items: center; justify-content: space-between; gap: 24px; background: linear-gradient(180deg, rgba(16, 14, 24, 0.65), rgba(16, 14, 24, 0.92)); padding: 18px 24px; }
        .pl-vessels { display: flex; gap: clamp(22px, 2.8vw, 52px); }
        .pl-vessel { display: flex; align-items: flex-start; gap: 14px; color: rgba(211, 204, 189, 0.68); }
        .pl-vessel.on { color: #F4F0FA; }
        .pl-dot { width: 9px; height: 9px; margin-top: 6px; border: 1.5px solid #8D9CFF; border-radius: 50%; flex-shrink: 0; }
        .pl-vessel.on .pl-dot { background: #8D9CFF; box-shadow: 0 0 14px #8D9CFF; }
        .pl-vk { font-family: "IBM Plex Mono", monospace; font-size: 10.5px; letter-spacing: 0.14em; text-transform: uppercase; color: #8D9CFF; }
        .pl-vn { font-family: "Bodoni Moda", serif; font-size: 20px; }
        .pl-vd { font-family: "IBM Plex Mono", monospace; font-size: 12px; opacity: 0.76; }
        .pl-summary { font-family: "IBM Plex Mono", monospace; font-size: 14px; letter-spacing: 0.08em; color: #D3CCBD; }
      `,
      body: `
        <canvas id="sky" width="1920" height="1080"></canvas>
        <header class="pl-hud-top">
          <h1>${done ? 'Your archive' : 'Bringing your mind in'}</h1>
          <div class="pl-counter"><b>${done ? '1,620 notes · 3,412 links' : '847 / 1,620'}</b><span>${done ? '10 books · 1 manuscript' : 'The Salt Assize / 07-what-the-lamp-showed.md'}</span></div>
        </header>
        <footer class="pl-dock">
          ${done ? `<div class="pl-summary">MARROW SOUND VAULT · 10 CLASSICS · ALL LINKS DRAWN</div><button class="act-btn">Step inside <kbd>Enter</kbd></button>` : `<div class="pl-vessels">${vessels}</div><button class="quiet-act">Or ten classics</button>`}
        </footer>
      `,
      draws: [{ id: 'sky', op: 'uranographia', opts: { seed: 7711, stage: 'full', legenda: true, progress: done ? 1.0 : 0.54, streamFrom: done ? null : { x: 0.14, y: 0.90 } } }],
    });
  }

  return shell({
    theme: 'legenda', light: 'night',
    css: `
      canvas#sky { position: absolute; inset: 0; width: 100%; height: 100%; display: block; opacity: 0.52; }
      .pl-top { position: absolute; left: clamp(36px, 4.6vw, 88px); right: clamp(36px, 4.6vw, 88px); top: clamp(34px, 6vh, 68px); display: flex; justify-content: space-between; align-items: baseline; }
      .pl-top h1 { margin: 0; font-family: "Bodoni Moda", serif; font-style: italic; font-weight: 400; font-size: clamp(42px, 3.3vw, 62px); color: #ECE6F6; }
      .pl-top span { font-family: "IBM Plex Mono", monospace; font-size: 12px; letter-spacing: 0.14em; color: #9D98A8; }
      .pl-doors { position: absolute; left: clamp(36px, 4.6vw, 88px); right: clamp(36px, 4.6vw, 88px); top: clamp(138px, 19vh, 210px); bottom: 0; display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: clamp(18px, 1.8vw, 32px); }
      .pl-door { background: rgba(23, 21, 28, 0.92); border: 1px solid #37333F; border-bottom: 0; padding: clamp(28px, 3vw, 52px) clamp(24px, 2.4vw, 46px) clamp(28px, 3vw, 54px); display: flex; flex-direction: column; justify-content: space-between; }
      .pl-door.is-hi { border-top: 2px solid #8D9CFF; background: rgba(29, 26, 38, 0.96); }
      .pl-dk { font-family: "IBM Plex Mono", monospace; font-size: 11px; letter-spacing: 0.18em; color: #8D9CFF; margin-bottom: 14px; }
      .pl-dh { margin: 0 0 8px; font-family: "Bodoni Moda", serif; font-style: italic; font-weight: 400; font-size: clamp(30px, 2.2vw, 42px); line-height: 1.06; color: #ECE6F6; }
      .pl-dby { margin: 0 0 22px; font-family: "IBM Plex Mono", monospace; font-size: 12.5px; color: #9D98A8; }
      .pl-dp { font-family: "Junicode", serif; font-size: clamp(15.5px, 1.05vw, 19px); line-height: 1.58; color: #D3CCBD; }
      .pl-dp.yours { font-family: "Alegreya", serif; color: #CFD5F8; }
      .pl-caret { display: inline-block; width: 2px; height: 1.15em; background: #8D9CFF; vertical-align: -0.18em; margin-left: 3px; }
      .pl-write { border-bottom: 1px solid #4A4458; padding-bottom: 14px; font-family: "Alegreya", serif; font-size: 22px; color: #9D98A8; margin-top: 22px; }
    `,
    body: `
      <canvas id="sky" width="1920" height="1080"></canvas>
      <header class="pl-top"><h1>Your first page</h1><span>LEGENDA · NIGHT · 1,620 NOTES</span></header>
      <div class="pl-doors">
        <section class="pl-door">
          <div><div class="pl-dk">I · READ</div><h2 class="pl-dh">Moby-Dick</h2><p class="pl-dby">Herman Melville · 1851</p><p class="pl-dp">${MOBY_P1}</p></div>
          <div><button class="quiet-act">Open chapter 1 <kbd>1</kbd></button></div>
        </section>
        <section class="pl-door is-hi">
          <div><div class="pl-dk">II · CONTINUE</div><h2 class="pl-dh">The Salt Assize</h2><p class="pl-dby">Chapter 7 · What the Lamp Showed</p><p class="pl-dp yours">${SALT_END}<span class="pl-caret"></span></p></div>
          <div><button class="act-btn">Continue writing <kbd>Enter</kbd></button></div>
        </section>
        <section class="pl-door">
          <div><div class="pl-dk">III · BEGIN</div><h2 class="pl-dh">26 December</h2><p class="pl-dby">Today’s page</p><div class="pl-write"><span class="pl-caret"></span> Write one sentence</div></div>
          <div><button class="quiet-act">Start writing <kbd>3</kbd></button></div>
        </section>
      </div>
    `,
    draws: [{ id: 'sky', op: 'uranographia', opts: { seed: 7711, stage: 'full', legenda: true, noLabels: true } }],
  });
}

export const MOMENTS = [
  'arrival-1',
  'arrival-2',
  'arrival-3',
  'look-mordant-day',
  'look-legenda-night',
  'look-zwischenraum-day',
  'import-halfway',
  'import-done',
  'first-page',
];

export async function captureDirection({ page, shot }, render) {
  for (let i = 0; i < MOMENTS.length; i++) {
    const m = MOMENTS[i];
    const { html, draws } = render(m);
    await page.setContent(html, { waitUntil: 'load' });
    await page.evaluate(async () => {
      const faces = [
        '400 22px "La Belle Aurore"',
        '500 13px "Junicode"',
        'italic 400 22px "Cormorant Garamond"',
        '400 13px "Bodoni Moda"',
        'italic 400 22px "Instrument Serif"',
        '400 12px "IBM Plex Sans"',
        'italic 500 14px "Alegreya"',
        '400 14px "Alegreya"',
      ];
      await Promise.allSettled(faces.map(f => document.fonts.load(f)));
      await document.fonts.ready;
    });
    if (draws.length) await page.evaluate(runCanvasDraws, draws);
    await page.waitForTimeout(100);
    if (i < MOMENTS.length - 1) {
      await shot(m);
    }
  }
}
