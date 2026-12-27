// Refined Direction C (The Sewing Frame / Atelier) for the new Studio (#4):
// 1. Two-part Salt Assize home (2 chapters drafted, 10 planned/thought, 18 notes)
// 2. Real-scale novel: 4 acts, 110 chapters, 60 people, 190 notes (folded act spines + open act)
// 3. Single thought and nothing else
// 4. The beginning table (existing note folders as physical piles + drafts + one line to write on)
//
// Run from app/:
//   node scripts/look-on-github.mjs studio empty mordant day 1920x1080 1280x800 do=tests/looks/studio-directions.mjs
//   node scripts/look-on-github.mjs studio empty legenda night 1920x1080 1280x800 do=tests/looks/studio-directions.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const FIX = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../fixtures/salt-assize');
const readFix = (...parts) => fs.readFileSync(path.join(FIX, ...parts), 'utf8').trim();
const esc = (s) => String(s || '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

const CH1_PROSE = readFix('draft', '01-the-assessors-barge.md').split('\n\n').slice(0, 2).join(' ');
const CH2_PROSE = readFix('draft', '02-white-ground.md').split('\n\n').slice(0, 2).join(' ');

// Hairline SVG grip (no fallback Unicode glyphs)
const GRIP = `<svg class="sh-grip" viewBox="0 0 10 14" aria-hidden="true"><circle cx="3" cy="3" r="1"/><circle cx="7" cy="3" r="1"/><circle cx="3" cy="7" r="1"/><circle cx="7" cy="7" r="1"/><circle cx="3" cy="11" r="1"/><circle cx="7" cy="11" r="1"/></svg>`;

const SALT_ACTS = [
  {
    num: 'I', title: 'Low Water', open: true,
    chapters: [
      { n: 1, roman: 'I', title: 'The Assessor’s Barge', state: 'revised', words: 518, depth: 4, preview: CH1_PROSE },
      { n: 2, roman: 'II', title: 'White Ground', state: 'drafted', words: 463, depth: 5, current: true, preview: CH2_PROSE },
      { n: 3, roman: 'III', title: 'The Tally', state: 'planned', words: 0, depth: 5, selected: true, preview: 'Ines opens the locked press behind the third sluice and lays the 1889 ledger beside the duplicate.' },
      { n: 4, roman: 'IV', title: 'Tobit', state: 'planned', words: 0, depth: 3, preview: 'Tobit wants the crown licence and Hanne; he lets slip that he already knows about the forty.' },
    ],
  },
  {
    num: 'II', title: 'The Reckoning House', open: true,
    chapters: [
      { n: 5, roman: 'V', title: 'A Dinner at the Weigh House', state: 'planned', words: 0, depth: 4, preview: 'Hale hosts Corviston; talk turns to the winter wall and the year the Patience went down.' },
      { n: 6, roman: 'VI', title: 'Brine', state: 'planned', words: 0, depth: 4, preview: 'Tuesday night on the Long Widow. Perrin Hale collapses by the sluice — his heart, not murder.' },
      { n: 7, roman: 'VII', title: 'What the Lamp Showed', state: 'planned', words: 0, depth: 5, preview: 'At four in the morning Ines reads her own ruled line aloud while Tobit holds the lamp.' },
      { n: 8, roman: 'VIII', title: 'The Causeway', state: 'thought', words: 0, depth: 1, preview: 'Why does she leave across the bar before Thursday?' },
    ],
  },
  {
    num: 'III', title: 'The Assize', open: true,
    chapters: [
      { n: 9, roman: 'IX', title: 'Callow', state: 'thought', words: 0, depth: 1, preview: 'What small thing turns her back from Callow — Mercy’s clocks?' },
      { n: 10, roman: 'X', title: 'Tobit Has a Letter', state: 'planned', words: 0, depth: 3, preview: 'Corviston asks a thing twice — the only time in the book he breaks his own rule.' },
      { n: 11, roman: 'XI', title: 'The Assize', state: 'planned', words: 0, depth: 5, preview: 'Thursday morning. The oiled beam hangs in the weigh house; Ines reads Orne’s true line.' },
      { n: 12, roman: 'XII', title: 'The Second Sky', state: 'thought', words: 0, depth: 2, preview: 'Does Sabeth forgive? Not in words.' },
    ],
  },
];

const SALT_STRANDS = [
  { name: 'Ines', color: 'var(--accent)', w: [3, 3, 3, 2, 2, 2, 3, 3, 3, 0, 3, 3] },
  { name: 'Tobit', color: 'var(--p-claude)', w: [2, 0, 1, 3, 2, 0, 3, 2, 0, 3, 2, 0] },
  { name: 'Hale', color: 'var(--p-codex)', w: [1, 1, 2, 0, 3, 3, 0, 0, 0, 0, 0, 0] },
  { name: 'Sabeth', color: 'var(--p-antigravity)', w: [0, 3, 0, 0, 0, 0, 2, 0, 0, 0, 3, 3] },
  { name: 'Corviston', color: 'var(--ink-soft)', w: [3, 0, 2, 0, 3, 0, 0, 0, 0, 3, 3, 0] },
];

// 110-chapter novel: 4 acts (Act I folded 26ch, Act II open 31ch showing window around Ch.41, Act III folded 29ch, Act IV folded 24ch)
const OPEN_ACT_CHAPTERS = [
  { n: 37, title: 'The Winter Wall', state: 'drafted', words: 1840, depth: 5, preview: 'The limestone wall above the third sluice held two winters of salt crust before it cracked along the mortar.' },
  { n: 38, title: 'Sabeth’s Basket', state: 'drafted', words: 1520, depth: 4, preview: 'She weighed every load herself after the boat was lost, counting by the notches along the oak beam.' },
  { n: 39, title: 'A Cold in the Head', state: 'planned', words: 0, depth: 4, preview: 'Corviston writes to Exeter for the duplicate tax roll of 1889 and receives no answer before dusk.' },
  { n: 40, title: 'The Long Widow', state: 'drafted', words: 2110, depth: 6, current: true, preview: 'On a still evening in October the largest pan held the whole cloudbank upside down like dark glass.' },
  { n: 41, title: 'What the Lamp Showed', state: 'planned', words: 0, depth: 6, selected: true, preview: 'Ines sets the lamp where it cannot be seen from the road and reads her nineteen-year-old hand aloud to Tobit.' },
  { n: 42, title: 'Ninety Steps', state: 'planned', words: 0, depth: 4, preview: 'Tobit carries the dry folio up from the press while the tide turns against the outer boards.' },
  { n: 43, title: 'Mercy’s Clocks', state: 'planned', words: 0, depth: 3, preview: 'In the back room behind the weigh house, three brass clocks keep three different hours of the ebb.' },
  { n: 44, title: 'The Salt Charter', state: 'thought', words: 0, depth: 2, preview: 'Who first oiled the beam, and who still remembers the year it was last used?' },
  { n: 45, title: 'Before Four', state: 'planned', words: 0, depth: 4, preview: 'Carts begin along the causeway; Ines hides the ledger key beneath the loose flagstone by the threshold.' },
  { n: 46, title: 'Rain on the Boards', state: 'thought', words: 0, depth: 1, preview: 'Does Sabeth see the light in the reckoning house from her cottage?' },
];

function strandSvg(strands, cols, height = 76) {
  const step = 1200 / cols;
  const pitch = height / Math.max(1, strands.length);
  return `<svg class="sh-svg" viewBox="0 0 1200 ${height}" preserveAspectRatio="none" aria-hidden="true">
    ${strands.map((s, idx) => {
      const yBase = pitch * (idx + 0.5);
      let d = '';
      const pts = [];
      s.w.forEach((w, i) => {
        const x = (i + 0.5) * step;
        const y = yBase + (w ? Math.sin(i * 1.1 + idx) * 3.2 : 0);
        pts.push([x, y, w]);
        if (i === 0) d += `M ${x.toFixed(1)} ${y.toFixed(1)}`;
        else {
          const [px, py] = pts[i - 1];
          const cx = ((px + x) / 2).toFixed(1);
          d += ` C ${cx} ${py.toFixed(1)}, ${cx} ${y.toFixed(1)}, ${x.toFixed(1)} ${y.toFixed(1)}`;
        }
      });
      const dots = pts.filter(([, , w]) => w > 0).map(([x, y, w]) =>
        `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${(2 + w * 1.65).toFixed(1)}" fill="${s.color}" />`
      ).join('');
      return `<path d="${d}" fill="none" stroke="${s.color}" stroke-width="${idx === 0 ? 1.7 : 1.15}" opacity="${idx === 0 ? 0.92 : 0.62}" />${dots}`;
    }).join('')}
  </svg>`;
}

// Physical paper-stack shadow whose depth reflects total thinking (draft + plan + scenes + notes)
function stackShadow(depth) {
  const layers = Math.max(1, Math.min(6, depth));
  const shadows = [];
  for (let i = 1; i <= layers; i++) {
    const off = i * 2;
    shadows.push(`${off}px ${off}px 0 var(--leaf)`);
    shadows.push(`${off}px ${off}px 0 1px color-mix(in srgb, var(--ink) ${Math.max(10, 26 - i * 3)}%, transparent)`);
  }
  return shadows.join(', ');
}

const SHARED_CSS = `
<style id="dir-style">
  #main { overflow: hidden; }
  .sh {
    height: 100%; display: grid; grid-template-rows: auto auto minmax(0, 1fr);
    color: var(--ground-ink); background: transparent;
    padding: 0 var(--edge); box-sizing: border-box;
  }
  /* Header: title once, quiet secondary actions, primary button names the chapter */
  .sh-top {
    display: flex; align-items: baseline; justify-content: space-between; gap: var(--s-5);
    padding: var(--s-4) 0 var(--s-3);
  }
  .sh-top-l { display: flex; align-items: baseline; gap: var(--s-4); min-width: 0; }
  .sh-title {
    margin: 0; font-family: var(--f-display); font-style: var(--title-style, italic);
    font-weight: var(--title-weight, 400); font-size: clamp(36px, 3.3vw, 56px); line-height: .95;
    letter-spacing: -.015em; color: var(--ink);
  }
  .sh-quiet {
    font-family: var(--f-label); font-size: var(--t-2); color: var(--ground-soft);
    padding: 0 var(--s-2); height: var(--control-h); display: inline-flex; align-items: center;
  }
  .sh-top-r { display: flex; align-items: center; gap: var(--s-2); flex: none; }
  .sh-primary {
    font-family: var(--f-label); font-size: var(--t-2); font-weight: 600;
    color: var(--on-act, var(--ground)); background: var(--act, var(--accent));
    padding: 0 var(--s-4); height: var(--control-h); display: inline-flex; align-items: center;
    margin-left: var(--s-2);
  }
  /* Upper Panorama: taller, breathing, physical gatherings with REAL words */
  .sh-pan {
    border-top: 1px solid var(--rule); border-bottom: 1px solid var(--rule);
    padding: var(--s-4) var(--edge) var(--s-3);
    margin: 0 calc(var(--edge) * -1);
    background: color-mix(in srgb, var(--ground-2) 42%, transparent);
  }
  .sh-brackets {
    display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: var(--s-4);
    margin-bottom: var(--s-3);
  }
  .sh-bracket {
    display: flex; align-items: baseline; justify-content: space-between;
    border-bottom: 1px solid color-mix(in srgb, var(--ink) 26%, transparent); padding-bottom: 4px;
  }
  .sh-bracket b { font-family: var(--f-display); font-style: italic; font-weight: 400; font-size: var(--t-4); color: var(--ink); }
  .sh-bracket span { font-family: var(--f-label); font-size: var(--t-1); color: var(--ground-soft); font-variant-numeric: lining-nums; }
  .sh-gatherings {
    display: grid; grid-template-columns: repeat(12, minmax(0, 1fr)); gap: var(--s-3);
    align-items: end; padding-bottom: var(--s-2);
  }
  .sh-g { display: flex; flex-direction: column; gap: 8px; min-width: 0; position: relative; }
  .sh-leaf {
    height: clamp(114px, 16.5vh, 168px); padding: 9px 9px 7px; box-sizing: border-box;
    display: flex; flex-direction: column; justify-content: space-between; position: relative;
    overflow: hidden; background: var(--leaf);
    border: 1px solid color-mix(in srgb, var(--ink) 24%, transparent);
  }
  .sh-g.is-plan .sh-leaf {
    background: color-mix(in srgb, var(--leaf) 82%, var(--ground));
  }
  .sh-g.is-thought .sh-leaf {
    height: clamp(86px, 12vh, 122px);
    background: transparent;
    border: 1px dashed color-mix(in srgb, var(--ink-soft) 50%, transparent);
    box-shadow: none !important;
  }
  .sh-g.is-selected .sh-leaf {
    border-color: var(--accent);
    outline: 1.5px solid var(--accent);
  }
  .sh-g.is-current .sh-leaf::after {
    content: ""; position: absolute; top: 0; right: 9px; width: 7px; height: 28px; background: var(--accent);
  }
  .sh-g-hd { display: flex; align-items: baseline; justify-content: space-between; gap: 4px; }
  .sh-g-no { font-family: var(--f-display); font-style: italic; font-size: var(--t-2); color: var(--accent); line-height: 1; }
  .sh-g.is-thought .sh-g-no { color: var(--ground-soft); }
  .sh-g-words {
    font-family: var(--f-text); font-size: 9.2px; line-height: 1.38; color: var(--ink);
    opacity: .84; overflow: hidden; display: -webkit-box; -webkit-line-clamp: 6; -webkit-box-orient: vertical;
    margin: 5px 0 auto;
  }
  .sh-g.is-plan .sh-g-words, .sh-g.is-thought .sh-g-words {
    font-family: var(--f-you); font-style: italic; font-size: 10px; line-height: 1.36; color: var(--ground-ink); opacity: .78;
    -webkit-line-clamp: 5;
  }
  .sh-g-foot { font-family: var(--f-label); font-size: 10.5px; color: var(--ground-soft); font-variant-numeric: lining-nums; }
  .sh-g.is-draft .sh-g-foot { color: var(--accent); }
  .sh-g-name {
    font-family: var(--f-text); font-size: var(--t-1); line-height: 1.25; color: var(--ink);
    white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
  }
  .sh-g.is-selected .sh-g-name { color: var(--accent); font-weight: 600; }
  /* Strands band */
  .sh-strands {
    display: grid; grid-template-columns: 92px minmax(0, 1fr); align-items: center; gap: var(--s-3);
    margin-top: var(--s-2); padding-top: var(--s-2);
    border-top: 1px solid color-mix(in srgb, var(--rule) 55%, transparent);
  }
  .sh-snames { display: grid; gap: 1px; font-family: var(--f-label); font-size: var(--t-1); color: var(--ground-soft); }
  .sh-snames span { display: flex; align-items: center; gap: 6px; line-height: 16px; white-space: nowrap; }
  .sh-snames i { width: 6px; height: 6px; border-radius: 50%; flex: none; }
  .sh-svg { width: 100%; height: 82px; display: block; overflow: visible; }
  /* Lower Desk: TWO calm parts only */
  .sh-desk {
    display: grid; grid-template-columns: minmax(0, 1.05fr) minmax(0, .95fr);
    min-height: 0; padding: var(--s-4) 0;
  }
  .sh-left {
    display: flex; flex-direction: column; min-height: 0; overflow: hidden auto;
    padding-right: var(--s-6); border-right: 1px solid var(--rule);
  }
  .sh-right {
    display: flex; flex-direction: column; min-height: 0; overflow: hidden auto;
    padding-left: var(--s-6);
  }
  .sh-ch-hd {
    display: flex; align-items: baseline; justify-content: space-between; gap: var(--s-3);
    padding-bottom: var(--s-2); border-bottom: 1px solid var(--rule);
  }
  .sh-ch-hd h2 { margin: 0; font-family: var(--f-display); font-style: italic; font-weight: 400; font-size: var(--t-5); color: var(--ink); line-height: 1.05; }
  .sh-states { display: flex; gap: var(--s-3); font-family: var(--f-label); font-size: var(--t-1); color: var(--ground-soft); }
  .sh-states b { font-weight: 600; color: var(--accent); border-bottom: 1.5px solid var(--accent); padding-bottom: 2px; }
  .sh-plan-p { margin: var(--s-3) 0; font-family: var(--f-you); font-size: var(--t-3); line-height: 1.5; color: var(--ink-you, var(--ink)); }
  .sh-scenes { display: grid; border-top: 1px solid var(--rule); }
  .sh-sc {
    display: grid; grid-template-columns: 14px minmax(0, 1fr) auto; gap: var(--s-2); align-items: center;
    padding: 7px 0; border-bottom: 1px solid color-mix(in srgb, var(--rule) 55%, transparent);
    font-family: var(--f-you); font-size: var(--t-2); color: var(--ink);
  }
  .sh-grip { width: 10px; height: 14px; fill: var(--ground-soft); opacity: .7; }
  .sh-sc-who { font-family: var(--f-label); font-size: var(--t-1); color: var(--ground-soft); }
  .sh-line-q {
    margin: var(--s-3) 0 0; font-family: var(--f-you); font-style: italic; font-size: var(--t-2);
    line-height: 1.48; color: var(--ground-ink);
  }
  /* Unboxed single-line agent remark in the agent's own hand */
  .sh-agent-line {
    margin: var(--s-2) 0 0; font-family: var(--f-claude); font-size: var(--t-2); line-height: 1.45;
    color: var(--p-claude);
  }
  .sh-agent-line.is-codex { font-family: var(--f-codex); font-size: var(--t-1); color: var(--p-codex); }
  .sh-agent-line em { font-style: normal; font-family: var(--f-label); font-weight: 600; margin-right: var(--s-2); }
  .sh-foot-bar {
    margin-top: auto; padding-top: var(--s-3);
    display: flex; align-items: baseline; justify-content: space-between; gap: var(--s-3);
    font-family: var(--f-label); font-size: var(--t-2); color: var(--ground-soft);
  }
  .sh-foot-links { display: flex; gap: var(--s-4); }
  .sh-open-page { color: var(--accent); text-decoration: underline; text-underline-offset: 4px; font-weight: 600; }
  /* Right half: only notes belonging to THIS chapter */
  .sh-note-tabs {
    display: flex; align-items: baseline; gap: var(--s-4);
    padding-bottom: var(--s-2); border-bottom: 1px solid var(--rule);
    font-family: var(--f-label); font-size: var(--t-2); color: var(--ground-soft);
  }
  .sh-note-tabs span.on { color: var(--ink); border-bottom: 2px solid var(--accent); padding-bottom: calc(var(--s-2) + 1px); margin-bottom: calc((var(--s-2) + 1px) * -1); }
  .sh-note-tabs .all-notes { margin-left: auto; font-size: var(--t-1); color: var(--ground-soft); }
  .sh-note-body { padding-top: var(--s-3); display: flex; flex-direction: column; gap: var(--s-2); flex: 1; }
  .sh-note-body h3 { margin: 0; font-family: var(--f-display); font-style: italic; font-weight: 400; font-size: var(--t-5); color: var(--ink); line-height: 1.05; }
  .sh-note-body p { margin: 0; font-family: var(--f-you); font-size: var(--t-3); line-height: 1.54; color: var(--ink); max-width: 56ch; }
  .sh-wl { color: var(--accent); text-decoration: underline; text-decoration-thickness: 1px; text-underline-offset: 3px; }

  /* 110-chapter panorama: folded act spines + open act */
  .sh-110-row {
    display: grid; grid-template-columns: 74px minmax(0, 1fr) 74px 70px; gap: var(--s-4);
    align-items: stretch;
  }
  .sh-spine {
    display: flex; flex-direction: column; justify-content: space-between; align-items: center;
    padding: 10px 6px; box-sizing: border-box;
    background: var(--leaf); border: 1px solid color-mix(in srgb, var(--ink) 26%, transparent);
    position: relative;
  }
  .sh-spine-num { font-family: var(--f-display); font-style: italic; font-size: var(--t-3); color: var(--accent); }
  .sh-spine-title {
    writing-mode: vertical-rl; transform: rotate(180deg);
    font-family: var(--f-display); font-style: italic; font-size: var(--t-3); color: var(--ink);
    white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-height: 120px;
  }
  .sh-spine-meta { font-family: var(--f-label); font-size: 11px; color: var(--ground-soft); font-variant-numeric: lining-nums; text-align: center; }
  .sh-open-act { display: flex; flex-direction: column; min-width: 0; }
  .sh-open-act-hd {
    display: flex; align-items: baseline; justify-content: space-between;
    border-bottom: 1px solid color-mix(in srgb, var(--ink) 28%, transparent);
    padding-bottom: 4px; margin-bottom: var(--s-2);
  }
  .sh-open-act-hd b { font-family: var(--f-display); font-style: italic; font-weight: 400; font-size: var(--t-4); color: var(--ink); }
  .sh-open-act-hd span { font-family: var(--f-label); font-size: var(--t-1); color: var(--ground-soft); font-variant-numeric: lining-nums; }
  .sh-open-track {
    display: grid; grid-template-columns: 22px repeat(10, minmax(0, 1fr)) 22px; gap: var(--s-2);
    align-items: end;
  }
  .sh-fan {
    height: clamp(96px, 14vh, 144px); align-self: start;
    background: repeating-linear-gradient(90deg, var(--leaf) 0 3px, color-mix(in srgb, var(--ink) 22%, transparent) 3px 4px);
    border: 1px solid color-mix(in srgb, var(--ink) 24%, transparent);
    display: flex; align-items: flex-end; justify-content: center; padding-bottom: 4px;
    font-family: var(--f-label); font-size: 10px; color: var(--ground-soft);
  }

  /* Single thought state */
  .sh-one-pan {
    border-top: 1px solid var(--rule); border-bottom: 1px solid var(--rule);
    padding: var(--s-5) var(--edge); margin: 0 calc(var(--edge) * -1);
    background: color-mix(in srgb, var(--ground-2) 32%, transparent);
    display: flex; align-items: flex-end; gap: var(--s-5);
  }
  .sh-one-leaf {
    width: clamp(240px, 26vw, 340px); min-height: clamp(132px, 18vh, 176px);
    padding: var(--s-3) var(--s-4); box-sizing: border-box;
    background: var(--leaf); border: 1px dashed color-mix(in srgb, var(--ink-soft) 55%, transparent);
    outline: 1.5px solid var(--accent);
    display: flex; flex-direction: column; justify-content: space-between;
  }
  .sh-one-leaf p { margin: var(--s-2) 0 auto; font-family: var(--f-you); font-style: italic; font-size: var(--t-3); line-height: 1.48; color: var(--ink); }
  .sh-one-add {
    height: var(--control-h); padding: 0 var(--s-3); display: inline-flex; align-items: center;
    border: 1px dashed var(--rule); font-family: var(--f-label); font-size: var(--t-2); color: var(--ground-soft);
  }

  /* Beginning table: one table with piles of existing notes + drafts + one line to write on */
  .sh-table {
    height: 100%; display: grid; grid-template-rows: auto minmax(0, 1fr);
    padding: var(--s-6) var(--edge) var(--s-5); box-sizing: border-box;
    color: var(--ground-ink); background: transparent;
  }
  .sh-write-line {
    max-width: 780px; padding-bottom: var(--s-5);
  }
  .sh-one-input {
    font-family: var(--f-display); font-style: var(--title-style, italic); font-weight: var(--title-weight, 400);
    font-size: clamp(34px, 3.3vw, 54px); line-height: 1.15; color: var(--ground-soft);
    border-bottom: 1px solid color-mix(in srgb, var(--ink) 35%, transparent);
    padding-bottom: var(--s-2); display: flex; align-items: center; gap: 4px;
  }
  .sh-caret { display: inline-block; width: 2px; height: .95em; background: var(--accent); }
  .sh-one-kinds {
    display: flex; align-items: baseline; gap: var(--s-4); margin-top: var(--s-3);
    font-family: var(--f-label); font-size: var(--t-2); color: var(--ground-soft);
  }
  .sh-one-kinds b { font-weight: 600; color: var(--ink); border-bottom: 2px solid var(--accent); padding-bottom: 2px; }
  .sh-table-surface {
    border-top: 1px solid var(--rule); padding-top: var(--s-5);
    display: flex; flex-wrap: wrap; align-items: flex-end; gap: var(--s-6);
    align-content: start;
  }
  .sh-pile {
    width: clamp(180px, 16vw, 232px); min-height: clamp(130px, 17vh, 172px);
    padding: var(--s-3) var(--s-4); box-sizing: border-box;
    background: var(--leaf); border: 1px solid color-mix(in srgb, var(--ink) 24%, transparent);
    display: flex; flex-direction: column; justify-content: space-between;
  }
  .sh-pile-name { font-family: var(--f-display); font-style: italic; font-size: var(--t-4); color: var(--ink); line-height: 1.1; }
  .sh-pile-sample { font-family: var(--f-you); font-size: var(--t-1); line-height: 1.45; color: var(--ground-soft); margin: var(--s-2) 0 auto; }
  .sh-pile-count { font-family: var(--f-label); font-size: var(--t-1); color: var(--accent); font-variant-numeric: lining-nums; }
  .sh-drop {
    width: clamp(180px, 16vw, 232px); min-height: clamp(130px, 17vh, 172px);
    padding: var(--s-3) var(--s-4); box-sizing: border-box;
    border: 1px dashed color-mix(in srgb, var(--ink-soft) 50%, transparent);
    display: flex; flex-direction: column; justify-content: space-between;
  }
  .sh-drop span { font-family: var(--f-display); font-style: italic; font-size: var(--t-4); color: var(--ground-soft); line-height: 1.15; }
  .sh-drop small { font-family: var(--f-label); font-size: var(--t-1); color: var(--ground-soft); }

  @media (max-width: 1360px) {
    .sh-leaf { height: 108px; padding: 7px 7px 5px; }
    .sh-g.is-thought .sh-leaf { height: 84px; }
    .sh-svg { height: 68px; }
    .sh-left { padding-right: var(--s-4); }
    .sh-right { padding-left: var(--s-4); }
    .sh-110-row { grid-template-columns: 58px minmax(0, 1fr) 58px 56px; gap: var(--s-3); }
  }
</style>
`;

const SALT_CHAPTERS = SALT_ACTS.flatMap((a) => a.chapters);

// 1. Refined 2-part Salt Assize home
const HOME_SALT = SHARED_CSS + `
<section class="sh even">
  <header class="sh-top">
    <div class="sh-top-l">
      <h1 class="sh-title">The Salt Assize</h1>
      <span class="sh-quiet">Works</span>
    </div>
    <div class="sh-top-r">
      <span class="sh-quiet">People</span>
      <span class="sh-quiet">Days</span>
      <span class="sh-quiet">Versions</span>
      <span class="sh-quiet">Export</span>
      <span class="sh-primary">White Ground</span>
    </div>
  </header>

  <div class="sh-pan">
    <div class="sh-brackets">
      ${SALT_ACTS.map((a) => `<div class="sh-bracket"><b>Act ${a.num} · ${esc(a.title)}</b><span>${a.chapters.length} chapters</span></div>`).join('')}
    </div>
    <div class="sh-gatherings">
      ${SALT_CHAPTERS.map((c) => `
        <div class="sh-g ${c.words ? 'is-draft' : c.state === 'thought' ? 'is-thought' : 'is-plan'} ${c.selected ? 'is-selected' : ''} ${c.current ? 'is-current' : ''}">
          <div class="sh-leaf" style="box-shadow:${stackShadow(c.depth)}">
            <div class="sh-g-hd"><span class="sh-g-no">${c.roman}</span></div>
            <div class="sh-g-words">${esc(c.preview)}</div>
            <span class="sh-g-foot">${c.current ? 'Stopped here' : c.words ? `${c.words} words` : c.state === 'planned' ? 'Planned' : 'Thought'}</span>
          </div>
          <span class="sh-g-name">${esc(c.title)}</span>
        </div>
      `).join('')}
    </div>
    <div class="sh-strands">
      <div class="sh-snames">
        ${SALT_STRANDS.map((s) => `<span><i style="background:${s.color}"></i>${esc(s.name)}</span>`).join('')}
      </div>
      ${strandSvg(SALT_STRANDS, 12, 82)}
    </div>
  </div>

  <div class="sh-desk">
    <section class="sh-left">
      <div class="sh-ch-hd">
        <h2>III · The Tally</h2>
        <div class="sh-states"><span>Thought</span><b>Planned</b><span>Drafted</span><span>Revised</span></div>
      </div>
      <p class="sh-plan-p">Ines opens the locked press in the reckoning house and compares the 1889 ledger against the weigh-house duplicate. She sees her own nineteen-year-old hand ruled straight down the column.</p>
      <div class="sh-scenes">
        <div class="sh-sc">${GRIP}<span>The press behind the third sluice</span><span class="sh-sc-who">Ines</span></div>
        <div class="sh-sc">${GRIP}<span>Forty shillings against thirty</span><span class="sh-sc-who">Ines · Hale</span></div>
        <div class="sh-sc">${GRIP}<span>Corviston’s brass scales on the table</span><span class="sh-sc-who">Corviston</span></div>
        <div class="sh-sc">${GRIP}<span>Hale defends the mended wall</span><span class="sh-sc-who">Hale</span></div>
      </div>
      <p class="sh-line-q">“It was in her own hand, ruled straight as any other line.” — Does Hale already know the two books disagree?</p>
      <p class="sh-agent-line"><em>Claude Code</em>The twelve-year tally span here matches the winter wall repair in The Sound.</p>
      <div class="sh-foot-bar">
        <div class="sh-foot-links">
          <span>Add scene</span>
          <span>Open threads · 4</span>
          <span>Reports · 2</span>
        </div>
        <span class="sh-open-page">Open page</span>
      </div>
    </section>

    <section class="sh-right">
      <div class="sh-note-tabs">
        <span class="on">Ines Quarrie</span>
        <span>Perrin Hale</span>
        <span>Corviston</span>
        <span>The Assize</span>
        <span class="all-notes">The notes of this book · 18</span>
      </div>
      <div class="sh-note-body">
        <h3>Ines Quarrie</h3>
        <p>Keeper of the tally at <span class="sh-wl">The Sound</span>. Thirty. Sister of <span class="sh-wl">Tobit Quarrie</span>.</p>
        <p>Counts with a string of pebbles in her pocket. Scar across the left palm, from a rake, when she was six.</p>
        <p>What she wants: that it should stay written and never be read.</p>
        <p>What she is afraid of: not the court. That somebody will say <em>is that all?</em></p>
        <div class="sh-foot-bar">
          <span>Belongs to this chapter</span>
          <span class="sh-open-page">Open in Notes</span>
        </div>
      </div>
    </section>
  </div>
</section>
`;

// 2. Real-scale novel: 4 acts, 110 chapters, 60 people, 190 notes (folded act spines + open act II)
const STRANDS_110 = [
  { name: 'Ines', color: 'var(--accent)', w: [3, 2, 2, 1, 3, 3, 3, 2, 1, 3, 2, 3, 3] },
  { name: 'Tobit', color: 'var(--p-claude)', w: [2, 1, 0, 0, 2, 3, 3, 0, 0, 2, 1, 2, 1] },
  { name: 'Sabeth', color: 'var(--p-antigravity)', w: [2, 0, 3, 0, 1, 2, 0, 0, 0, 1, 2, 3, 3] },
  { name: 'Mercy', color: 'var(--p-codex)', w: [0, 0, 0, 0, 0, 2, 1, 3, 0, 0, 0, 2, 1] },
  { name: 'Corviston', color: 'var(--ink-soft)', w: [2, 0, 0, 3, 0, 1, 0, 0, 2, 0, 0, 3, 2] },
];

const HOME_110 = SHARED_CSS + `
<section class="sh even">
  <header class="sh-top">
    <div class="sh-top-l">
      <h1 class="sh-title">The Salt Assize</h1>
      <span class="sh-quiet">Works</span>
    </div>
    <div class="sh-top-r">
      <span class="sh-quiet">People · 60</span>
      <span class="sh-quiet">Days</span>
      <span class="sh-quiet">Versions</span>
      <span class="sh-quiet">Export</span>
      <span class="sh-primary">The Long Widow</span>
    </div>
  </header>

  <div class="sh-pan">
    <div class="sh-110-row">
      <div class="sh-spine" style="box-shadow:${stackShadow(5)}">
        <span class="sh-spine-num">I</span>
        <span class="sh-spine-title">Low Water</span>
        <span class="sh-spine-meta">26 ch.<br>14 drafted</span>
      </div>

      <div class="sh-open-act">
        <div class="sh-open-act-hd">
          <b>Act II · The Reckoning House</b>
          <span>31 chapters · showing 37–46 of 110</span>
        </div>
        <div class="sh-open-track">
          <div class="sh-fan" title="Chapters 27–36">10</div>
          ${OPEN_ACT_CHAPTERS.map((c) => `
            <div class="sh-g ${c.words ? 'is-draft' : c.state === 'thought' ? 'is-thought' : 'is-plan'} ${c.selected ? 'is-selected' : ''} ${c.current ? 'is-current' : ''}">
              <div class="sh-leaf" style="box-shadow:${stackShadow(c.depth)}">
                <div class="sh-g-hd"><span class="sh-g-no">${c.n}</span></div>
                <div class="sh-g-words">${esc(c.preview)}</div>
                <span class="sh-g-foot">${c.current ? 'Stopped here' : c.words ? `${c.words.toLocaleString('en')} w` : c.state === 'planned' ? 'Planned' : 'Thought'}</span>
              </div>
              <span class="sh-g-name">${esc(c.title)}</span>
            </div>
          `).join('')}
          <div class="sh-fan" title="Chapters 47–57">11</div>
        </div>
      </div>

      <div class="sh-spine" style="box-shadow:${stackShadow(4)}">
        <span class="sh-spine-num">III</span>
        <span class="sh-spine-title">Inland</span>
        <span class="sh-spine-meta">29 ch.<br>planned</span>
      </div>

      <div class="sh-spine" style="box-shadow:${stackShadow(3)}">
        <span class="sh-spine-num">IV</span>
        <span class="sh-spine-title">The Assize</span>
        <span class="sh-spine-meta">24 ch.<br>planned</span>
      </div>
    </div>

    <div class="sh-strands">
      <div class="sh-snames">
        ${STRANDS_110.map((s) => `<span><i style="background:${s.color}"></i>${esc(s.name)}</span>`).join('')}
      </div>
      ${strandSvg(STRANDS_110, 13, 80)}
    </div>
  </div>

  <div class="sh-desk">
    <section class="sh-left">
      <div class="sh-ch-hd">
        <h2>41 · What the Lamp Showed</h2>
        <div class="sh-states"><span>Thought</span><b>Planned</b><span>Drafted</span><span>Revised</span></div>
      </div>
      <p class="sh-plan-p">At four in the morning Ines lets herself in by the yard door, sets the lamp where it cannot be seen from the inland road, and reads her own ruled line aloud while Tobit holds the lantern.</p>
      <div class="sh-scenes">
        <div class="sh-sc">${GRIP}<span>The yard door and the limestone steps</span><span class="sh-sc-who">Ines</span></div>
        <div class="sh-sc">${GRIP}<span>Lost with the boat — ruled in her own hand</span><span class="sh-sc-who">Ines · Tobit</span></div>
        <div class="sh-sc">${GRIP}<span>Tobit holds the lamp while she puts the books back</span><span class="sh-sc-who">Tobit</span></div>
      </div>
      <p class="sh-line-q">“You are going, then,” he said. — Does Mercy hear the yard door latch from the room above?</p>
      <p class="sh-agent-line is-codex"><em>Codex</em>Low water in Ch. 40 places the causeway crossing three hours later; dawn here holds.</p>
      <div class="sh-foot-bar">
        <div class="sh-foot-links">
          <span>Add scene</span>
          <span>Open threads · 11</span>
          <span>Reports · 5</span>
        </div>
        <span class="sh-open-page">Open page</span>
      </div>
    </section>

    <section class="sh-right">
      <div class="sh-note-tabs">
        <span class="on">Ines Quarrie</span>
        <span>Tobit Quarrie</span>
        <span>Mercy</span>
        <span>The Reckoning House</span>
        <span class="all-notes">The notes of this book · 190</span>
      </div>
      <div class="sh-note-body">
        <h3>Ines Quarrie</h3>
        <p>Keeper of the tally at <span class="sh-wl">The Sound</span>. Thirty. Sister of <span class="sh-wl">Tobit Quarrie</span>.</p>
        <p>Counts with a string of pebbles in her pocket. Scar across the left palm, from a rake, when she was six.</p>
        <p>What she wants: that it should stay written and never be read.</p>
        <p>What she is afraid of: not the court. That somebody will say <em>is that all?</em></p>
        <div class="sh-foot-bar">
          <span>4 of 190 notes in this chapter</span>
          <span class="sh-open-page">Open in Notes</span>
        </div>
      </div>
    </section>
  </div>
</section>
`;

// 3. Single thought and nothing else
const HOME_ONE = SHARED_CSS + `
<section class="sh even">
  <header class="sh-top">
    <div class="sh-top-l">
      <h1 class="sh-title">The Salt Assize</h1>
      <span class="sh-quiet">Works</span>
    </div>
    <div class="sh-top-r">
      <span class="sh-quiet">Export</span>
      <span class="sh-primary">Open page</span>
    </div>
  </header>

  <div class="sh-one-pan">
    <div class="sh-one-leaf">
      <span class="sh-g-no">I</span>
      <p>What happens when the assessor arrives an hour early and asks for twelve years of tallies instead of one?</p>
      <span class="sh-g-foot">Thought</span>
    </div>
    <span class="sh-one-add">New chapter</span>
  </div>

  <div class="sh-desk">
    <section class="sh-left">
      <div class="sh-ch-hd">
        <h2>I · Untitled</h2>
        <div class="sh-states"><b>Thought</b><span>Planned</span><span>Drafted</span><span>Revised</span></div>
      </div>
      <p class="sh-plan-p">What happens when the assessor arrives an hour early and asks for twelve years of tallies instead of one?</p>
      <div class="sh-foot-bar">
        <div class="sh-foot-links">
          <span>Add scene</span>
          <span>Add question</span>
        </div>
        <span class="sh-open-page">Open page</span>
      </div>
    </section>

    <section class="sh-right">
      <div class="sh-note-tabs">
        <span class="on">The notes of this book</span>
      </div>
      <div class="sh-note-body">
        <p style="color:var(--ground-soft);font-style:italic">No notes attached yet.</p>
        <div class="sh-foot-bar">
          <span class="sh-open-page">Choose a folder of notes</span>
          <span class="sh-open-page">New note</span>
        </div>
      </div>
    </section>
  </div>
</section>
`;

// 4. The Beginning Table — one serene table with piles of existing notes, drafts, and one line to write on
const HOME_BEGIN = SHARED_CSS + `
<section class="sh-table even">
  <header class="sh-write-line">
    <div class="sh-one-input"><i class="sh-caret"></i><span>Title, sentence, name, or question</span></div>
    <div class="sh-one-kinds">
      <b>Novel</b>
      <span>Essay</span>
    </div>
  </header>

  <div class="sh-table-surface">
    <div class="sh-pile" style="box-shadow:${stackShadow(6)}">
      <span class="sh-pile-name">The Salt Assize</span>
      <span class="sh-pile-sample">Ines Quarrie · Tobit Quarrie · Perrin Hale · The Sound · The Assize · Threads</span>
      <span class="sh-pile-count">18 notes</span>
    </div>
    <div class="sh-pile" style="box-shadow:${stackShadow(4)}">
      <span class="sh-pile-name">Harbour Sketches</span>
      <span class="sh-pile-sample">Low water · The weighbridge · Sluice gates · Limestone</span>
      <span class="sh-pile-count">11 notes</span>
    </div>
    <div class="sh-pile" style="box-shadow:${stackShadow(5)}">
      <span class="sh-pile-name">Reading Notes</span>
      <span class="sh-pile-sample">Moby-Dick · Walden · Middlemarch · Bleak House</span>
      <span class="sh-pile-count">34 notes</span>
    </div>
    <div class="sh-pile" style="box-shadow:${stackShadow(2)}">
      <span class="sh-pile-name">The Cost of a Thing</span>
      <span class="sh-pile-sample">Thoreau keeps accounts the way other people keep a diary…</span>
      <span class="sh-pile-count">Draft · 902 words</span>
    </div>
    <div class="sh-drop">
      <span>Bring in a draft or outline</span>
      <small>Scrivener · Word · Markdown</small>
    </div>
  </div>
</section>
`;

export default async ({ page, shot, size }) => {
  const show = async (html) => {
    await page.evaluate((markup) => {
      document.getElementById('dir-style')?.remove();
      document.getElementById('main').innerHTML = markup;
    }, html);
    await page.evaluate(() => document.fonts.ready);
    await page.waitForTimeout(250);
  };

  if (size === '1280x800') {
    await show(HOME_SALT);
    await shot('home-salt-assize');
    await show(HOME_110);
    return;
  }

  await show(HOME_SALT);
  await shot('home-salt-assize');
  await show(HOME_ONE);
  await shot('home-single-thought');
  await show(HOME_BEGIN);
  await shot('home-beginning');
  await show(HOME_110);
};
