/* Legenda — key.js : the Key. The only documentation the book has: every convention, drawn in the
 * book's own manner from live state, on one legend plate. Opened with ? anywhere. */
(function () {
  'use strict';
  const LG = window.LG, A = LG.A, el = LG.el;

  function sec(n, name, note) { const h = el('div', { class: 'ksec' }); h.append(LG.Asemic.numeral(n, 13), el('span', { class: 'caps', text: name }), note ? el('span', { class: 'cap', text: note }) : ''); return h; }

  LG.openKey = function () {
    const w = el('div', { class: 'keyplate' });
    w.append(el('div', { class: 'plate-title', html: '<span class="caps">⁂ · the key to this book</span><h2>Legenda</h2><p>The things that are to be read. What is not yet read is written in a hand that cannot be read; reading is the moment it gives way to type. Everything below is drawn by the same machinery as the leaves it explains.</p>' }));
    const grid = el('div', { class: 'kgrid' });

    /* 1 · the hands */
    const h = el('section', { class: 'kcell wide' });
    h.append(sec(1, 'The four hands', 'unread is the only thing the script means'));
    const rows = el('div', { class: 'khands' });
    const sample = 'What the white whale was to Ahab, has been hinted';
    [['archive', 'The archive', 'broad nib, connected; the book’s words not yet read', 'Source Serif 4', 'book'], ['claude', 'Claude', 'small upright minims, a fine pointed pen', 'Fraunces', 'claude'], ['codex', 'Codex', 'forms hung from a ruled headline', 'IBM Plex Mono', 'codex'], ['antigravity', 'Antigravity', 'wide slanted loops, rings tethered above', 'Bricolage Grotesque', 'antigravity']].forEach(([hand, name, note, face, prov]) => {
      const r = el('div', { class: 'khand' });
      const lab = el('div', { class: 'kn' }); lab.append(el('span', { class: 'caps', text: name }), el('i', { text: note }));
      const line = el('p', { class: 'ks ks-' + prov, text: sample });
      r.append(lab, LG.Asemic.svgLine(hand, sample, hand === 'codex' ? 15 : 17), line);
      rows.append(r);
    });
    h.append(rows);
    h.append(el('p', { class: 'cap kp', text: 'Each word keeps its true length and outline. Letters fold into a few forms per hand and change with their place in the word; common pairs are tied, common words are single signs with a mark beneath. The same word is always written the same way. Point at the line below to read it.' }));
    const demo = el('p', { class: 'ks ks-book demo', text: 'It was the whiteness of the whale that above all things appalled me.' });
    h.append(demo);
    grid.append(h);
    requestAnimationFrame(() => { LG.Asemic.veil(demo, 'archive'); demo.addEventListener('mouseenter', () => LG.Asemic.resolve(demo, { rate: 18 }), { once: true }); });

    /* 2 · whose words */
    const p = el('section', { class: 'kcell' });
    p.append(sec(2, 'Whose words', 'face, medium and place, so it survives greyscale'));
    const t = el('div', { class: 'kprovs' });
    [['the book', 'print · Source Serif · the text column', 'ks-book', 'a dumb blankness, full of meaning'], ['hers, written', 'wet ink · her hand · the inner margin', 'ks-hand', 'Start here. Everything else is weather.'], ['hers, typed', 'ink · Alegreya · her own leaves', 'ks-hers', 'But it would be read.'], ['letters to her', 'another person’s ink · sepia', 'ks-letter', 'nobody has let down a line here'], ['Claude', 'pencil · Fraunces · outer margin, on a slip', 'ks-claude', 'I can say what these words are doing.'], ['Codex', 'pencil · Plex Mono · outer margin', 'ks-codex', '467 words; 18 semicolons.'], ['Antigravity', 'pencil · Bricolage · outer margin', 'ks-antigravity', 'Sideways, then.'], ['the compiler', 'graphite · Bodoni · running head, captions', 'ks-app', 'Plate VI · a graft of five scions']].forEach(([who, how, cls, s]) => {
      const r = el('div', { class: 'kpr' }); r.append(el('span', { class: 'caps', text: who }), el('span', { class: 'cap', text: how }), el('span', { class: 'ks ' + cls, text: s })); t.append(r);
    });
    p.append(t);
    grid.append(p);

    /* 3 · marks in the text */
    const m = el('section', { class: 'kcell' });
    m.append(sec(3, 'Her marks in a text', 'the kind of note is the kind of stroke'));
    const mk = el('div', { class: 'kmarks2' });
    [['an-highlight', 'a band', 'kept, no comment'], ['an-note', 'an underline', 'a note in the margin'], ['an-objection', 'a zigzag', 'an objection'], ['an-question', 'dots', 'a question'], ['an-agent', 'a graphite dotted line', 'an agent was called here']].forEach(([c, n, mean]) => {
      const r = el('div', { class: 'kmk' }); r.append(el('span', { class: 'ks ks-book', html: '<span class="an ' + c + '">appalled me</span>' }), el('span', { class: 'cap', html: n + ' — <i>' + mean + '</i>' })); mk.append(r);
    });
    m.append(mk);
    m.append(el('p', { class: 'cap kp', text: 'Her notes are keyed by numerals, an agent’s by letters. Older ink is paler. An agent’s slip she has never opened is still in its hand; pointing at it reads it and dates the first reading.' }));
    grid.append(m);

    /* 4 · numerals */
    const nu = el('section', { class: 'kcell' });
    nu.append(sec(4, 'Fathom numerals', 'base thirty-six, because a fathom is six feet'));
    const nr = el('div', { class: 'knums' });
    [0, 1, 2, 3, 5, 6, 7, 12, 35, 36, 42, 216, 2026].forEach((n) => { const c = el('span', { class: 'knm' }); c.append(LG.Asemic.numeral(n, 22), el('i', { text: n })); nr.append(c); });
    nu.append(nr, el('p', { class: 'cap kp', text: 'A digit is a stem. Ticks to the left count sixes, ticks to the right count ones; zero is a ring at the foot. The ordinary number stands beside it wherever it first appears.' }));
    grid.append(nu);

    /* 5 · colouring in */
    const ci = el('section', { class: 'kcell' });
    ci.append(sec(5, 'Colouring-in means read', 'outline first; colour as far as it has got'));
    const row = el('div', { class: 'kcol' });
    [[0, 'not read'], [0.4, 'read to 40%'], [1, 'read through']].forEach(([f, l]) => { const c = el('figure'); c.append(LG.Spec.motifCanvas('m-whiteness', 118, f === 0 ? { outline: true, labels: false } : { frac: f, labels: false }), el('figcaption', { class: 'cap', text: l })); row.append(c); });
    ci.append(row, el('p', { class: 'cap kp', text: 'A book on the shelf, a hypothesis by its confidence, a scion of a graft once she has examined it. Every countable part of a specimen is a count of something in the archive, and the caption says of what.' }));
    grid.append(ci);

    /* 6 · the folding plate */
    const fp = el('section', { class: 'kcell wide' });
    fp.append(sec(6, 'The rule of the folding plate'));
    fp.append(el('div', { class: 'krule', html: '<p><b>Ink is evidence.</b> A solid or regularly dashed graphite line is a relationship a person or a book asserted.</p><p><b>Pencil is inference.</b> A dotted line in an agent’s colour is a relationship that agent proposed; its dots are closer the more confident it is. It is never drawn solid.</p><p><b>Hatching is only drawing.</b> The coloured fields encode membership and nothing else; they have no outline and <kbd>D</kbd> removes them. Whatever resolves into a name when approached is real; decoration never resolves.</p>' }));
    grid.append(fp);

    /* 7 · keys */
    const k = el('section', { class: 'kcell wide' });
    k.append(sec(7, 'Keys'));
    const keys = [['1 – 7', 'open a book by its numeral'], ['8', 'a summons, as it is answered'], ['?', 'this key'], ['N', 'night: the pencils become pastels on black paper'], ['esc', 'close; put the pen down'], ['alt ←', 'go back'],
      ['select, then u n o @', 'in a text: band, note, object, ask'], ['@  tab  enter', 'in the studio: call a hand, choose it, send'], ['k c x', 'on an answer or a graft: keep, contest, rub out'], ['j k  [ ]', 'next and previous paragraph, entry, text'], ['g', 'in a text: the paragraph becomes a node on the folding plate'],
      ['← → ↑ ↓  /', 'library: walk the shelves, find'], ['a – f', 'a graft: examine a scion'], ['wheel, drag, + − 0', 'the folding plate'], ['A D L', 'ambient, decoration, names']];
    const kt = el('div', { class: 'kkeys' });
    keys.forEach(([a, b]) => { const r = el('div'); r.append(el('kbd', { text: a }), el('span', { class: 'cap', text: b })); kt.append(r); });
    k.append(kt);
    grid.append(k);

    w.append(grid);
    LG.openOver(w);
  };
})();
