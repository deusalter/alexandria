// content.js — what the specimen says: the wall's phrases, the micro-typography demonstrations, audit samples.
export { PASSAGES } from './passage.js';

const v = (o) => `font-variation-settings:${Object.entries(o).map(([k, x]) => `"${k}" ${x}`).join(',')};`;

// ─────────────────────────────── the display wall ───────────────────────────────
// tile: { id, span (of 12), rows: [{ t, css, label, crisp, lang, dir }] }
export const WALL = [
  { key: 'display', title: 'Display serif &amp; inscriptional', note: 'titles, thresholds, plate numbers — never paragraphs', tiles: [
    { id: 'bodoni-moda', span: 7, rows: [
      { t: 'Plate <i>XLII</i>', css: 'font-size:128px;line-height:1;font-weight:400;letter-spacing:-0.01em' },
      { t: 'the same file at optical size 6 — sturdy enough for a caption', css: 'font-size:15px;line-height:1.4;margin-top:14px', label: 'opsz is automatic: 128px above, 15px here' }] },
    { id: 'gloock', span: 5, rows: [{ t: 'Ahab', css: 'font-size:150px;line-height:1' }] },
    { id: 'playfair', span: 12, rows: [
      { t: '<i>Leviathan</i> &amp; the fat face', css: `font-size:112px;line-height:1;font-weight:900;font-optical-sizing:none;${v({ opsz: 1200 })}letter-spacing:-0.015em`, label: 'wght 900 · opsz 1200' },
      { t: 'Leviathan &amp; the modest text cut', css: `font-size:40px;line-height:1.2;font-weight:400;font-optical-sizing:none;${v({ opsz: 5 })}`, label: 'wght 400 · opsz 5 (the same outlines, set for agate type)' }] },
    { id: 'instrument-serif', span: 6, rows: [
      { t: 'A dumb blankness,<br><i>full of meaning</i>', css: 'font-size:66px;line-height:1.02;letter-spacing:-0.01em' }] },
    { id: 'cormorant-garamond', span: 6, rows: [
      { t: '<i>Of the Sepulchrall Urnes</i>', css: 'font-size:66px;line-height:1.05;font-weight:300' },
      { t: 'LATELY FOUND IN NORFOLK', css: 'font-size:22px;font-weight:600;letter-spacing:0.22em;margin-top:10px' }] },
    { id: 'cinzel', span: 7, rows: [
      { t: 'BIBLIOTHECA', css: 'font-size:64px;line-height:1.05;font-weight:400;letter-spacing:0.16em' },
      { t: 'Alexandrina · MMXXVI', css: 'font-size:30px;font-weight:700;letter-spacing:0.14em;margin-top:6px', label: 'lower-case keys give small capitals' }] },
    { id: 'uncial-antiqua', span: 5, rows: [{ t: 'In principio<br>erat verbum', css: 'font-size:50px;line-height:1.15' }] },
    { id: 'im-fell-double-pica', span: 7, rows: [
      { t: '<i>The Anatomy of Melancholy</i>', css: 'font-size:58px;line-height:1.05' },
      { t: 'What it is, with all the kinds, causes, symptomes, prognostickes &amp; severall cures of it', css: 'font-size:24px;line-height:1.3;margin-top:8px' }] },
    { id: 'im-fell-english-sc', span: 5, rows: [
      { t: 'Democritus Junior<br>to the Reader', css: 'font-size:38px;line-height:1.15;letter-spacing:0.04em' }] },
    { id: 'fraunces', span: 12, rows: [
      { t: 'soft <i>&amp; wonky</i>', css: `font-size:120px;line-height:1;font-weight:600;${v({ SOFT: 100, WONK: 1, opsz: 144 })}`, label: 'SOFT 100 · WONK 1 · opsz 144' },
      { t: 'sharp <i>&amp; sober</i>', css: `font-size:120px;line-height:1.25;font-weight:300;${v({ SOFT: 0, WONK: 0, opsz: 144 })}`, label: 'SOFT 0 · WONK 0 · opsz 144 · wght 300', gap: 1 }] },
  ] },

  { key: 'sans', title: 'Sans with character', note: 'labels, furniture, the occasional shout', tiles: [
    { id: 'bricolage-grotesque', span: 7, rows: [
      { t: 'CIRCLES', css: 'font-size:150px;line-height:.86;font-weight:800;font-stretch:75%;letter-spacing:-0.02em', label: 'wdth 75 · wght 800 · opsz auto (96)' },
      { t: 'the eye is the first circle; the horizon which it forms is the second', css: 'font-size:22px;font-weight:300;line-height:1.3;margin-top:10px' }] },
    { id: 'big-shoulders', span: 5, rows: [
      { t: 'VOL. VII<br>THE BLANK MAP', css: 'font-size:76px;line-height:.92;font-weight:800' },
      { t: 'Draft seven · 2,114 words', css: 'font-size:22px;font-weight:300;letter-spacing:0.08em;text-transform:uppercase;margin-top:8px' }] },
    { id: 'archivo', span: 6, rows: [
      { t: 'Leviathan', css: 'font-size:64px;line-height:1;font-weight:800;font-stretch:62%', label: 'wdth 62' },
      { t: 'Leviathan', css: 'font-size:64px;line-height:1;font-weight:800;font-stretch:100%', label: 'wdth 100' },
      { t: 'Leviathan', css: 'font-size:64px;line-height:1;font-weight:800;font-stretch:125%', label: 'wdth 125' }] },
    { id: 'anybody', span: 6, rows: [
      { t: 'ANYBODY', css: 'font-size:64px;line-height:1;font-weight:900;font-stretch:50%', label: 'wdth 50' },
      { t: 'ANYBODY', css: 'font-size:64px;line-height:1;font-weight:900;font-stretch:100%', label: 'wdth 100' },
      { t: 'ANYBODY', css: 'font-size:64px;line-height:1;font-weight:900;font-stretch:150%', label: 'wdth 150' }] },
    { id: 'ibm-plex-sans', span: 6, rows: [
      { t: 'Shelf-mark QH 366 .D2 1859', css: 'font-size:34px;font-weight:500;line-height:1.2' },
      { t: 'ACCESSION 0042 · ANNOTATED 14 TIMES · LAST OPENED 2019-03-14', css: 'font-size:13px;font-weight:600;font-stretch:75%;letter-spacing:0.1em;margin-top:8px', label: 'condensed via the width axis (75)' },
      { t: '<i>Whose words are these — the book’s, mine, or an agent’s?</i>', css: 'font-size:19px;font-weight:400;margin-top:8px' }] },
    { id: 'space-grotesk', span: 6, rows: [
      { t: 'Hypothesis 14', css: 'font-size:62px;font-weight:500;line-height:1;letter-spacing:-0.02em' },
      { t: 'confidence 0.71 · three passages in evidence · contested once', css: 'font-size:18px;font-weight:400;margin-top:10px' }] },
    { id: 'inter', span: 12, rows: [
      { t: 'The neutral baseline: use it when you need the absence of a voice.', css: 'font-size:30px;font-weight:400;letter-spacing:-0.01em' }] },
  ] },

  { key: 'mono', title: 'Monospace', note: 'shelf-marks, timestamps, drafts, tool output', tiles: [
    { id: 'ibm-plex-mono', span: 6, rows: [
      { t: 'MS. Ashmole 1511, fol. 42v', css: 'font-size:30px;font-weight:400' },
      { t: '2019-03-14 06:12 · <i>snow-blindness, the journal entry</i>', css: 'font-size:15px;margin-top:8px' }] },
    { id: 'commit-mono', span: 6, rows: [
      { t: 'a3f9c1e  ch07: blank, not empty', css: 'font-size:26px' },
      { t: '+214 −38 · novel/ch07.md · <i>draft seven</i>', css: 'font-size:15px;margin-top:8px' }] },
    { id: 'courier-prime', span: 6, rows: [
      { t: 'The map arrived blank,<br>as she had asked.', css: 'font-size:28px;line-height:1.5' },
      { t: '<i>Not empty</i>—<b>blank</b>.', css: 'font-size:28px;line-height:1.5' }] },
    { id: 'special-elite', span: 6, rows: [
      { t: 'TAFEL 79', css: 'font-size:54px;line-height:1.1' },
      { t: 'pinned 14.XII.1929 — nos. 1–14 — photographs, one press cutting', css: 'font-size:16px;line-height:1.5' }] },
    { id: 'xanh-mono', span: 5, rows: [
      { t: 'Dear reader,', css: 'font-size:46px;line-height:1.1' },
      { t: '<i>the italics are real.</i>', css: 'font-size:34px' }] },
    { id: 'space-mono', span: 3, rows: [{ t: 'Signal<br><b>Noise</b>', css: 'font-size:44px;line-height:1.05' }] },
    { id: 'martian-mono', span: 4, rows: [
      { t: 'AGENT MEMORY', css: 'font-size:30px;font-weight:700;font-stretch:112.5%' },
      { t: '1,204 ENTRIES · 37 HYPOTHESES · 6 CONTESTED', css: 'font-size:11px;font-weight:500;letter-spacing:0.08em;font-stretch:87.5%;margin-top:8px' }] },
    { id: 'jetbrains-mono', span: 12, rows: [
      { t: 'const echoes = graph.links.filter(l =&gt; l.kind === "echo" &amp;&amp; l.weight &gt;= 0.7);', css: 'font-size:22px' }] },
  ] },

  { key: 'pixel', title: 'Pixel, bitmap &amp; dot-matrix', note: 'every sample is at an exact multiple of its measured grid, through a 1-bit alpha threshold', tiles: [
    { id: 'departure-mono', span: 7, rows: [
      { t: 'ALEXANDRIA/OS · 10,204 nodes · 38,911 edges', css: 'font-size:22px;line-height:1.5', crisp: 1 },
      { t: 'The whiteness of the whale: 4 links, 1 unresolved. Press / to summon.', css: 'font-size:11px;line-height:2', crisp: 2, label: '22px and 11px' },
      { t: 'READY', css: 'font-size:77px;line-height:1.1', crisp: 1 }] },
    { id: 'geist-pixel', span: 5, rows: [0, 25, 50, 75, 100].map((e) => ({ t: 'Geist Pixel 0123', css: `font-size:39px;line-height:1.15;${v({ ELSH: e })}`, crisp: 1, label: `ELSH ${e}` })) },
    { id: 'redaction', span: 12, cls: 'ladder', rows: [['Redaction', 'grade 0'], ['Redaction 10', '10'], ['Redaction 20', '20'], ['Redaction 35', '35'], ['Redaction 50', '50'], ['Redaction 70', '70'], ['Redaction 100', '100']].map(([f, l]) => (
      { t: 'Whiteness', css: `font-family:"${f}";font-size:80px;line-height:1;font-weight:400;display:inline-block;margin-right:.25em`, label: null })).concat([
      { t: '<span style=\'font-family:"Redaction"\'>What the white </span><span style=\'font-family:"Redaction 10"\'>whale was to Ahab, </span><span style=\'font-family:"Redaction 20"\'>has been hinted; </span><span style=\'font-family:"Redaction 35"\'>what, at times, </span><span style=\'font-family:"Redaction 50"\'>he was to me, </span><span style=\'font-family:"Redaction 70"\'>as yet remains </span><span style=\'font-family:"Redaction 100"\'>unsaid.</span>', css: 'font-size:40px;line-height:1.3;margin-top:14px', label: 'Redaction → 10 → 20 → 35 → 50 → 70 → 100 at 40px: a sentence forgetting itself' }]) },
    { id: 'jacquard-24', span: 7, rows: [{ t: 'Incipit liber', css: 'font-size:129px;line-height:1', crisp: 1 }] },
    { id: 'jacquard-12', span: 5, rows: [{ t: 'Incipit liber', css: 'font-size:84px;line-height:1.1', crisp: 1 }, { t: 'de memoria et reminiscentia', css: 'font-size:42px;line-height:1.2', crisp: 1 }] },
    { id: 'jacquarda-bastarda-9', span: 6, rows: [{ t: 'Nel mezzo del cammin', css: 'font-size:52px;line-height:1.15', crisp: 1 }, { t: 'di nostra vita mi ritrovai per una selva oscura', css: 'font-size:26px;line-height:1.3', crisp: 1 }] },
    { id: 'vt323', span: 6, dark: 1, rows: [{ t: '**** ALEXANDRIA 64 ****', css: 'font-size:50px;line-height:1.1', crisp: 1 }, { t: '10,204 NODES FREE. READY.<br>&gt; SUMMON @CODEX █', css: 'font-size:25px;line-height:1.3', crisp: 1 }] },
    { id: 'sixtyfour', span: 7, dark: 1, rows: [-53, 0, 100].map((s) => ({ t: 'LOAD "*",8,1', css: `font-size:40px;line-height:1.35;${v({ SCAN: s, BLED: 0 })}`, label: `SCAN ${s}` })) },
    { id: 'silkscreen', span: 5, rows: [
      { t: 'Catalogue no. 0042', css: 'font-size:32px;line-height:1.2', crisp: 1 },
      { t: 'Annotated · 14 marginalia · last opened in winter', css: 'font-size:16px;line-height:1.6', crisp: 1 },
      { t: 'Human memory · never rewritten by a machine', css: 'font-size:8px;line-height:2.4;letter-spacing:1px', crisp: 2, label: '32px, 16px, 8px' }] },
    { id: 'pixelify-sans', span: 5, rows: [{ t: 'Pixelify Sans', css: 'font-size:66px;line-height:1.05;font-weight:400', crisp: 1 }, { t: 'Bold as bricks', css: 'font-size:66px;line-height:1.05;font-weight:700', crisp: 1 }] },
    { id: 'tiny5', span: 7, rows: [
      { t: 'Tiny5 — node labels at 8px: whale · snow · map · leper', css: 'font-size:16px;line-height:1.6', crisp: 1 },
      { t: 'Moby-Dick ch. 42 · 0.71 · 2019-03-14 · the smallest legible label in the pantry', css: 'font-size:8px;line-height:2.2', crisp: 2, label: '16px and 8px' },
      { t: 'ROUND &amp; WIDE', css: `font-size:64px;line-height:1.05;font-stretch:160%;${v({ ROND: 100 })}`, label: 'wdth 160 · ROND 100' },
      { t: 'BLEED / JITTER', css: `font-size:64px;line-height:1.05;${v({ BLED: 100, JITT: 100 })}`, label: 'BLED 100 · JITT 100' }] },
    { id: 'jersey-10', span: 3, rows: [{ t: 'Jersey 10', css: 'font-size:56px;line-height:1', crisp: 1 }] },
    { id: 'jersey-15', span: 3, rows: [{ t: 'Jersey 15', css: 'font-size:54px;line-height:1', crisp: 1 }] },
    { id: 'jersey-20', span: 3, rows: [{ t: 'Jersey 20', css: 'font-size:68px;line-height:1', crisp: 1 }] },
    { id: 'jersey-25', span: 3, rows: [{ t: 'Jersey 25', css: 'font-size:82px;line-height:1', crisp: 1 }] },
    { id: 'bitcount-single', span: 6, rows: [0, 35, 70, 100].map((e) => ({ t: 'BITCOUNT 0123', css: `font-size:50px;line-height:1.1;font-weight:400;${v({ ELSH: e, ELXP: 30 })}`, label: `ELSH ${e}` })) },
    { id: 'bitcount-grid-double', span: 6, rows: [
      { t: 'Grid Double', css: `font-size:70px;line-height:1.05;font-weight:300;${v({ ELSH: 0, ELXP: 0 })}`, label: 'wght 300' },
      { t: 'Grid Double', css: `font-size:70px;line-height:1.05;font-weight:700;${v({ ELSH: 100, ELXP: 60 })}`, label: 'wght 700 · ELSH 100 · ELXP 60' }] },
    { id: 'bitcount-prop-single', span: 6, rows: [
      { t: 'Of making many books there is no end', css: `font-size:30px;line-height:1.3;font-weight:400;${v({ ELSH: 0, ELXP: 40 })}` },
      { t: 'and much study is a weariness', css: `font-size:30px;line-height:1.3;font-weight:400;font-style:oblique 8deg;${v({ ELSH: 0, ELXP: 40, CRSV: 1, slnt: -8 })}`, label: 'slnt −8 · CRSV 1 (its cursive)' }] },
    { id: 'handjet', span: 6, rows: [2, 6, 8, 11, 13].map((e) => ({ t: 'Handjet 2026-12-14', css: `font-size:51px;line-height:1.05;font-weight:400;${v({ ELSH: e, ELGR: 1 })}`, label: `ELSH ${e}` })) },
    { id: 'doto', span: 12, rows: [
      { t: 'the visible absence of colour', css: `font-size:60px;line-height:1.1;font-weight:900;${v({ ROND: 0 })}`, label: 'wght 900 · ROND 0' },
      { t: 'the visible absence of colour', css: `font-size:60px;line-height:1.1;font-weight:400;${v({ ROND: 100 })}`, label: 'wght 400 · ROND 100' },
      { t: 'the visible absence of colour', css: `font-size:60px;line-height:1.1;font-weight:100;${v({ ROND: 100 })}`, label: 'wght 100 · ROND 100' }] },
  ] },

  { key: 'blackletter', title: 'Blackletter &amp; historical', note: 'display only — a line, a title, an initial', tiles: [
    { id: 'unifrakturcook', span: 5, rows: [{ t: 'Alexandria', css: 'font-size:104px;line-height:1.1' }] },
    { id: 'unifrakturmaguntia', span: 7, rows: [
      { t: 'Die Weiße des Wals', css: 'font-size:72px;line-height:1.1' },
      { t: 'Wachstube · Wachstube', css: 'font-size:30px;line-height:1.3', label: 'true Fraktur ligature logic: ch, ck, st, tz and the long s are in the font' }] },
    { id: 'texturina', span: 7, rows: [
      { t: 'In the beginning was the gloss', css: 'font-size:52px;line-height:1.1;font-weight:500' },
      { t: '<i>and the gloss was in the margin</i>', css: 'font-size:40px;line-height:1.2;font-weight:300' },
      { t: 'A textura that survives a short paragraph: dense, woven and still legible at sixteen pixels, with an optical-size axis.', css: 'font-size:16px;line-height:1.5;margin-top:8px;max-width:46ch' }] },
    { id: 'grenze-gotisch', span: 5, rows: [
      { t: 'Grenze', css: 'font-size:76px;line-height:.95;font-weight:200' },
      { t: 'Gotisch', css: 'font-size:76px;line-height:.95;font-weight:500' },
      { t: 'Grenze', css: 'font-size:76px;line-height:.95;font-weight:900' }] },
    { id: 'almendra', span: 12, rows: [
      { t: 'The Marriage of <i>Heaven &amp; Hell</i>', css: 'font-size:64px;line-height:1.1;font-weight:700' },
      { t: 'If the doors of perception were cleansed every thing would appear to man as it is, <i>infinite</i>.', css: 'font-size:26px;line-height:1.4' }] },
  ] },

  { key: 'script', title: 'Script &amp; hand — marginalia', note: 'from rapid pencil to engraved copperplate; set on a ruled margin to judge credibility', tiles: [
    { id: 'reenie-beanie', span: 6, cls: 'ruled', rows: [{ t: 'cf. ch. 42 — same thought as the snow entry?<br>NB the footnote on the polar bear !!', css: 'font-size:36px;line-height:1.05' }], },
    { id: 'zeyada', span: 6, cls: 'ruled', rows: [{ t: 'no — whiteness isn’t absence here.<br>check Goethe on colour → Farbenlehre §</br>', css: 'font-size:36px;line-height:1.0' }] },
    { id: 'homemade-apple', span: 6, cls: 'ruled', rows: [{ t: 'Read this again in winter.', css: 'font-size:28px;line-height:1.7' }, { t: 'For M., who lent me the book and never asked for it back', css: 'font-size:16px;line-height:1.9' }] },
    { id: 'la-belle-aurore', span: 6, cls: 'ruled', rows: [{ t: 'My dear friend, the book arrived on Tuesday —', css: 'font-size:34px;line-height:1.3' }, { t: 'I have marked the passages you will quarrel with.', css: 'font-size:24px;line-height:1.4' }] },
    { id: 'meddon', span: 6, rows: [{ t: 'This Indenture', css: 'font-size:44px;line-height:1.6' }, { t: 'made the fourteenth day of December', css: 'font-size:20px;line-height:1.9' }] },
    { id: 'pinyon-script', span: 6, rows: [{ t: 'Drawn from Nature', css: 'font-size:62px;line-height:1.1' }, { t: '&amp; on Stone by the Author', css: 'font-size:34px;line-height:1.3' }] },
    { id: 'petit-formal-script', span: 6, rows: [{ t: 'Fig. 3. Radiolaria, magnified four hundred diameters', css: 'font-size:20px;line-height:1.5' }, { t: 'Engraved for the Society, 1862 · Plate XLII', css: 'font-size:14px;line-height:1.7', label: '20px and 14px — still legible where Pinyon breaks' }] },
    { id: 'caveat', span: 6, cls: 'ruled', rows: [{ t: 'remember to cite the 1851 first edition', css: 'font-size:34px;line-height:1.15;font-weight:400' }, { t: 'the baseline hand: clear, friendly, recognisable', css: 'font-size:28px;line-height:1.15;font-weight:700' }] },
  ] },

  { key: 'symbols', title: 'Symbols &amp; scripts', note: 'real writing systems and notations — handle with the respect owed to things people read', tiles: [
    { id: 'noto-sans-symbols', span: 6, rows: [
      { t: '🜁 🜂 🜃 🜄 🜍 🜔 🜚 🜛 🝆 🝊', css: 'font-size:46px;line-height:1.3;font-weight:300', label: 'alchemical · U+1F700' },
      { t: '☉ ☽ ☿ ♀ ♁ ♂ ♃ ♄ ♅ ♆', css: 'font-size:46px;line-height:1.3;font-weight:400', label: 'planets · U+2609–2646' },
      { t: '♈ ♉ ♊ ♋ ♌ ♍ ♎ ♏ ♐ ♑ ♒ ♓', css: 'font-size:38px;line-height:1.3;font-weight:700;font-variant-emoji:text', label: 'zodiac at weight 700 · append U+FE0E or use font-variant-emoji: text' }] },
    { id: 'noto-sans-symbols-2', span: 6, rows: [
      { t: '𐇐 𐇑 𐇒 𐇓 𐇔 𐇕 𐇖 𐇗 𐇘 𐇙 𐇚 𐇛', css: 'font-size:40px;line-height:1.3', label: 'Phaistos Disc · U+101D0 — undeciphered' },
      { t: '⠁⠃⠉⠙⠑⠋⠛⠓ ⣿⣷⣯⣟⡿⢿⣻⣽ ⡷⢾⣀⣤⣶', css: 'font-size:34px;line-height:1.3', label: 'Braille patterns · U+2800 — a 2×4 dither kit' },
      { t: '🬀🬁🬂🬃🬄🬅🬆🬇 🭀🭁🭂🭃 🮀🮁🮂 🯰🯱🯲🯳 ⯀ ⯁ ⯂ ⬒ ⬓ ⬔ ⬕', css: 'font-size:34px;line-height:1.3', label: 'legacy computing U+1FB00 · geometric' }] },
    { id: 'noto-sans-math', span: 6, rows: [
      { t: '∀ε&gt;0 ∃δ&gt;0 ⟹ ⊢ ⊨ ∮ ℵ₀ ⟦·⟧', css: 'font-size:40px;line-height:1.3' },
      { t: '𝔄 𝔅 ℭ 𝔇 · 𝕬 𝕭 𝕮 · 𝔸 𝔹 ℂ · 𝒜 ℬ 𝒞', css: 'font-size:40px;line-height:1.3', label: 'mathematical Fraktur, bold Fraktur, double-struck, script' }] },
    { id: 'noto-music', span: 6, rows: [
      { t: '𝄞 𝄢 𝄡 𝅗𝅥 𝅘𝅥 𝅘𝅥𝅮 𝅘𝅥𝅯 𝄐 𝄪 𝄫', css: 'font-size:44px;line-height:1.5', label: 'Western notation · U+1D100' },
      { t: '𝀀 𝀁 𝀂 𝀃 𝀄 𝀅 𝀆 𝀇 𝀈 𝀉 𝀊 𝀋 𝀌', css: 'font-size:40px;line-height:1.5', label: 'Byzantine neumes · U+1D000' },
      { t: '𝈀 𝈁 𝈂 𝈃 𝈄 𝈅 𝈆 𝈇 𝈈 𝈉 𝈊 𝈋', css: 'font-size:36px;line-height:1.5', label: 'ancient Greek notation · U+1D200' }] },
    { id: 'gfs-didot', span: 7, rows: [
      { t: 'ἄνδρα μοι ἔννεπε, Μοῦσα, πολύτροπον, ὃς μάλα πολλὰ', css: 'font-size:34px;line-height:1.4', lang: 'grc' },
      { t: 'πλάγχθη, ἐπεὶ Τροίης ἱερὸν πτολίεθρον ἔπερσεν', css: 'font-size:34px;line-height:1.4', lang: 'grc', label: 'Odyssey 1.1–2' }] },
    { id: 'gentium-book-plus', span: 5, rows: [
      { t: 'φάρμακον — <i>φάρμακον</i>', css: 'font-size:44px;line-height:1.3', lang: 'grc' },
      { t: 'Gentium Book Plus: polytonic Greek in roman, italic and bold, matched to its Latin. <span lang="grc">μνήμης τε καὶ σοφίας φάρμακον ηὑρέθη.</span>', css: 'font-size:19px;line-height:1.5' }] },
    { id: 'frank-ruhl-libre', span: 12, rows: [
      { t: 'בְּרֵאשִׁית בָּרָא אֱלֹהִים אֵת הַשָּׁמַיִם וְאֵת הָאָרֶץ', css: 'font-size:52px;line-height:1.5;font-weight:500', lang: 'he', dir: 'rtl' },
      { t: 'עשות ספרים הרבה אין קץ ולהג הרבה יגעת בשר', css: 'font-size:30px;line-height:1.5;font-weight:300', lang: 'he', dir: 'rtl', label: 'Genesis 1:1 (pointed, wght 500) · Ecclesiastes 12:12b (unpointed, wght 300)' }] },
    { id: 'noto-sans-linear-b', span: 6, rows: [
      { t: '𐀀 𐀁 𐀂 𐀃 𐀄 𐀅 𐀆 𐀇 𐀈 𐀊 𐀋', css: 'font-size:38px;line-height:1.4', label: 'syllabary' },
      { t: '𐂀 𐂁 𐂂 𐂃 𐂄 𐂅 𐂆 𐂇 𐃏 𐃐 𐃑 𐃒', css: 'font-size:44px;line-height:1.4', label: 'ideograms: man, woman, deer, horse … vessels — a Bronze-Age icon set' }] },
    { id: 'noto-sans-glagolitic', span: 6, rows: [
      { t: 'ⰀⰁⰂⰃⰄⰅⰆⰇⰈⰉⰊⰋⰌⰍ', css: 'font-size:38px;line-height:1.4;letter-spacing:.06em' },
      { t: 'ⰎⰏⰐⰑⰒⰓⰔⰕⰖⰗⰘⰙⰚⰛ', css: 'font-size:38px;line-height:1.4;letter-spacing:.06em', label: 'Glagolitic, 9th century' }] },
    { id: 'noto-sans-ogham', span: 6, rows: [{ t: '᚛ᚐᚂᚓᚉᚄᚐᚅᚇᚏᚔᚐ᚜', css: 'font-size:48px;line-height:1.4', label: '“Alecsandria” on a stem-line — a rule that is secretly text' }] },
    { id: 'noto-sans-runic', span: 6, rows: [{ t: 'ᚠᚢᚦᚨᚱᚲᚷᚹ · ᚺᚾᛁᛃᛇᛈᛉᛊ · ᛏᛒᛖᛗᛚᛜᛞᛟ', css: 'font-size:34px;line-height:1.4', label: 'elder futhark, the three ættir' }] },
  ] },

  { key: 'oddity', title: 'Display oddities', note: 'one per identity, at most', tiles: [
    { id: 'climate-crisis', span: 12, rows: [1979, 2005, 2030, 2050].map((y) => ({ t: 'MEMORY', css: `font-size:84px;line-height:1;display:inline-block;margin-right:.35em;${v({ YEAR: y })}`, label: null })).concat([{ t: '', css: 'height:0', label: 'YEAR 1979 → 2005 → 2030 → 2050: a title that decays with the age of what it names' }]) },
    { id: 'nabla', span: 6, dark: 1, rows: [{ t: 'Alexandria', css: 'font-size:88px;line-height:1.2' }, { t: 'Alexandria', css: 'font-size:88px;line-height:1.2;font-palette:--nabla-ink', label: 'COLRv1 colour font · recoloured below with @font-palette-values' }] },
    { id: 'kablammo', span: 6, rows: [0, 20, 40, 60].map((m) => ({ t: 'Eureka!', css: `font-size:70px;line-height:1.05;display:inline-block;margin-right:.3em;${v({ MORF: m })}`, label: null })).concat([{ t: '', css: 'height:0', label: 'MORF 0 · 20 · 40 · 60' }]) },
    { id: 'wavefont', span: 6, rows: [
      { t: '18 22 31 44 58 71 83 90 96 88 74 61 47 38 29 24 33 45 62 78 91 85 70 52 36 27 19 15 22 34 49 66'.split(' ').map((n) => String.fromCharCode(0x100 + Math.round(+n * 1.27))).join(''), css: `font-size:90px;line-height:1.1;font-weight:400;${v({ ROND: 0, YELA: 0 })}`, label: 'values typed as U+0100…U+017F (0–127) · centred, wght 400' },
      { t: 'thewhitenessofthewhaleabovealthingsappalledme', css: `font-size:70px;line-height:1.1;font-weight:200;${v({ ROND: 100, YELA: -100 })}`, label: 'plain letters also map to heights: a sentence as a waveform · wght 200, bottom-aligned' }] },
    { id: 'linefont', span: 6, rows: [
      { t: '18 22 31 44 58 71 83 90 96 88 74 61 47 38 29 24 33 45 62 78 91 85 70 52 36 27 19 15 22 34 49 66'.split(' ').map((n) => String.fromCharCode(0x100 + Math.round(+n * 1.27))).join(''), css: 'font-size:90px;line-height:1.1;font-weight:200;font-stretch:100%', label: 'the same values as a line chart · wght 200' },
      { t: 'thewhitenessofthewhaleabovealthingsappalledme', css: 'font-size:70px;line-height:1.1;font-weight:60;font-stretch:60%', label: 'wdth 60' }] },
    { id: 'flow-circular', span: 6, rows: [{ t: 'The person’s own words are sacred and are never rewritten by a machine; an agent’s memory is its reading of you.', css: 'font-size:26px;line-height:1.5', label: 'a paragraph withheld — rounded bars keep the rhythm of the words' }] },
    { id: 'flow-block', span: 6, rows: [{ t: 'The person’s own words are sacred and are never rewritten by a machine; an agent’s memory is its reading of you.', css: 'font-size:26px;line-height:1.5', label: 'the same paragraph, censored' }] },
  ] },
];

// ─────────────────────────────── micro-typography ───────────────────────────────
export const MICRO = [
  { id: 'quotes', title: 'Quotes, dashes, primes', supports: [],
    html: `<div class="d-two"><div><h6>as typed</h6><p class="d-big bad">"It's the 'whale' book -- 1851-52 ... 5' 10" of it"</p></div><div><h6>as set</h6><p class="d-big">“It’s the ‘whale’ book — 1851–52 … 5′ 10″ of it”</p></div></div>`,
    note: 'No CSS does this for you. Convert at ingestion: curly quotes and apostrophes, en dash for ranges, em dash (or spaced en dash) for breaks, a real ellipsis, primes for feet and inches. Mock content with straight quotes reads as unfinished at a glance.' },

  { id: 'hang', title: 'Hanging punctuation', supports: [['hanging-punctuation', 'first allow-end']],
    html: `<div class="d-three guide">
      <div><h6>flush</h6><p class="d-q">“Is it perchance I?” These I drive away with the hand of my heart, from the face of my remembrance.</p></div>
      <div><h6><code>hanging-punctuation: first</code></h6><p class="d-q" style="hanging-punctuation:first allow-end">“Is it perchance I?” These I drive away with the hand of my heart, from the face of my remembrance.</p></div>
      <div><h6>manual: <code>text-indent: −0.42em</code></h6><p class="d-q" style="text-indent:-0.42em">“Is it perchance I?” These I drive away with the hand of my heart, from the face of my remembrance.</p></div></div>`,
    note: 'Chromium does not implement <code>hanging-punctuation</code> (Safari does). Hang by hand: a negative <code>text-indent</code> equal to the quote’s advance (≈0.42em in EB Garamond, ≈0.37em in Source Serif) on paragraphs and pull-quotes that open with a quotation mark. The red line is the text edge.' },

  { id: 'figures', title: 'Old-style &amp; lining, proportional &amp; tabular', wide: true, supports: [['font-variant-numeric', 'oldstyle-nums tabular-nums']],
    html: `<div class="d-fig">
      <p style="font-variant-numeric:oldstyle-nums proportional-nums">In 1851, aged 32, he sold 3,715 copies at $1.50 — <span class="mono">oldstyle-nums</span> for running text.</p>
      <p style="font-variant-numeric:lining-nums proportional-nums">In 1851, aged 32, he sold 3,715 copies at $1.50 — <span class="mono">lining-nums</span> shout among lower-case.</p>
      <div class="d-tabs">
        <table style="font-variant-numeric:oldstyle-nums proportional-nums"><caption>oldstyle · proportional</caption><tr><td>1,851.10</td></tr><tr><td>111.11</td></tr><tr><td>42,947.00</td></tr><tr><td>7,108.88</td></tr></table>
        <table style="font-variant-numeric:oldstyle-nums tabular-nums"><caption>oldstyle · tabular</caption><tr><td>1,851.10</td></tr><tr><td>111.11</td></tr><tr><td>42,947.00</td></tr><tr><td>7,108.88</td></tr></table>
        <table style="font-variant-numeric:lining-nums proportional-nums"><caption>lining · proportional</caption><tr><td>1,851.10</td></tr><tr><td>111.11</td></tr><tr><td>42,947.00</td></tr><tr><td>7,108.88</td></tr></table>
        <table style="font-variant-numeric:lining-nums tabular-nums"><caption>lining · tabular</caption><tr><td>1,851.10</td></tr><tr><td>111.11</td></tr><tr><td>42,947.00</td></tr><tr><td>7,108.88</td></tr></table>
      </div></div>`,
    note: 'Old-style figures in prose, tabular lining figures in tables, timestamps and anything that updates in place. Faces in the pantry with both: EB Garamond, Cormorant, Source Serif 4, Literata, Alegreya, Spectral, Vollkorn, Junicode, Libertinus, Brygada, Baskervville, Crimson Pro, Bodoni Moda (see the index).' },

  { id: 'smcp', title: 'Small capitals: real, faked, refused', wide: true, supports: [['font-variant-caps', 'all-small-caps'], ['font-synthesis-small-caps', 'none']],
    html: `<div class="d-three">
      <div><h6>EB Garamond · real <code>smcp</code></h6><p class="d-sc" style="font-family:'EB Garamond'"><span style="font-variant-caps:small-caps">Democritus Junior</span> to the reader, <span style="font-variant-caps:all-small-caps;letter-spacing:.06em">A.D.</span> 1621.</p></div>
      <div><h6>Newsreader · synthesised (<code>font-synthesis: small-caps</code>)</h6><p class="d-sc" style="font-family:'Newsreader';font-synthesis:small-caps"><span style="font-variant-caps:small-caps">Democritus Junior</span> to the reader, <span style="font-variant-caps:all-small-caps;letter-spacing:.06em">A.D.</span> 1621.</p></div>
      <div><h6>Newsreader · <code>font-synthesis-small-caps: none</code></h6><p class="d-sc" style="font-family:'Newsreader';font-synthesis-small-caps:none"><span style="font-variant-caps:small-caps">Democritus Junior</span> to the reader, <span style="font-variant-caps:all-small-caps;letter-spacing:.06em">A.D.</span> 1621.</p></div></div>`,
    note: 'When a font has no <code>smcp</code>, Chromium shrinks capitals by default: too light, too narrow (middle). Set <code>font-synthesis: none</code> globally — as this page does — so a missing feature fails visibly (right: plain lower-case) instead of quietly looking cheap. Track small caps +0.05 to +0.1em.' },

  { id: 'liga', title: 'Ligatures: common, discretionary, historical', supports: [['font-variant-ligatures', 'discretionary-ligatures historical-ligatures']],
    html: `<div class="d-liga" style="font-family:'EB Garamond'">
      <p><span class="mono">none</span><span style="font-variant-ligatures:none">fifty baffled officers</span></p>
      <p><span class="mono">liga</span><span style="font-variant-ligatures:common-ligatures">fifty baffled officers</span></p>
      <p><span class="mono">dlig</span><span style="font-variant-ligatures:discretionary-ligatures">the strict act of instinct</span></p>
      <p><span class="mono">hist</span><span style="font-feature-settings:'hist'">possessed by his mistress</span></p>
      <p><span class="mono">hlig</span><span style="font-feature-settings:'hist','hlig'">blessed and blissful rest</span></p></div>`,
    note: 'Common ligatures are on by default — leave them. Discretionary ct/st ligatures suit titles and period pages; in body text they become a tic. The long s (<code>hist</code>) is costume: use it for facsimile, never for reading.' },

  { id: 'initials', title: 'Drop and raised initials', wide: true, supports: [['initial-letter', '3'], ['initial-letter', '3 1', 'initial-letter: 3 1 (raised)']],
    html: `<div class="d-three">
      <div><h6><code>initial-letter: 3</code></h6><p class="d-init drop">What the white whale was to Ahab, has been hinted; what, at times, he was to me, as yet remains unsaid. Aside from those more obvious considerations touching Moby Dick, there was another thought.</p></div>
      <div><h6><code>initial-letter: 3 1</code> · raised</h6><p class="d-init raised">What the white whale was to Ahab, has been hinted; what, at times, he was to me, as yet remains unsaid. Aside from those more obvious considerations touching Moby Dick.</p></div>
      <div><h6>a different face for the initial (UnifrakturMaguntia)</h6><p class="d-init drop fancy">What the white whale was to Ahab, has been hinted; what, at times, he was to me, as yet remains unsaid. Aside from those more obvious considerations touching Moby Dick, there was another thought.</p></div></div>`,
    note: '<code>initial-letter</code> aligns the cap to the cap-height of line one and the baseline of line <i>n</i> with no arithmetic. Follow the initial with a few words of real small caps (<code>::first-line { font-variant-caps: small-caps }</code>) so the eye has a ramp down into the text. It trusts the cap-height recorded in the font: UnifrakturCook records 0.237 em (its capitals are really ≈0.7 em) and came out three times too large when tried here — check a display face before using it as an initial, or size that one by hand.' },

  { id: 'verse', title: 'Verse: turnovers and line numbers', supports: [['text-indent', '2em hanging'], ['text-indent', '2em each-line']],
    html: `<div class="d-two">
      <div><h6>naïve: turnovers look like new lines</h6><div class="d-verse naive"><span>Midway upon the journey of our life</span><span>I found myself within a forest dark,</span><span>For the straightforward pathway had been lost.</span><span>Ah me! how hard a thing it is to say</span><span>What was this forest savage, rough, and stern,</span><span>Which in the very thought renews the fear.</span></div></div>
      <div><h6>hung turnovers, numbered by fives</h6><div class="d-verse hung"><span>Midway upon the journey of our life</span><span>I found myself within a forest dark,</span><span>For the straightforward pathway had been lost.</span><span>Ah me! how hard a thing it is to say</span><span data-n="5">What was this forest savage, rough, and stern,</span><span>Which in the very thought renews the fear.</span></div></div></div>`,
    note: 'Each verse line is a block with <code>padding-left: 3em; text-indent: −3em</code>, so a line too long for the measure turns over deeply indented and cannot be mistaken for a new line. Numbers sit in the margin in tabular old-style figures, every fifth line.' },

  { id: 'notes', title: 'Note references, footnotes, sidenotes', wide: true, supports: [['font-variant-position', 'super']],
    html: `<div class="d-notes">
      <div class="d-notes-text">
        <p>Witness the white bear of the poles,<sup class="plain">1</sup> and the white shark of the tropics;<span class="sups">2</span> what but their smooth, flaky whiteness makes them the transcendent horrors they are?<span class="varpos">3</span><span class="d-side"><b>3</b> A sidenote sits beside the line it glosses: the eye never leaves the paragraph’s neighbourhood.</span> That ghastly whiteness it is which imparts such an abhorrent mildness, even more loathsome than terrific, to the dumb gloating of their aspect.</p>
        <div class="d-foot"><p><span class="fig">1</span> <code>&lt;sup&gt;</code>: a shrunken full-size figure — too light, and it can push lines apart.</p><p><span class="fig">2</span> <code>font-feature-settings: "sups"</code>: a real superior figure drawn for the purpose.</p><p><span class="fig">3</span> <code>font-variant-position: super</code>: the standard way to ask for the same glyph.</p></div>
      </div></div>`,
    note: 'Use true superiors for references (EB Garamond, Source Serif 4, Literata, Alegreya, Junicode, Libertinus, Vollkorn, STIX Two have <code>sups</code>), and set the note itself with a normal-size old-style figure, not a superscript. Notes at 0.8–0.84× body size on the same leading grid; with Source Serif or Literata the optical-size axis thickens them automatically.' },

  { id: 'wrap', title: 'text-wrap: balance and pretty', wide: true, supports: [['text-wrap', 'balance'], ['text-wrap', 'pretty']],
    html: `<div class="d-wrap">
      <div><h6><code>wrap</code></h6><h5 style="text-wrap:wrap">Of the Sepulchral Urns lately found in Norfolk, and of memory</h5><p style="text-wrap:wrap">But to subsist in bones, and be but pyramidally extant, is a fallacy in duration. Vain ashes which in the oblivion of names, persons, times, and sexes, have found unto themselves a fruitless continuation, and only arise unto late posterity, as emblems of mortal vanities.</p></div>
      <div><h6><code>balance</code> (heading) · <code>pretty</code> (paragraph)</h6><h5 style="text-wrap:balance">Of the Sepulchral Urns lately found in Norfolk, and of memory</h5><p style="text-wrap:pretty">But to subsist in bones, and be but pyramidally extant, is a fallacy in duration. Vain ashes which in the oblivion of names, persons, times, and sexes, have found unto themselves a fruitless continuation, and only arise unto late posterity, as emblems of mortal vanities.</p></div></div>`,
    note: '<code>balance</code> evens the lines of headings, captions and pull-quotes (it is limited to a few lines — do not put it on body text). <code>pretty</code> re-breaks the last lines of a paragraph to avoid a stranded final word; it is cheap enough for every paragraph of a reader. <span id="wrap-verdict"></span>' },

  { id: 'opsz', title: 'Optical size', wide: true, supports: [['font-optical-sizing', 'auto']],
    html: `<div class="d-opsz" style="font-family:'Source Serif 4'">
      <div><h6>72px · <code>auto</code> (display master)</h6><p style="font-size:72px;line-height:1;font-optical-sizing:auto">Whiteness</p></div>
      <div><h6>72px · <code>none</code> (text master)</h6><p style="font-size:72px;line-height:1;font-optical-sizing:none">Whiteness</p></div>
      <div><h6>11px · <code>auto</code> (caption master)</h6><p style="font-size:11px;line-height:1.45;font-optical-sizing:auto">With reference to the Polar bear, it may possibly be urged by him who would fain go still deeper into this matter, that it is not the whiteness, separately regarded, which heightens the intolerable hideousness of that brute.</p></div>
      <div><h6>11px · <code>none</code></h6><p style="font-size:11px;line-height:1.45;font-optical-sizing:none">With reference to the Polar bear, it may possibly be urged by him who would fain go still deeper into this matter, that it is not the whiteness, separately regarded, which heightens the intolerable hideousness of that brute.</p></div></div>`,
    note: 'With an <code>opsz</code> axis and <code>font-optical-sizing: auto</code> (the default) the browser sets the axis to the font-size in CSS px. Faces with the axis: Source Serif 4, Literata, Newsreader, Fraunces, Roboto Serif, Bodoni Moda, Playfair, Texturina, Bricolage Grotesque, Big Shoulders, Inter. Never put <code>opsz</code> in <code>font-variation-settings</code> unless you mean to override it — and note that doing so also resets every other axis you forgot to list.' },

  { id: 'hyph', title: 'Hyphenation and justification', wide: true, supports: [['hyphens', 'auto'], ['hyphenate-limit-chars', '8 4 4'], ['hyphenate-character', '"‐"']],
    html: `<div class="d-four d-hyph" lang="en">
      <div><h6>justified · <code>hyphens: manual</code></h6><p style="hyphens:manual">Though in many natural objects, whiteness refiningly enhances beauty, as if imparting some special virtue of its own, as in marbles, japonicas, and pearls; and though various nations have in some way recognised a certain royal preeminence in this hue.</p></div>
      <div><h6>justified · <code>hyphens: auto</code></h6><p style="hyphens:auto">Though in many natural objects, whiteness refiningly enhances beauty, as if imparting some special virtue of its own, as in marbles, japonicas, and pearls; and though various nations have in some way recognised a certain royal preeminence in this hue.</p></div>
      <div><h6><code>auto</code> + <code>hyphenate-limit-chars: 8 4 4</code></h6><p style="hyphens:auto;hyphenate-limit-chars:8 4 4">Though in many natural objects, whiteness refiningly enhances beauty, as if imparting some special virtue of its own, as in marbles, japonicas, and pearls; and though various nations have in some way recognised a certain royal preeminence in this hue.</p></div>
      <div><h6><code>manual</code> + soft hyphens (U+00AD) in the text</h6><p style="hyphens:manual">Though in many nat&shy;ur&shy;al ob&shy;jects, white&shy;ness re&shy;fin&shy;ing&shy;ly en&shy;hances beau&shy;ty, as if im&shy;part&shy;ing some spe&shy;cial vir&shy;tue of its own, as in mar&shy;bles, japon&shy;i&shy;cas, and pearls; and though var&shy;i&shy;ous na&shy;tions have in some way rec&shy;og&shy;nised a cer&shy;tain roy&shy;al pre&shy;em&shy;i&shy;nence in this hue.</p></div></div>`,
    note: '<span id="hyph-verdict"></span> Chromium justifies by stretching word-spaces only (no glyph scaling, no Knuth–Plass paragraph optimisation), so justified text needs hyphenation and a measure of at least 60 characters. For a reader: ragged right by default, justification as an option.' },

  { id: 'track', title: 'Tracking capitals; kerning', supports: [['font-kerning', 'none']],
    html: `<div class="d-track">
      <p style="font-family:'EB Garamond';letter-spacing:0">BIBLIOTHECA ALEXANDRINA <span class="mono">0</span></p>
      <p style="font-family:'EB Garamond';letter-spacing:.07em">BIBLIOTHECA ALEXANDRINA <span class="mono">+0.07em</span></p>
      <p style="font-family:'EB Garamond';font-variant-caps:all-small-caps;letter-spacing:.1em">Bibliotheca Alexandrina <span class="mono" style="font-variant-caps:normal;letter-spacing:0">c2sc + smcp, +0.1em</span></p>
      <p style="font-family:'Libre Caslon Text';font-kerning:none;font-size:30px">AVATAR, To Wave, Yo. <span class="mono">font-kerning: none</span></p>
      <p style="font-family:'Libre Caslon Text';font-size:30px">AVATAR, To Wave, Yo. <span class="mono">normal</span></p></div>`,
    note: 'Capitals and small capitals are drawn to sit beside lower-case; on their own they need air: +0.05–0.12em. Never track lower-case body text by more than ±0.01em. Kerning is on by default in Chromium at every size.' },

  { id: 'textbox', title: 'Trimming the text box', supports: [['text-box-trim', 'trim-both'], ['text-box-edge', 'cap alphabetic']],
    html: `<div class="d-box"><span class="tag">PLATE XLII <small>untrimmed</small></span><span class="tag trim">PLATE XLII <small>text-box: trim-both cap alphabetic</small></span>
      <div class="d-box-h"><div><h5>Whiteness</h5><p>The heading’s line box adds space above the capitals that no padding accounts for.</p></div><div><h5 class="trim">Whiteness</h5><p>Trimmed to cap-height: the top of the W meets the rule exactly.</p></div></div></div>`,
    note: '<code>text-box-trim</code> removes the half-leading above the cap-height and below the baseline, so labels are optically centred in their boxes and headings align to rules and image tops without magic numbers.' },

  { id: 'adjust', title: 'Matching x-heights across faces', supports: [['font-size-adjust', '0.45'], ['font-size-adjust', 'ex-height from-font', 'font-size-adjust: from-font']],
    html: `<div class="d-adj">
      <p><span style="font-family:'EB Garamond'">memory </span><span style="font-family:'Literata'">memory </span><span style="font-family:'Reenie Beanie'">memory </span><span style="font-family:'GFS Didot'" lang="el">μνήμη </span><span style="font-family:'IBM Plex Mono'">memory</span> <small class="mono">same font-size</small></p>
      <p style="font-size-adjust:0.45"><span style="font-family:'EB Garamond'">memory </span><span style="font-family:'Literata'">memory </span><span style="font-family:'Reenie Beanie'">memory </span><span style="font-family:'GFS Didot'" lang="el">μνήμη </span><span style="font-family:'IBM Plex Mono'">memory</span> <small class="mono" style="font-size-adjust:none">font-size-adjust: 0.45</small></p></div>`,
    note: 'When a hand, a Greek, a mono and a text face share a line, equal font-sizes give unequal apparent sizes. <code>font-size-adjust</code> scales each to a common x-height — set it on the paragraph and stop hand-tuning 0.92em fudge factors. (It trusts the x-height recorded in each font; a few script fonts record it badly.)' },

  { id: 'lh', title: 'Rhythm with lh units', supports: [['margin-top', '1lh'], ['margin-top', '1rlh']],
    html: `<div class="d-lh"><h5>The palsied universe</h5><p>And when we consider that other theory of the natural philosophers, that all other earthly hues are but subtile deceits, not actually inherent in substances, but only laid on from without.</p><p class="small">A note at a smaller size, on a line-height that is a clean fraction of the grid.</p><p>Pondering all this, the palsied universe lies before us a leper.</p></div>`,
    note: 'The faint lines are drawn every <code>1lh</code>. Spacing in <code>lh</code> / <code>rlh</code> keeps headings, notes and paragraphs on one vertical rhythm without hard-coding pixel multiples of the leading.' },

  { id: 'grade', title: 'Grade, not weight, for dark pages', wide: true, supports: [['font-variation-settings', '"GRAD" -30']],
    html: `<div class="d-grade" style="font-family:'Roboto Serif'">
      <div class="lt"><h6>light page · GRAD 0</h6><p>It was the whiteness of the whale that above all things appalled me. But how can I hope to explain myself here; and yet, in some dim, random way, explain myself I must.</p></div>
      <div class="dk"><h6>dark page · GRAD 0</h6><p>It was the whiteness of the whale that above all things appalled me. But how can I hope to explain myself here; and yet, in some dim, random way, explain myself I must.</p></div>
      <div class="dk"><h6>dark page · GRAD −50</h6><p style="font-variation-settings:'GRAD' -50">It was the whiteness of the whale that above all things appalled me. But how can I hope to explain myself here; and yet, in some dim, random way, explain myself I must.</p></div>
      <div class="dk"><h6>dark page · wght 300 instead</h6><p style="font-weight:300">It was the whiteness of the whale that above all things appalled me. But how can I hope to explain myself here; and yet, in some dim, random way, explain myself I must.</p></div></div>`,
    note: 'Grade changes stroke thickness without changing advance widths; weight changes both. <span id="grade-verdict"></span> That is why a reader that switches to a night theme should adjust grade where it exists (Roboto Serif) and accept a possible reflow elsewhere. Which direction is a property of the display, not a rule: counted from a screenshot of this page (Edge 159, Windows 11, DPR 1), light-on-dark text at weight 400 carries 14% less light than its dark-on-light twin in linear terms and 21% more in gamma-encoded terms — the rasteriser already compensates — and the GRAD 0 column looks even with the paper one while GRAD −50 looks starved. Default to 0 here; expect to go negative where light text blooms (macOS, dense OLED).' },

  { id: 'deco', title: 'Underlines and highlights for annotation', supports: [['text-decoration-thickness', 'from-font'], ['text-underline-offset', '0.2em'], ['box-decoration-break', 'clone'], ['-webkit-box-decoration-break', 'clone']],
    html: `<div class="d-deco"><p>It was the <span class="u1">whiteness of the whale</span> that above all things appalled me. But how can I hope to <span class="u2">explain myself here</span>; and yet, in some dim, random way, <span class="u3">explain myself I must</span>, else all these chapters <span class="hl">might be naught. Though in many natural objects, whiteness refiningly</span> enhances beauty.</p></div>`,
    note: 'Three provenance marks made only of <code>text-decoration</code>: the font’s own underline thickness and a set offset (yours), a dotted rule (an agent’s), a wavy one (contested). Descenders are skipped by default (<code>text-decoration-skip-ink</code>). The highlight wraps cleanly across lines with <code>box-decoration-break: clone</code>.' },

  { id: 'palette', title: 'Recolouring a colour font', supports: [['font-palette', '--x'], ['@', 'font-palette-values', '@font-palette-values']],
    html: `<div class="d-pal"><span style="font-family:'Nabla'">Aa</span><span style="font-family:'Nabla';font-palette:--nabla-ink">Aa</span><span style="font-family:'Nabla';font-palette:--nabla-verdigris">Aa</span></div>`,
    note: 'COLR fonts carry palettes; <code>@font-palette-values</code> overrides individual entries so a colour font can take an identity’s ink instead of its default arcade yellow.' },
];

// Text guaranteed to fall inside each family's unicode-range, for the load audit.
export const AUDIT_SAMPLES = {
  'noto-sans-symbols': '🜁🜂🜃☉☿♄', 'noto-sans-symbols-2': '𐇐𐇑𐇒⠁⣿⯀', 'noto-sans-math': '∀∃⟹𝔄𝕬𝔸', 'noto-music': '𝄞𝄢𝀀𝀁𝈀',
  'gfs-didot': 'ἄνδρα μοι ἔννεπε Μοῦσα', 'frank-ruhl-libre': 'בראשית ברא אלהים', 'noto-sans-linear-b': '𐀀𐀁𐀂𐂀𐂁', 'noto-sans-ogham': '᚛ᚐᚂᚓᚉᚄ᚜',
  'noto-sans-runic': 'ᚠᚢᚦᚨᚱᚲᚷᚹ', 'noto-sans-glagolitic': 'ⰀⰁⰂⰃⰄⰅⰆ', silkscreen: 'HAMBURGEFONSTIV 0123', cinzel: 'HAMBURGEFONSTIV 0123',
};
