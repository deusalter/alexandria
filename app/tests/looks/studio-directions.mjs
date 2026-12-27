// Three distinct design directions for the new Studio home (#4), rendered live inside Alexandria
// using the app's own theme CSS, fonts, tokens and SVG filters, filled with The Salt Assize
// (tests/fixtures/salt-assize) and books from the ten classics.
//
// Run from app/:
//   node scripts/look-on-github.mjs studio empty mordant day 1920x1080 1280x800 do=tests/looks/studio-directions.mjs
//   node scripts/look-on-github.mjs studio empty legenda night 1920x1080 1280x800 do=tests/looks/studio-directions.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const FIX = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../fixtures/salt-assize');
const readFix = (...parts) => fs.readFileSync(path.join(FIX, ...parts), 'utf8').trim();

const CH1_EXCERPT = readFix('draft', '01-the-assessors-barge.md').split('\n\n').slice(0, 2).join(' ');
const CH2_EXCERPT = readFix('draft', '02-white-ground.md').split('\n\n').slice(0, 2).join(' ');
const INES_NOTE = readFix('notes', 'Characters', 'Ines Quarrie.md');
const TOBIT_NOTE = readFix('notes', 'Characters', 'Tobit Quarrie.md');
const HALE_NOTE = readFix('notes', 'Characters', 'Perrin Hale.md');
const SABETH_NOTE = readFix('notes', 'Characters', 'Sabeth Orne.md');
const ASSIZE_NOTE = readFix('notes', 'World', 'The Assize.md');
const SOUND_NOTE = readFix('notes', 'World', 'The Sound.md');
const THREADS_NOTE = readFix('notes', 'Threads.md');

const ACTS = [
  {
    num: 'I',
    title: 'Low Water',
    chapters: [
      {
        n: 1, roman: 'I', title: 'The Assessor’s Barge', state: 'revised', words: 518,
        cast: ['Ines', 'Tobit', 'Corviston'],
        plan: 'Corviston arrives on the flood an hour early and demands twelve years of tallies, not one.',
        scenes: ['The barge on the flood', 'Corviston on the slip', 'Twelve years of books'],
        quote: '“Twelve years was one more than she had hoped he would say.”',
        excerpt: CH1_EXCERPT,
      },
      {
        n: 2, roman: 'II', title: 'White Ground', state: 'drafted', words: 463, current: true,
        cast: ['Ines', 'Sabeth'],
        plan: 'On the nineteen pans, Sabeth asks Ines to read Orne’s true line before the court sits.',
        scenes: ['Nineteen pans in autumn', 'The scar from the Thimble', 'Sabeth’s promise'],
        quote: '“Before the court sits, you read me what is written against his name.”',
        excerpt: CH2_EXCERPT,
        stopped: '“Fifteen,” said Sabeth.',
      },
      {
        n: 3, roman: 'III', title: 'The Tally', state: 'planned', words: 0, selected: true,
        cast: ['Ines', 'Hale', 'Corviston'],
        plan: 'Ines opens the locked press in the reckoning house and compares the 1889 ledger against the weigh-house duplicate.',
        scenes: ['The press behind the sluice', 'Forty shillings against thirty', 'Corviston’s brass scales', 'Hale defends the wall'],
        quote: '“It was in her own hand, ruled straight as any other line.”',
        questions: ['Does Hale already know the two books disagree?', 'Where does she hide the key before dinner?'],
      },
      {
        n: 4, roman: 'IV', title: 'Tobit', state: 'planned', words: 0,
        cast: ['Tobit', 'Ines'],
        plan: 'Tobit wants the crown licence and Hanne; he lets slip that he already knows about the forty.',
        scenes: ['Carting salt across the bar', 'The licence paper', 'What is between them'],
        quote: '“He knows about the forty before she tells him.”',
      },
    ],
  },
  {
    num: 'II',
    title: 'The Reckoning House',
    chapters: [
      {
        n: 5, roman: 'V', title: 'A Dinner at the Weigh House', state: 'planned', words: 0,
        cast: ['Hale', 'Corviston', 'Ines', 'Tobit'],
        plan: 'Hale hosts the assessor; polite talk turns to the winter wall and the year of the Patience.',
        scenes: ['Mutton and salt beef', 'Corviston sneezes twice', 'The key thrown into the sea'],
        quote: '“She throws the key in the sea after the dinner, and it does not help.”',
      },
      {
        n: 6, roman: 'VI', title: 'Brine', state: 'planned', words: 0,
        cast: ['Hale', 'Ines'],
        plan: 'Tuesday night on the Long Widow. Perrin Hale collapses by the sluice — his heart, though it looks otherwise.',
        scenes: ['Frost on the boards', 'The Long Widow after dusk', 'Found before dawn'],
        quote: '“Not a murder, though the reader should think so for a chapter.”',
      },
      {
        n: 7, roman: 'VII', title: 'What the Lamp Showed', state: 'planned', words: 0,
        cast: ['Ines', 'Tobit', 'Sabeth'],
        plan: 'By four in the morning Ines reads the 1889 page aloud to Tobit; the rain beats on the limestone.',
        scenes: ['Ninety steps in the dark', 'Lost with the boat', 'Tobit holds the lamp'],
        quote: '“What she is afraid of: not the court, that somebody will say is that all?”',
      },
      {
        n: 8, roman: 'VIII', title: 'The Causeway', state: 'thought', words: 0,
        cast: ['Ines', 'Tobit'],
        plan: 'Three hours either side of low water. She takes the cart road across the moor toward Callow.',
        scenes: ['Low water crossing', 'Two days on foot'],
        quote: '“Why does she leave before Thursday?”',
      },
    ],
  },
  {
    num: 'III',
    title: 'The Assize',
    chapters: [
      {
        n: 9, roman: 'IX', title: 'Callow', state: 'thought', words: 0,
        cast: ['Ines'],
        plan: 'Two days inland. Something small turns her back toward the Sound — Mercy’s clocks?',
        scenes: ['The inn at Callow', 'Mercy’s clocks'],
        quote: '“Must be something small that brings her back.”',
      },
      {
        n: 10, roman: 'X', title: 'Tobit Has a Letter', state: 'planned', words: 0,
        cast: ['Tobit', 'Corviston'],
        plan: 'Corviston asks a thing a second time — the only time in the book he breaks his rule.',
        scenes: ['The sealed paper', 'Corviston asks twice'],
        quote: '“Never asks a thing twice, except once.”',
      },
      {
        n: 11, roman: 'XI', title: 'The Assize', state: 'planned', words: 0,
        cast: ['Ines', 'Corviston', 'Sabeth', 'Tobit'],
        plan: 'Thursday morning. The oiled beam hangs in the weigh house; Ines reads Orne’s line in open court.',
        scenes: ['The sack of salt on the beam', 'The twelve-year ledger opened', 'The Patience was green'],
        quote: '“Nobody tells Sabeth the boat was green until the end.”',
      },
      {
        n: 12, roman: 'XII', title: 'The Second Sky', state: 'thought', words: 0,
        cast: ['Ines', 'Sabeth'],
        plan: 'Autumn stillness returns to the nineteen pans. Does Sabeth forgive? Not in words.',
        scenes: ['Nineteen windows in a floor'],
        quote: '“Does she forgive? Not in words.”',
      },
    ],
  },
];

const ALL_CHAPTERS = ACTS.flatMap((a) => a.chapters.map((c) => ({ ...c, act: a.num, actTitle: a.title })));

const esc = (s) => String(s || '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// Smooth undulating strand path across 12 chapter columns (0..1200 x coordinate space)
function strandPath(weights, yBase, amp = 8) {
  const step = 100;
  let d = '';
  weights.forEach((w, i) => {
    const x = i * step + 50;
    const y = yBase - (w > 0 ? Math.sin(i * 1.15) * amp * 0.45 : 0);
    if (i === 0) d += `M ${x} ${y}`;
    else {
      const px = (i - 1) * step + 50;
      const py = yBase - (weights[i - 1] > 0 ? Math.sin((i - 1) * 1.15) * amp * 0.45 : 0);
      const cx = (px + x) / 2;
      d += ` C ${cx} ${py}, ${cx} ${y}, ${x} ${y}`;
    }
  });
  return d;
}

function strandNodes(weights, yBase, amp = 8, color) {
  return weights.map((w, i) => {
    if (!w) return '';
    const x = i * 100 + 50;
    const y = yBase - Math.sin(i * 1.15) * amp * 0.45;
    const r = 2.4 + w * 2.2;
    return `<circle cx="${x}" cy="${y}" r="${r}" fill="${color}" />`;
  }).join('');
}

const CAST_STRANDS = [
  { name: 'Ines Quarrie', role: 'Keeper of the tally', color: 'var(--accent)', w: [3, 3, 3, 2, 2, 2, 3, 3, 3, 0, 3, 3] },
  { name: 'Tobit Quarrie', role: 'Brother, carter', color: 'var(--p-claude)', w: [2, 0, 1, 3, 2, 0, 3, 2, 0, 3, 2, 0] },
  { name: 'Perrin Hale', role: 'Weigh master', color: 'var(--p-codex)', w: [1, 1, 2, 0, 3, 3, 0, 0, 0, 0, 0, 0] },
  { name: 'Sabeth Orne', role: 'Raker, widow', color: 'var(--p-antigravity)', w: [0, 3, 0, 0, 0, 0, 2, 0, 0, 0, 3, 3] },
  { name: 'Corviston', role: 'Assessor', color: 'var(--ink-soft)', w: [3, 0, 2, 0, 3, 0, 0, 0, 0, 3, 3, 0] },
];

// Miniature set-type lines SVG for drafted chapters
function miniLeafSvg(accentRibbon = false) {
  const lines = [
    [12, 16, 42], [12, 22, 36], [12, 28, 44], [12, 34, 40], [12, 40, 28],
    [16, 48, 38], [12, 54, 43], [12, 60, 41], [12, 66, 35], [12, 72, 44], [12, 78, 22],
  ];
  return `<svg viewBox="0 0 68 92" class="sh-mini-leaf" aria-hidden="true">
    <rect x="0.5" y="0.5" width="67" height="91" fill="var(--leaf)" stroke="var(--rule)" stroke-width="1"/>
    ${lines.map(([x, y, w], idx) => `<rect x="${x}" y="${y}" width="${w}" height="1.8" fill="var(--ink)" opacity="${idx === 0 ? 0.85 : 0.42}"/>`).join('')}
    ${accentRibbon ? `<path d="M54 0 L61 0 L61 28 L57.5 23.5 L54 28 Z" fill="var(--accent)"/>` : ''}
  </svg>`;
}

// ============================================================================
// DIRECTION A: THE PROMPT BOOK (Facing Architectural Folio Spread)
// ============================================================================
const DIR_A = `
<style id="dir-style">
  #main { overflow: hidden; }
  .sh-a {
    height: 100%; display: grid; grid-template-rows: auto minmax(0, 1fr);
    color: var(--ground-ink); background: transparent;
    padding: 0 var(--edge); box-sizing: border-box;
  }
  .sh-a-top {
    display: flex; align-items: flex-end; justify-content: space-between; gap: var(--s-5);
    padding: var(--s-4) 0 var(--s-3); border-bottom: 1px solid var(--rule);
  }
  .sh-a-work { display: flex; align-items: baseline; gap: var(--s-4); min-width: 0; }
  .sh-a-title {
    margin: 0; font-family: var(--f-display); font-style: var(--title-style, italic);
    font-weight: var(--title-weight, 400); font-size: clamp(36px, 3.2vw, 56px); line-height: .96;
    letter-spacing: -.015em; color: var(--ink);
  }
  .sh-a-works {
    display: flex; align-items: baseline; gap: var(--s-3);
    font-family: var(--f-label); font-size: var(--t-2); color: var(--ground-soft);
  }
  .sh-a-works span.on { color: var(--ink); border-bottom: 1.5px solid var(--accent); padding-bottom: 2px; }
  .sh-a-actions { display: flex; align-items: center; gap: var(--s-3); flex: none; }
  .sh-btn-quiet {
    font-family: var(--f-label); font-size: var(--t-2); color: var(--ground-ink);
    padding: 0 var(--s-3); height: var(--control-h); display: inline-flex; align-items: center;
    border: 1px solid var(--rule); background: transparent;
  }
  .sh-btn-primary {
    font-family: var(--f-label); font-size: var(--t-2); font-weight: 600;
    color: var(--on-act, var(--ground)); background: var(--act, var(--accent));
    padding: 0 var(--s-4); height: var(--control-h); display: inline-flex; align-items: center; gap: var(--s-2);
  }
  .sh-a-spread {
    display: grid; grid-template-columns: minmax(0, 1.18fr) minmax(0, .82fr);
    min-height: 0; height: 100%;
  }
  /* Left folio: the book's full dramatic spine */
  .sh-a-left {
    padding: var(--s-4) var(--s-6) var(--s-4) 0;
    border-right: 1px solid var(--rule);
    display: flex; flex-direction: column; min-height: 0; overflow: hidden;
  }
  .sh-strata {
    display: grid; grid-template-columns: 44% 40% 16%; gap: 2px;
    margin-bottom: var(--s-4); padding-bottom: var(--s-3); border-bottom: 1px solid var(--rule);
  }
  .sh-stratum { display: flex; flex-direction: column; gap: 4px; }
  .sh-stratum i { display: block; height: 4px; }
  .sh-stratum.s-canon i { background: var(--ink-soft); opacity: .65; }
  .sh-stratum.s-plan i { background: repeating-linear-gradient(90deg, var(--ink) 0 4px, transparent 4px 7px); opacity: .7; }
  .sh-stratum.s-draft i { background: var(--accent); }
  .sh-stratum span {
    font-family: var(--f-label); font-size: var(--t-1); color: var(--ground-soft);
    font-variant-numeric: lining-nums tabular-nums;
  }
  .sh-stratum strong { color: var(--ink); font-weight: 600; }
  .sh-a-spine { overflow: hidden auto; padding-right: var(--s-2); display: flex; flex-direction: column; gap: var(--s-3); }
  .sh-act-hd {
    display: flex; align-items: baseline; gap: var(--s-3);
    padding-top: var(--s-2); border-top: 1px solid color-mix(in srgb, var(--ink) 28%, transparent);
  }
  .sh-act-hd:first-child { border-top: 0; padding-top: 0; }
  .sh-act-num { font-family: var(--f-display); font-style: italic; font-size: var(--t-4); color: var(--accent); width: 28px; }
  .sh-act-name { font-family: var(--f-display); font-style: var(--title-style, italic); font-size: var(--t-4); color: var(--ink); }
  .sh-act-meta { margin-left: auto; font-family: var(--f-label); font-size: var(--t-1); color: var(--ground-soft); }
  .sh-ch-row {
    display: grid; grid-template-columns: 34px minmax(0, 1fr) auto; gap: var(--s-3); align-items: start;
    padding: var(--s-2) var(--s-3); margin: 0 calc(var(--s-3) * -1);
    border-bottom: 1px solid color-mix(in srgb, var(--rule) 55%, transparent);
    position: relative;
  }
  .sh-ch-row.is-selected {
    background: color-mix(in srgb, var(--accent) 8%, var(--leaf));
    box-shadow: inset 3px 0 0 var(--accent);
  }
  .sh-ch-row.is-current::after {
    content: ""; position: absolute; right: 0; top: 0; width: 6px; height: 22px; background: var(--accent);
  }
  .sh-ch-num {
    font-family: var(--f-display); font-style: italic; font-size: var(--t-3); color: var(--ground-soft);
    padding-top: 2px;
  }
  .sh-ch-row.is-draft .sh-ch-num { color: var(--accent); }
  .sh-ch-head { display: flex; align-items: baseline; gap: var(--s-3); flex-wrap: wrap; }
  .sh-ch-title { font-family: var(--f-text); font-size: var(--t-3); font-weight: 600; color: var(--ink); }
  .sh-ch-row.is-thought .sh-ch-title { font-weight: 400; font-style: italic; color: var(--ground-soft); }
  .sh-ch-state {
    font-family: var(--f-label); font-size: var(--t-1); letter-spacing: .04em;
    color: var(--ground-soft); font-variant-numeric: lining-nums;
  }
  .sh-ch-row.is-draft .sh-ch-state { color: var(--accent); }
  .sh-ch-plan {
    margin: 3px 0 0; font-family: var(--f-you); font-style: italic; font-size: var(--t-2);
    line-height: 1.38; color: var(--ground-soft);
  }
  .sh-ch-row.is-draft .sh-ch-plan { font-style: normal; font-family: var(--f-text); color: var(--ink); opacity: .86; }
  .sh-ch-tags { display: flex; align-items: center; gap: var(--s-2); margin-top: 5px; font-family: var(--f-label); font-size: var(--t-1); color: var(--ground-soft); }
  .sh-ch-tags .sep { opacity: .45; }
  .sh-ch-right { display: flex; align-items: center; gap: var(--s-3); }
  .sh-mini-leaf { width: 38px; height: 52px; flex: none; }
  .sh-pips { display: flex; gap: 3px; align-items: center; padding-top: 6px; }
  .sh-pip { width: 10px; height: 3px; background: var(--ink-soft); opacity: .55; }
  .sh-ch-row.is-thought .sh-pip { background: transparent; border: 1px dotted var(--ink-soft); }
  /* Right folio: Active Chapter Prompt Sheet + Canon Ledger */
  .sh-a-right {
    padding: var(--s-4) 0 var(--s-4) var(--s-6);
    display: grid; grid-template-rows: auto minmax(0, 1fr); gap: var(--s-4); min-height: 0;
  }
  .sh-prompt {
    background: var(--leaf); padding: var(--s-4) var(--s-5);
    border: 1px solid color-mix(in srgb, var(--ink) 18%, transparent);
    box-shadow: inset 1px 1px 0 color-mix(in srgb, #fff 40%, transparent);
    display: flex; flex-direction: column; gap: var(--s-3);
  }
  .sh-prompt-head { display: flex; align-items: baseline; justify-content: space-between; gap: var(--s-3); border-bottom: 1px solid var(--rule); padding-bottom: var(--s-2); }
  .sh-prompt-title { margin: 0; font-family: var(--f-display); font-style: italic; font-size: var(--t-5); color: var(--ink); line-height: 1.05; }
  .sh-states { display: flex; gap: var(--s-2); font-family: var(--f-label); font-size: var(--t-1); color: var(--ground-soft); }
  .sh-states span.on { color: var(--accent); border-bottom: 1.5px solid var(--accent); }
  .sh-prompt-plan { margin: 0; font-family: var(--f-you); font-size: var(--t-3); line-height: 1.48; color: var(--ink-you, var(--ink)); }
  .sh-scenes { display: grid; gap: 0; border-top: 1px solid var(--rule); }
  .sh-scene {
    display: grid; grid-template-columns: 20px minmax(0, 1fr) auto; gap: var(--s-2); align-items: baseline;
    padding: 6px 0; border-bottom: 1px solid color-mix(in srgb, var(--rule) 60%, transparent);
    font-family: var(--f-you); font-size: var(--t-2); color: var(--ink);
  }
  .sh-scene .grip { color: var(--ground-soft); font-family: var(--f-mono); font-size: 11px; }
  .sh-scene .who { font-family: var(--f-label); font-size: var(--t-1); color: var(--ground-soft); }
  .sh-prompt-q {
    border-left: 2px solid var(--accent); padding-left: var(--s-3);
    font-family: var(--f-you); font-style: italic; font-size: var(--t-2); color: var(--ground-ink);
    display: flex; flex-direction: column; gap: 4px;
  }
  .sh-prompt-foot { display: flex; align-items: center; justify-content: space-between; padding-top: var(--s-1); }
  .sh-prompt-foot .link { font-family: var(--f-label); font-size: var(--t-2); color: var(--accent); text-decoration: underline; text-underline-offset: 4px; }
  /* Canon Ledger below prompt sheet */
  .sh-canon { display: flex; flex-direction: column; min-height: 0; overflow: hidden; }
  .sh-canon-tabs {
    display: flex; gap: var(--s-4); border-bottom: 1px solid var(--rule); padding-bottom: var(--s-2);
    font-family: var(--f-label); font-size: var(--t-2); color: var(--ground-soft);
  }
  .sh-canon-tabs span.on { color: var(--ink); border-bottom: 2px solid var(--accent); padding-bottom: calc(var(--s-2) + 1px); margin-bottom: calc((var(--s-2) + 1px) * -1); }
  .sh-canon-grid {
    display: grid; grid-template-columns: 1fr 1fr; gap: var(--s-3) var(--s-5);
    padding-top: var(--s-3); overflow: hidden auto;
  }
  .sh-note-item { padding-bottom: var(--s-2); border-bottom: 1px solid color-mix(in srgb, var(--rule) 55%, transparent); }
  .sh-note-name { font-family: var(--f-text); font-size: var(--t-3); font-weight: 600; color: var(--ink); display: flex; justify-content: space-between; }
  .sh-note-name small { font-family: var(--f-label); font-weight: 400; font-size: var(--t-1); color: var(--ground-soft); }
  .sh-note-body { margin: 4px 0 0; font-family: var(--f-you); font-size: var(--t-2); line-height: 1.4; color: var(--ground-soft); }
  .sh-agent-slip {
    grid-column: 1 / -1; padding: var(--s-2) var(--s-3);
    border-left: 2px solid var(--p-claude); background: color-mix(in srgb, var(--p-claude) 7%, transparent);
    font-family: var(--f-claude); font-size: var(--t-2); line-height: 1.4; color: var(--ink);
  }
  .sh-agent-slip b { color: var(--p-claude); font-family: var(--f-label); font-size: var(--t-1); margin-right: var(--s-2); }
</style>
<section class="sh-a even">
  <header class="sh-a-top">
    <div class="sh-a-work">
      <h1 class="sh-a-title">The Salt Assize</h1>
      <nav class="sh-a-works">
        <span class="on">The Salt Assize</span>
        <span>The Cost of a Thing</span>
        <span>+ New work</span>
      </nav>
    </div>
    <div class="sh-a-actions">
      <span class="sh-btn-quiet">People</span>
      <span class="sh-btn-quiet">Versions · 9</span>
      <span class="sh-btn-quiet">Export</span>
      <span class="sh-btn-primary">Continue · Ch. II</span>
    </div>
  </header>
  <div class="sh-a-spread">
    <div class="sh-a-left">
      <div class="sh-strata">
        <div class="sh-stratum s-canon"><i></i><span><strong>18 canon notes</strong> · 64 pp</span></div>
        <div class="sh-stratum s-plan"><i></i><span><strong>10 planned</strong> · 28 scenes</span></div>
        <div class="sh-stratum s-draft"><i></i><span><strong>2 drafted</strong> · 981 words</span></div>
      </div>
      <div class="sh-a-spine">
        ${ACTS.map((act) => `
          <div class="sh-act-hd">
            <span class="sh-act-num">${act.num}</span>
            <span class="sh-act-name">${esc(act.title)}</span>
            <span class="sh-act-meta">${act.chapters.length} chapters</span>
          </div>
          ${act.chapters.map((c) => `
            <div class="sh-ch-row ${c.words ? 'is-draft' : c.state === 'thought' ? 'is-thought' : 'is-plan'} ${c.selected ? 'is-selected' : ''} ${c.current ? 'is-current' : ''}">
              <span class="sh-ch-num">${c.roman}</span>
              <div>
                <div class="sh-ch-head">
                  <span class="sh-ch-title">${esc(c.title)}</span>
                  <span class="sh-ch-state">${c.current ? 'Stopped here · 463 words' : c.words ? `${c.state} · ${c.words} words` : `${c.state} · ${c.scenes.length} scenes`}</span>
                </div>
                <p class="sh-ch-plan">${esc(c.words ? c.quote : c.plan)}</p>
                <div class="sh-ch-tags">
                  <span>${esc(c.cast.join(' · '))}</span>
                  ${c.stopped ? `<span class="sep">|</span><span>${esc(c.stopped)}</span>` : ''}
                </div>
              </div>
              <div class="sh-ch-right">
                ${c.words ? miniLeafSvg(c.current) : `<div class="sh-pips">${c.scenes.map(() => '<i class="sh-pip"></i>').join('')}</div>`}
              </div>
            </div>
          `).join('')}
        `).join('')}
      </div>
    </div>
    <aside class="sh-a-right">
      <div class="sh-prompt">
        <div class="sh-prompt-head">
          <h2 class="sh-prompt-title">III · The Tally</h2>
          <div class="sh-states"><span>Thought</span><span class="on">Planned</span><span>Drafted</span><span>Revised</span></div>
        </div>
        <p class="sh-prompt-plan">Ines opens the locked press in the reckoning house and compares the 1889 ledger against the weigh-house duplicate. She sees her own nineteen-year-old hand ruled straight down the column.</p>
        <div class="sh-scenes">
          <div class="sh-scene"><span class="grip">⋮⋮</span><span>The press behind the third sluice</span><span class="who">Ines</span></div>
          <div class="sh-scene"><span class="grip">⋮⋮</span><span>Forty shillings against thirty</span><span class="who">Ines · Hale</span></div>
          <div class="sh-scene"><span class="grip">⋮⋮</span><span>Corviston’s brass scales on the table</span><span class="who">Corviston</span></div>
          <div class="sh-scene"><span class="grip">⋮⋮</span><span>Hale defends the mended wall</span><span class="who">Hale</span></div>
        </div>
        <div class="sh-prompt-q">
          <span>“It was in her own hand, ruled straight as any other line.”</span>
          <span>Open: Does Hale already know the two books disagree?</span>
        </div>
        <div class="sh-prompt-foot">
          <span class="sh-ch-state">Act I · Low Water · 4 scenes</span>
          <span class="link">Write chapter III →</span>
        </div>
      </div>
      <div class="sh-canon">
        <div class="sh-canon-tabs">
          <span class="on">Characters · 5</span>
          <span>World · 6</span>
          <span>Threads · 4</span>
          <span>Prose &amp; History · 3</span>
          <span>Reports · 2</span>
        </div>
        <div class="sh-canon-grid">
          <div class="sh-note-item">
            <div class="sh-note-name">Ines Quarrie <small>Characters/</small></div>
            <p class="sh-note-body">Keeper of the tally at The Sound. Thirty. Counts with a string of pebbles; scar across the left palm from a rake at six.</p>
          </div>
          <div class="sh-note-item">
            <div class="sh-note-name">Tobit Quarrie <small>Characters/</small></div>
            <p class="sh-note-body">Four years younger, carter. Wants the crown licence and Hanne. Knows about the forty before she tells him.</p>
          </div>
          <div class="sh-note-item">
            <div class="sh-note-name">Perrin Hale <small>Characters/</small></div>
            <p class="sh-note-body">Weigh master for thirty-one years. Soft voice, carves. Dies Tuesday night in the Long Widow — his heart.</p>
          </div>
          <div class="sh-note-item">
            <div class="sh-note-name">Sabeth Orne <small>Characters/</small></div>
            <p class="sh-note-body">Raker, sixty, widow of the boat. Cannot read. Says the Patience was blue; it was green.</p>
          </div>
          <div class="sh-agent-slip">
            <b>Claude Code · Report</b>In Ch. II Sabeth says the Patience was blue while the Sound note fixes it green; flagged for Ch. XI when Ines reads the tally aloud.
          </div>
        </div>
      </div>
    </aside>
  </div>
</section>
`;

// ============================================================================
// DIRECTION B: THE IMPOSITION (Horizontal Broadsheet Across Acts + Cast Score)
// ============================================================================
const DIR_B = `
<style id="dir-style">
  #main { overflow: hidden; }
  .sh-b {
    height: 100%; display: grid; grid-template-rows: auto auto minmax(0, 1fr) auto;
    color: var(--ground-ink); background: transparent;
    padding: 0 var(--edge); box-sizing: border-box;
  }
  .sh-b-head {
    display: flex; align-items: baseline; justify-content: space-between; gap: var(--s-5);
    padding: var(--s-4) 0 var(--s-3); border-bottom: 1px solid var(--rule);
  }
  .sh-b-title {
    margin: 0; font-family: var(--f-display); font-style: var(--title-style, italic);
    font-weight: var(--title-weight, 400); font-size: clamp(36px, 3.2vw, 56px); line-height: .96;
    color: var(--ink);
  }
  .sh-b-nav { display: flex; align-items: baseline; gap: var(--s-4); font-family: var(--f-label); font-size: var(--t-2); color: var(--ground-soft); }
  .sh-b-nav span.on { color: var(--ink); border-bottom: 1.5px solid var(--accent); padding-bottom: 2px; }
  .sh-b-go {
    font-family: var(--f-label); font-size: var(--t-2); font-weight: 600;
    color: var(--on-act, var(--ground)); background: var(--act, var(--accent));
    padding: 0 var(--s-4); height: var(--control-h); display: inline-flex; align-items: center;
  }
  /* Interactive cast & thread ribbon */
  .sh-b-cast {
    display: flex; align-items: center; gap: var(--s-4); padding: var(--s-2) 0;
    border-bottom: 1px solid var(--rule); font-family: var(--f-label); font-size: var(--t-2);
    overflow: hidden;
  }
  .sh-b-chip { display: inline-flex; align-items: center; gap: 7px; color: var(--ground-soft); white-space: nowrap; }
  .sh-b-chip.on { color: var(--ink); font-weight: 600; }
  .sh-b-chip i { width: 8px; height: 8px; border-radius: 50%; display: inline-block; }
  .sh-b-cast-meta { margin-left: auto; font-size: var(--t-1); color: var(--ground-soft); font-variant-numeric: lining-nums; }
  /* Grand 3-Act Horizontal Broadsheet */
  .sh-b-acts {
    display: grid; grid-template-columns: repeat(3, minmax(0, 1fr));
    min-height: 0; border-bottom: 1px solid var(--rule);
  }
  .sh-b-col {
    display: flex; flex-direction: column; min-height: 0;
    padding: var(--s-3) var(--s-4) var(--s-3) 0;
    border-right: 1px solid var(--rule);
  }
  .sh-b-col + .sh-b-col { padding-left: var(--s-4); }
  .sh-b-col:last-child { border-right: 0; padding-right: 0; }
  .sh-b-act-hd {
    display: flex; align-items: baseline; justify-content: space-between;
    padding-bottom: var(--s-2); margin-bottom: var(--s-2);
    border-bottom: 1.5px solid color-mix(in srgb, var(--ink) 35%, transparent);
  }
  .sh-b-act-hd h2 { margin: 0; font-family: var(--f-display); font-style: italic; font-size: var(--t-4); color: var(--ink); font-weight: 400; }
  .sh-b-act-hd span { font-family: var(--f-label); font-size: var(--t-1); color: var(--ground-soft); }
  .sh-b-list { display: flex; flex-direction: column; gap: var(--s-2); overflow: hidden auto; min-height: 0; }
  .sh-folio {
    padding: var(--s-2) var(--s-3); position: relative;
    border-left: 2px solid var(--rule);
    background: transparent;
  }
  .sh-folio.is-draft {
    background: var(--leaf);
    border: 1px solid color-mix(in srgb, var(--ink) 18%, transparent);
    border-left: 3px solid var(--accent);
    box-shadow: inset 1px 1px 0 color-mix(in srgb, #fff 35%, transparent);
  }
  .sh-folio.is-current::after {
    content: ""; position: absolute; top: 0; right: 12px; width: 7px; height: 22px; background: var(--accent);
  }
  .sh-folio.is-plan {
    background: color-mix(in srgb, var(--ground-2) 60%, transparent);
    border-left: 2px solid var(--ink-soft);
  }
  .sh-folio.is-thought {
    border-left: 2px dotted var(--ink-soft);
    background: transparent;
  }
  .sh-folio-hd { display: flex; align-items: baseline; gap: var(--s-2); }
  .sh-folio-no { font-family: var(--f-display); font-style: italic; font-size: var(--t-3); color: var(--accent); }
  .sh-folio.is-thought .sh-folio-no { color: var(--ground-soft); }
  .sh-folio-title { font-family: var(--f-text); font-size: var(--t-3); font-weight: 600; color: var(--ink); }
  .sh-folio.is-thought .sh-folio-title { font-weight: 400; font-style: italic; }
  .sh-folio-st { margin-left: auto; font-family: var(--f-label); font-size: var(--t-1); color: var(--ground-soft); }
  .sh-folio.is-draft .sh-folio-st { color: var(--accent); }
  .sh-folio-body {
    margin: 4px 0 0; font-family: var(--f-you); font-style: italic; font-size: var(--t-2);
    line-height: 1.38; color: var(--ground-soft);
  }
  .sh-folio.is-draft .sh-folio-body { font-family: var(--f-text); font-style: normal; color: var(--ink); opacity: .9; }
  .sh-folio-scenes {
    display: flex; flex-wrap: wrap; gap: 4px var(--s-3); margin-top: 6px;
    font-family: var(--f-label); font-size: var(--t-1); color: var(--ground-ink);
  }
  .sh-folio-scenes span::before { content: "— "; color: var(--ground-soft); }
  .sh-folio-who { margin-top: 5px; font-family: var(--f-label); font-size: var(--t-1); color: var(--ground-soft); display: flex; gap: var(--s-2); }
  /* Foot Canon Register */
  .sh-b-foot {
    display: grid; grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: 0; padding: var(--s-3) 0 var(--s-4);
  }
  .sh-b-reg { padding-right: var(--s-4); border-right: 1px solid var(--rule); min-width: 0; }
  .sh-b-reg + .sh-b-reg { padding-left: var(--s-4); }
  .sh-b-reg:last-child { border-right: 0; padding-right: 0; }
  .sh-b-reg h3 {
    margin: 0 0 6px; font-family: var(--f-label); font-size: var(--t-1); letter-spacing: var(--label-track, .06em);
    text-transform: var(--label-case, none); color: var(--ground-soft); display: flex; justify-content: space-between;
  }
  .sh-b-reg ul { list-style: none; margin: 0; padding: 0; display: grid; gap: 3px; font-family: var(--f-you); font-size: var(--t-2); color: var(--ink); }
  .sh-b-reg li { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .sh-b-reg li em { color: var(--ground-soft); font-style: italic; margin-left: 6px; font-size: var(--t-1); }
  .sh-b-reg .ag-c { color: var(--p-claude); font-family: var(--f-claude); }
  .sh-b-reg .ag-x { color: var(--p-codex); font-family: var(--f-codex); font-size: var(--t-1); }
</style>
<section class="sh-b even">
  <header class="sh-b-head">
    <div style="display:flex;align-items:baseline;gap:var(--s-5)">
      <h1 class="sh-b-title">The Salt Assize</h1>
      <nav class="sh-b-nav">
        <span class="on">Broadsheet</span>
        <span>People</span>
        <span>Days</span>
        <span>Versions · 9</span>
        <span>Export</span>
      </nav>
    </div>
    <div style="display:flex;align-items:center;gap:var(--s-3)">
      <span class="sh-b-nav"><span>The Cost of a Thing</span><span>+ New work</span></span>
      <span class="sh-b-go">Continue · Ch. II</span>
    </div>
  </header>
  <div class="sh-b-cast">
    ${CAST_STRANDS.map((s, idx) => `<span class="sh-b-chip ${idx === 0 ? 'on' : ''}"><i style="background:${s.color}"></i>${esc(s.name)}</span>`).join('')}
    <span class="sh-b-chip"><i style="border:1.5px solid var(--ink-soft)"></i>The key</span>
    <span class="sh-b-chip"><i style="border:1.5px solid var(--ink-soft)"></i>The green boat</span>
    <span class="sh-b-cast-meta">18 canon notes · 28 planned scenes · 2 chapters drafted (981 words)</span>
  </div>
  <div class="sh-b-acts">
    ${ACTS.map((act) => `
      <div class="sh-b-col">
        <div class="sh-b-act-hd">
          <h2>Act ${act.num} · ${esc(act.title)}</h2>
          <span>${act.chapters.filter((c) => c.words).length ? `${act.chapters.filter((c) => c.words).length} drafted · ` : ''}${act.chapters.length} chapters</span>
        </div>
        <div class="sh-b-list">
          ${act.chapters.map((c) => `
            <article class="sh-folio ${c.words ? 'is-draft' : c.state === 'thought' ? 'is-thought' : 'is-plan'} ${c.current ? 'is-current' : ''}">
              <div class="sh-folio-hd">
                <span class="sh-folio-no">${c.roman}</span>
                <span class="sh-folio-title">${esc(c.title)}</span>
                <span class="sh-folio-st">${c.current ? 'Stopped here' : c.words ? `${c.words} words` : c.state}</span>
              </div>
              <p class="sh-folio-body">${esc(c.words ? c.excerpt.slice(0, 155) + '…' : c.plan)}</p>
              ${!c.words ? `<div class="sh-folio-scenes">${c.scenes.slice(0, 3).map((s) => `<span>${esc(s)}</span>`).join('')}</div>` : ''}
              <div class="sh-folio-who">${esc(c.cast.join(' · '))}${c.stopped ? ` · <em>${esc(c.stopped)}</em>` : ''}</div>
            </article>
          `).join('')}
        </div>
      </div>
    `).join('')}
  </div>
  <footer class="sh-b-foot">
    <div class="sh-b-reg">
      <h3><span>Characters</span><span>5 notes · 18 pp</span></h3>
      <ul>
        <li>Ines Quarrie <em>keeper of the tally</em></li>
        <li>Tobit Quarrie <em>knows about the forty</em></li>
        <li>Perrin Hale <em>dies Tuesday night</em></li>
        <li>Sabeth Orne <em>blue boat / green boat</em></li>
      </ul>
    </div>
    <div class="sh-b-reg">
      <h3><span>World &amp; Law</span><span>6 notes · 24 pp</span></h3>
      <ul>
        <li>The Assize <em>first Thursday in October</em></li>
        <li>The Sound <em>nineteen pans, the causeway</em></li>
        <li>The Salt Charter <em>oiled beam, short measure</em></li>
        <li>Tide Tables <em>three hours off low water</em></li>
      </ul>
    </div>
    <div class="sh-b-reg">
      <h3><span>Threads &amp; Prose</span><span>7 notes · 22 pp</span></h3>
      <ul>
        <li>The key thrown in the sea</li>
        <li>Who buys the beam?</li>
        <li>Mercy’s clocks at Callow</li>
        <li>Prose guide <em>spare coastal cadence</em></li>
      </ul>
    </div>
    <div class="sh-b-reg">
      <h3><span>Reports &amp; Classics</span><span>2 · 3 books</span></h3>
      <ul>
        <li class="ag-c">Claude · Patience colour in II &amp; XI</li>
        <li class="ag-x">Codex · 12-year tally span checks</li>
        <li>Moby-Dick <em>Melville · 6 marks</em></li>
        <li>Walden <em>Thoreau · 4 marks</em></li>
      </ul>
    </div>
  </footer>
</section>
`;

// ============================================================================
// DIRECTION C: THE SEWING FRAME / ATELIER (Panorama of Gatherings + Woven Strands + 3-Register Desk)
// ============================================================================
const DIR_C = `
<style id="dir-style">
  #main { overflow: hidden; }
  .sh-c {
    height: 100%; display: grid; grid-template-rows: auto auto minmax(0, 1fr);
    color: var(--ground-ink); background: transparent;
    padding: 0 var(--edge); box-sizing: border-box;
  }
  .sh-c-top {
    display: flex; align-items: flex-end; justify-content: space-between; gap: var(--s-5);
    padding: var(--s-4) 0 var(--s-3);
  }
  .sh-c-title-wrap { display: flex; align-items: baseline; gap: var(--s-4); min-width: 0; }
  .sh-c-title {
    margin: 0; font-family: var(--f-display); font-style: var(--title-style, italic);
    font-weight: var(--title-weight, 400); font-size: clamp(38px, 3.3vw, 58px); line-height: .94;
    letter-spacing: -.015em; color: var(--ink);
  }
  .sh-c-sub {
    display: flex; align-items: baseline; gap: var(--s-3);
    font-family: var(--f-label); font-size: var(--t-2); color: var(--ground-soft);
  }
  .sh-c-sub span.on { color: var(--ink); border-bottom: 1.5px solid var(--accent); padding-bottom: 2px; }
  .sh-c-acts-bar { display: flex; align-items: center; gap: var(--s-3); }
  .sh-c-link { font-family: var(--f-label); font-size: var(--t-2); color: var(--ground-soft); padding: 0 var(--s-2); height: var(--control-h); display: inline-flex; align-items: center; }
  .sh-c-primary {
    font-family: var(--f-label); font-size: var(--t-2); font-weight: 600;
    color: var(--on-act, var(--ground)); background: var(--act, var(--accent));
    padding: 0 var(--s-4); height: var(--control-h); display: inline-flex; align-items: center; gap: var(--s-2);
  }
  /* Upper Panorama: All 12 chapters as physical gatherings + woven strands */
  .sh-c-pan {
    border-top: 1px solid var(--rule); border-bottom: 1px solid var(--rule);
    padding: var(--s-3) 0 var(--s-2);
    background: color-mix(in srgb, var(--ground-2) 45%, transparent);
    margin: 0 calc(var(--edge) * -1); padding-inline: var(--edge);
  }
  .sh-c-brackets {
    display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: var(--s-3);
    margin-bottom: var(--s-2);
  }
  .sh-c-bracket {
    display: flex; align-items: baseline; justify-content: space-between;
    border-bottom: 1px solid color-mix(in srgb, var(--ink) 26%, transparent); padding-bottom: 3px;
  }
  .sh-c-bracket b { font-family: var(--f-display); font-style: italic; font-weight: 400; font-size: var(--t-3); color: var(--ink); }
  .sh-c-bracket span { font-family: var(--f-label); font-size: var(--t-1); color: var(--ground-soft); }
  .sh-c-gatherings {
    display: grid; grid-template-columns: repeat(12, minmax(0, 1fr)); gap: var(--s-2);
    align-items: end;
  }
  .sh-g {
    display: flex; flex-direction: column; gap: 5px; min-width: 0; position: relative;
  }
  .sh-g-leaf {
    height: clamp(78px, 11vh, 112px); padding: 7px 7px 6px; box-sizing: border-box;
    display: flex; flex-direction: column; justify-content: space-between; position: relative;
    overflow: hidden;
  }
  .sh-g.is-draft .sh-g-leaf {
    background: var(--leaf);
    border: 1px solid color-mix(in srgb, var(--ink) 28%, transparent);
    box-shadow: 3px 3px 0 color-mix(in srgb, var(--leaf) 85%, var(--ground)), 4px 4px 0 color-mix(in srgb, var(--ink) 18%, transparent);
  }
  .sh-g.is-plan .sh-g-leaf {
    background: color-mix(in srgb, var(--leaf) 55%, var(--ground));
    border: 1px solid color-mix(in srgb, var(--ink) 20%, transparent);
    background-image: repeating-linear-gradient(0deg, transparent 0 11px, color-mix(in srgb, var(--rule) 55%, transparent) 11px 12px);
  }
  .sh-g.is-thought .sh-g-leaf {
    height: clamp(62px, 8.5vh, 88px);
    background: transparent;
    border: 1px dashed color-mix(in srgb, var(--ink-soft) 55%, transparent);
  }
  .sh-g.is-selected .sh-g-leaf {
    border-color: var(--accent);
    box-shadow: 0 0 0 1.5px var(--accent);
  }
  .sh-g.is-current .sh-g-leaf::after {
    content: ""; position: absolute; top: 0; right: 8px; width: 7px; height: 24px; background: var(--accent);
  }
  .sh-g-roman { font-family: var(--f-display); font-style: italic; font-size: var(--t-2); color: var(--accent); line-height: 1; }
  .sh-g.is-thought .sh-g-roman { color: var(--ground-soft); }
  .sh-g-lines { display: grid; gap: 3px; margin: 4px 0; }
  .sh-g-lines i { display: block; height: 2px; background: var(--ink); opacity: .45; }
  .sh-g.is-plan .sh-g-lines i { height: 3px; opacity: .32; }
  .sh-g-q { font-family: var(--f-you); font-style: italic; font-size: 11px; line-height: 1.25; color: var(--ground-soft); overflow: hidden; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; }
  .sh-g-meta { font-family: var(--f-label); font-size: 11px; color: var(--ground-soft); font-variant-numeric: lining-nums; }
  .sh-g.is-draft .sh-g-meta { color: var(--accent); }
  .sh-g-name {
    font-family: var(--f-text); font-size: var(--t-1); line-height: 1.2; color: var(--ink);
    white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
  }
  .sh-g.is-selected .sh-g-name { color: var(--accent); font-weight: 600; }
  /* Woven strands directly under the 12 chapters */
  .sh-c-strands {
    position: relative; margin-top: var(--s-2); padding-top: var(--s-1);
    display: grid; grid-template-columns: 116px minmax(0, 1fr); align-items: center; gap: var(--s-2);
  }
  .sh-c-snames { display: grid; gap: 2px; font-family: var(--f-label); font-size: 11px; color: var(--ground-soft); }
  .sh-c-snames span { display: flex; align-items: center; gap: 6px; line-height: 16px; }
  .sh-c-snames i { width: 6px; height: 6px; border-radius: 50%; flex: none; }
  .sh-c-svg { width: 100%; height: 86px; display: block; overflow: visible; }
  /* Lower 3-Register Atelier Workbench */
  .sh-c-desk {
    display: grid; grid-template-columns: minmax(0, 1.05fr) minmax(0, 1.15fr) minmax(0, .85fr);
    min-height: 0; padding: var(--s-4) 0;
  }
  .sh-c-reg {
    display: flex; flex-direction: column; min-height: 0; overflow: hidden;
    padding-right: var(--s-5); border-right: 1px solid var(--rule);
  }
  .sh-c-reg + .sh-c-reg { padding-left: var(--s-5); }
  .sh-c-reg:last-child { border-right: 0; padding-right: 0; }
  .sh-reg-hd {
    display: flex; align-items: baseline; justify-content: space-between; gap: var(--s-2);
    padding-bottom: var(--s-2); border-bottom: 1px solid var(--rule); margin-bottom: var(--s-3);
  }
  .sh-reg-hd h2 { margin: 0; font-family: var(--f-display); font-style: italic; font-weight: 400; font-size: var(--t-5); color: var(--ink); line-height: 1; }
  .sh-reg-hd span { font-family: var(--f-label); font-size: var(--t-1); color: var(--ground-soft); }
  .sh-reg-states { display: flex; gap: var(--s-3); font-family: var(--f-label); font-size: var(--t-1); color: var(--ground-soft); margin-bottom: var(--s-2); }
  .sh-reg-states b { font-weight: 600; color: var(--accent); border-bottom: 1.5px solid var(--accent); }
  .sh-reg-plan { margin: 0 0 var(--s-3); font-family: var(--f-you); font-size: var(--t-3); line-height: 1.48; color: var(--ink-you, var(--ink)); }
  .sh-reg-scenes { display: grid; border-top: 1px solid var(--rule); }
  .sh-reg-sc {
    display: grid; grid-template-columns: 18px minmax(0, 1fr) auto; gap: var(--s-2);
    padding: 7px 0; border-bottom: 1px solid color-mix(in srgb, var(--rule) 55%, transparent);
    font-family: var(--f-you); font-size: var(--t-2); color: var(--ink);
  }
  .sh-reg-sc .g { color: var(--ground-soft); font-family: var(--f-mono); font-size: 11px; }
  .sh-reg-sc .w { color: var(--ground-soft); font-family: var(--f-label); font-size: var(--t-1); }
  .sh-reg-quote {
    margin-top: var(--s-3); padding-left: var(--s-3); border-left: 2px solid var(--accent);
    font-family: var(--f-you); font-style: italic; font-size: var(--t-2); color: var(--ground-ink);
  }
  .sh-reg-foot { margin-top: auto; padding-top: var(--s-3); display: flex; align-items: center; justify-content: space-between; font-family: var(--f-label); font-size: var(--t-2); }
  .sh-reg-foot a { color: var(--accent); text-decoration: underline; text-underline-offset: 4px; }
  /* Center: Live Canon Folder + Open Markdown Note */
  .sh-canon-split { display: grid; grid-template-columns: 158px minmax(0, 1fr); gap: var(--s-4); min-height: 0; flex: 1; }
  .sh-tree { display: flex; flex-direction: column; gap: 3px; font-family: var(--f-label); font-size: var(--t-2); border-right: 1px solid color-mix(in srgb, var(--rule) 65%, transparent); padding-right: var(--s-3); overflow: hidden; }
  .sh-tree-dir { font-size: var(--t-1); color: var(--ground-soft); margin-top: var(--s-2); letter-spacing: .04em; }
  .sh-tree-dir:first-child { margin-top: 0; }
  .sh-tree-file { color: var(--ink); padding: 2px 6px; margin-left: -6px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .sh-tree-file.on { color: var(--accent); background: color-mix(in srgb, var(--accent) 9%, transparent); font-weight: 600; }
  .sh-note-view { display: flex; flex-direction: column; gap: var(--s-2); min-width: 0; overflow: hidden; }
  .sh-note-view h3 { margin: 0; font-family: var(--f-display); font-style: italic; font-weight: 400; font-size: var(--t-4); color: var(--ink); }
  .sh-note-view p { margin: 0; font-family: var(--f-you); font-size: var(--t-2); line-height: 1.5; color: var(--ink); }
  .sh-note-view .wl { color: var(--accent); text-decoration: underline; text-decoration-thickness: 1px; text-underline-offset: 3px; }
  .sh-note-view .note-meta { margin-top: auto; font-family: var(--f-label); font-size: var(--t-1); color: var(--ground-soft); display: flex; justify-content: space-between; border-top: 1px solid var(--rule); padding-top: var(--s-2); }
  /* Right: Open Questions, Agent Reports & Classics */
  .sh-voices { display: flex; flex-direction: column; gap: var(--s-3); overflow: hidden; }
  .sh-q-list { display: grid; gap: 6px; font-family: var(--f-you); font-style: italic; font-size: var(--t-2); color: var(--ink); }
  .sh-q-list div { padding-left: var(--s-3); border-left: 1.5px solid var(--rule); }
  .sh-rep {
    padding: var(--s-2) var(--s-3);
    border-left: 2px solid var(--p-claude);
    background: color-mix(in srgb, var(--p-claude) 7%, transparent);
    font-family: var(--f-claude); font-size: var(--t-2); line-height: 1.42; color: var(--ink);
  }
  .sh-rep.is-codex { border-left-color: var(--p-codex); background: color-mix(in srgb, var(--p-codex) 7%, transparent); font-family: var(--f-codex); font-size: var(--t-1); }
  .sh-rep b { display: block; font-family: var(--f-label); font-size: var(--t-1); color: var(--p-claude); margin-bottom: 2px; }
  .sh-rep.is-codex b { color: var(--p-codex); }
  .sh-classics { margin-top: auto; border-top: 1px solid var(--rule); padding-top: var(--s-2); display: grid; gap: 4px; }
  .sh-classics small { font-family: var(--f-label); font-size: var(--t-1); color: var(--ground-soft); }
  .sh-classic-row { display: flex; justify-content: space-between; font-family: var(--f-text); font-size: var(--t-2); color: var(--ink); }
  .sh-classic-row i { font-family: var(--f-label); font-style: normal; font-size: var(--t-1); color: var(--ground-soft); }
  @media (max-width: 1360px) {
    .sh-c-desk { grid-template-columns: minmax(0, 1fr) minmax(0, 1.05fr) minmax(0, .82fr); }
    .sh-c-reg { padding-right: var(--s-4); }
    .sh-c-reg + .sh-c-reg { padding-left: var(--s-4); }
    .sh-canon-split { grid-template-columns: 128px minmax(0, 1fr); gap: var(--s-3); }
    .sh-c-strands { grid-template-columns: 96px minmax(0, 1fr); }
    .sh-c-svg { height: 74px; }
  }
</style>
<section class="sh-c even">
  <header class="sh-c-top">
    <div class="sh-c-title-wrap">
      <h1 class="sh-c-title">The Salt Assize</h1>
      <nav class="sh-c-sub">
        <span class="on">The Salt Assize</span>
        <span>The Cost of a Thing</span>
        <span>+ New work</span>
      </nav>
    </div>
    <div class="sh-c-acts-bar">
      <span class="sh-c-link">People</span>
      <span class="sh-c-link">Days</span>
      <span class="sh-c-link">Versions · 9</span>
      <span class="sh-c-link">Export</span>
      <span class="sh-c-primary">Continue · Ch. II</span>
    </div>
  </header>

  <div class="sh-c-pan">
    <div class="sh-c-brackets">
      ${ACTS.map((a) => `<div class="sh-c-bracket"><b>Act ${a.num} · ${esc(a.title)}</b><span>${a.chapters.length} chapters</span></div>`).join('')}
    </div>
    <div class="sh-c-gatherings">
      ${ALL_CHAPTERS.map((c) => `
        <div class="sh-g ${c.words ? 'is-draft' : c.state === 'thought' ? 'is-thought' : 'is-plan'} ${c.selected ? 'is-selected' : ''} ${c.current ? 'is-current' : ''}">
          <div class="sh-g-leaf">
            <span class="sh-g-roman">${c.roman}</span>
            ${c.words
              ? `<div class="sh-g-lines"><i style="width:92%"></i><i style="width:78%"></i><i style="width:96%"></i><i style="width:84%"></i><i style="width:62%"></i></div>`
              : c.state === 'planned'
                ? `<div class="sh-g-lines">${c.scenes.slice(0, 4).map((_, k) => `<i style="width:${88 - k * 11}%"></i>`).join('')}</div>`
                : `<div class="sh-g-q">${esc(c.quote)}</div>`
            }
            <span class="sh-g-meta">${c.current ? '463 w · here' : c.words ? `${c.words} w` : c.state === 'planned' ? `${c.scenes.length} sc.` : 'thought'}</span>
          </div>
          <span class="sh-g-name">${esc(c.title)}</span>
        </div>
      `).join('')}
    </div>
    <div class="sh-c-strands">
      <div class="sh-c-snames">
        ${CAST_STRANDS.map((s) => `<span><i style="background:${s.color}"></i>${esc(s.name.split(' ')[0])}</span>`).join('')}
      </div>
      <svg class="sh-c-svg" viewBox="0 0 1200 86" preserveAspectRatio="none" aria-hidden="true">
        ${CAST_STRANDS.map((s, idx) => {
          const y = 9 + idx * 17;
          return `
            <path d="${strandPath(s.w, y, 6)}" fill="none" stroke="${s.color}" stroke-width="${idx === 0 ? 1.8 : 1.2}" opacity="${idx === 0 ? 0.92 : 0.65}" />
            ${strandNodes(s.w, y, 6, s.color)}
          `;
        }).join('')}
      </svg>
    </div>
  </div>

  <div class="sh-c-desk">
    <section class="sh-c-reg">
      <div class="sh-reg-hd">
        <h2>III · The Tally</h2>
        <span>Act I · Low Water</span>
      </div>
      <div class="sh-reg-states">
        <span>Thought</span><b>Planned</b><span>Drafted</span><span>Revised</span>
      </div>
      <p class="sh-reg-plan">Ines opens the locked press in the reckoning house and compares the 1889 ledger against the weigh-house duplicate.</p>
      <div class="sh-reg-scenes">
        <div class="sh-reg-sc"><span class="g">⋮⋮</span><span>The press behind the third sluice</span><span class="w">Ines</span></div>
        <div class="sh-reg-sc"><span class="g">⋮⋮</span><span>Forty shillings against thirty</span><span class="w">Ines · Hale</span></div>
        <div class="sh-reg-sc"><span class="g">⋮⋮</span><span>Corviston’s brass scales</span><span class="w">Corviston</span></div>
        <div class="sh-reg-sc"><span class="g">⋮⋮</span><span>Hale defends the mended wall</span><span class="w">Hale</span></div>
      </div>
      <div class="sh-reg-quote">“It was in her own hand, ruled straight as any other line.”</div>
      <div class="sh-reg-foot">
        <span style="color:var(--ground-soft)">+ Add scene · Drag to another chapter</span>
        <a>Open page →</a>
      </div>
    </section>

    <section class="sh-c-reg">
      <div class="sh-reg-hd">
        <h2>Canon</h2>
        <span>The Salt Assize/ · 18 notes</span>
      </div>
      <div class="sh-canon-split">
        <div class="sh-tree">
          <span class="sh-tree-dir">CHARACTERS</span>
          <span class="sh-tree-file on">Ines Quarrie</span>
          <span class="sh-tree-file">Tobit Quarrie</span>
          <span class="sh-tree-file">Perrin Hale</span>
          <span class="sh-tree-file">Sabeth Orne</span>
          <span class="sh-tree-file">Corviston</span>
          <span class="sh-tree-dir">WORLD</span>
          <span class="sh-tree-file">The Assize</span>
          <span class="sh-tree-file">The Sound</span>
          <span class="sh-tree-file">The Salt Charter</span>
          <span class="sh-tree-dir">PLOT &amp; PROSE</span>
          <span class="sh-tree-file">Threads</span>
          <span class="sh-tree-file">Prose Guide</span>
        </div>
        <div class="sh-note-view">
          <h3>Ines Quarrie</h3>
          <p>Keeper of the tally at <span class="wl">The Sound</span>. Thirty. Sister of <span class="wl">Tobit Quarrie</span>.</p>
          <p>Counts with a string of pebbles in her pocket. Scar across the left palm, from a rake, when she was six.</p>
          <p>What she wants: that it should stay written and never be read.</p>
          <p>What she is afraid of: not the court. That somebody will say <em>is that all?</em></p>
          <div class="note-meta">
            <span>memory/notes/The Salt Assize/Characters/Ines Quarrie.md</span>
            <span style="color:var(--accent)">Open in Notes</span>
          </div>
        </div>
      </div>
    </section>

    <section class="sh-c-reg">
      <div class="sh-reg-hd">
        <h2>Open</h2>
        <span>4 threads · 2 reports</span>
      </div>
      <div class="sh-voices">
        <div class="sh-q-list">
          <div>Why does she come back from Callow? Mercy’s clocks?</div>
          <div>The beam: who buys it after the assize?</div>
          <div>Does Sabeth forgive? Not in words.</div>
        </div>
        <div class="sh-rep">
          <b>Claude Code</b>
          Sabeth remembers the Patience as blue in Ch. II; The Sound note marks it green. Ready to surface in Ch. XI.
        </div>
        <div class="sh-rep is-codex">
          <b>Codex</b>
          12-year tally span aligns with the winter wall repair (11 years ago) across Ch. I, II and World/The Sound.
        </div>
        <div class="sh-classics">
          <small>COMPANIONS IN YOUR LIBRARY</small>
          <div class="sh-classic-row"><span>Moby-Dick</span><i>6 marks</i></div>
          <div class="sh-classic-row"><span>Walden</span><i>4 marks</i></div>
          <div class="sh-classic-row"><span>Middlemarch</span><i>3 marks</i></div>
        </div>
      </div>
    </section>
  </div>
</section>
`;

// ============================================================================
// BEGINNING DOORWAY (When starting a new work — never an empty title page)
// ============================================================================
const DIR_BEGIN = `
<style id="dir-style">
  #main { overflow: hidden; }
  .sh-beg {
    height: 100%; display: grid; grid-template-rows: auto minmax(0, 1fr);
    padding: var(--s-6) var(--edge) var(--s-5); box-sizing: border-box;
    color: var(--ground-ink); background: transparent;
  }
  .sh-beg-head { max-width: 780px; padding-bottom: var(--s-5); border-bottom: 1px solid var(--rule); }
  .sh-beg-title {
    width: 100%; border: 0; background: none; padding: 0; margin: 0;
    font-family: var(--f-display); font-style: var(--title-style, italic); font-weight: var(--title-weight, 400);
    font-size: clamp(44px, 4.2vw, 68px); line-height: 1; color: var(--ink);
  }
  .sh-beg-kinds { display: flex; gap: var(--s-4); margin-top: var(--s-3); font-family: var(--f-label); font-size: var(--t-2); color: var(--ground-soft); }
  .sh-beg-kinds span.on { color: var(--ink); border-bottom: 2px solid var(--accent); padding-bottom: 3px; }
  .sh-beg-ways {
    display: grid; grid-template-columns: repeat(4, minmax(0, 1fr));
    padding-top: var(--s-5); align-items: start;
  }
  .sh-way {
    padding-right: var(--s-5); border-right: 1px solid var(--rule); min-height: 360px;
    display: flex; flex-direction: column; gap: var(--s-3);
  }
  .sh-way + .sh-way { padding-left: var(--s-5); }
  .sh-way:last-child { border-right: 0; padding-right: 0; }
  .sh-way-no { font-family: var(--f-display); font-style: italic; font-size: var(--t-4); color: var(--accent); }
  .sh-way h2 { margin: 0; font-family: var(--f-display); font-style: italic; font-weight: 400; font-size: var(--t-5); color: var(--ink); line-height: 1.08; }
  .sh-way-list { display: grid; gap: 0; border-top: 1px solid var(--rule); margin-top: var(--s-2); }
  .sh-way-row {
    display: flex; justify-content: space-between; align-items: baseline;
    padding: 9px 0; border-bottom: 1px solid color-mix(in srgb, var(--rule) 55%, transparent);
    font-family: var(--f-text); font-size: var(--t-3); color: var(--ink);
  }
  .sh-way-row small { font-family: var(--f-label); font-size: var(--t-1); color: var(--ground-soft); }
  .sh-way-input {
    border: 0; border-bottom: 1px solid var(--rule); padding: 8px 0;
    font-family: var(--f-you); font-style: italic; font-size: var(--t-3); color: var(--ground-soft);
  }
  .sh-way-act { margin-top: auto; font-family: var(--f-label); font-size: var(--t-2); color: var(--accent); text-decoration: underline; text-underline-offset: 4px; }
</style>
<section class="sh-beg even">
  <header class="sh-beg-head">
    <div class="sh-beg-title">Begin a work</div>
    <div class="sh-beg-kinds">
      <span class="on">Novel</span>
      <span>Essay</span>
      <span>Paper</span>
    </div>
  </header>
  <div class="sh-beg-ways">
    <div class="sh-way">
      <span class="sh-way-no">I</span>
      <h2>From your notes</h2>
      <div class="sh-way-list">
        <div class="sh-way-row"><span>The Salt Assize</span><small>18 notes</small></div>
        <div class="sh-way-row"><span>Harbour Sketches</span><small>11 notes</small></div>
        <div class="sh-way-row"><span>Reading Notes</span><small>34 notes</small></div>
      </div>
      <span class="sh-way-act">Bind folder as canon →</span>
    </div>
    <div class="sh-way">
      <span class="sh-way-no">II</span>
      <h2>From an outline or draft</h2>
      <div class="sh-way-list">
        <div class="sh-way-row"><span>Scrivener project</span><small>.scriv</small></div>
        <div class="sh-way-row"><span>Word or Markdown</span><small>.docx · .md</small></div>
        <div class="sh-way-row"><span>Headings as chapters</span><small>paste</small></div>
      </div>
      <span class="sh-way-act">Bring in a draft →</span>
    </div>
    <div class="sh-way">
      <span class="sh-way-no">III</span>
      <h2>From a person or question</h2>
      <div class="sh-way-input">Ines Quarrie — keeper of the tally…</div>
      <div class="sh-way-input">What happens when the assessor asks for twelve years?</div>
      <span class="sh-way-act">Start the home →</span>
    </div>
    <div class="sh-way">
      <span class="sh-way-no">IV</span>
      <h2>From a first sentence</h2>
      <div class="sh-way-input">The barge came in on the Monday…</div>
      <span class="sh-way-act">Open the blank sheet →</span>
    </div>
  </div>
</section>
`;

export default async ({ page, shot, size }) => {
  const show = async (html) => {
    await page.evaluate((markup) => {
      document.getElementById('dir-style')?.remove();
      const main = document.getElementById('main');
      main.innerHTML = markup;
    }, html);
    await page.evaluate(() => document.fonts.ready);
    await page.waitForTimeout(250);
  };

  if (size === '1280x800') {
    await show(DIR_C);
    await shot('dir-c-atelier');
    await show(DIR_BEGIN);
    return;
  }

  await show(DIR_A);
  await shot('dir-a-prompt-book');
  await show(DIR_B);
  await shot('dir-b-imposition');
  await show(DIR_BEGIN);
  await shot('dir-beginning');
  await show(DIR_C);
};
