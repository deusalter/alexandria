/* Mordant — key.js
   The key to the processes (?). Provenance is printing process: this is the printer's key to it,
   each voice printed the way it is printed everywhere else, its ground a real wash, its marks drawn
   with the same hand as the margins.
*/
(function () {
  const MX = window.MX, A = MX.A, G = MX.Grow, el = MX.el, $ = MX.$, $$ = MX.$$;
  const VOICES = [
    { k: 'book', h: 'the book', cls: 'book', text: 'It was the whiteness of the whale that above all things appalled me.', how: 'Letterpress. Set in type, cool black, in the column. Never tinted, never underlined.' },
    { k: 'human', h: 'Ines', cls: 'relief', text: 'Start here. Everything else in the book is weather.', how: 'Relief. Her hand in earth ink straight on the paper, always on the right. No ground, no box.', italic: true },
    { k: 'claude', h: 'Claude', cls: 'ag-claude', text: 'The weight falls late. Confidence low beyond that.', how: 'Aquatint. Knocked out of a Prussian ground with a fine even grain. Left margin.' },
    { k: 'codex', h: 'Codex', cls: 'ag-codex', text: '“though”: 12. Counted, not read.', how: 'Ruled. White-line in a green-black ground ruled by machine; hard corners.' },
    { k: 'antigravity', h: 'Antigravity', cls: 'ag-antigravity', text: 'Sideways, then: a lead knows the bottom by the mud on the tallow.', how: 'Spit-bite. Madder ground that pools and blots; no straight edge anywhere.' },
  ];
  const MARKS = [
    ['a highlight', 'a pale wash under the words, in the pigment of the copy'],
    ['a note', 'a leafed bough from her vine, touching the line-end'],
    ['a cross-reference', 'a bud on the bough; follow it'],
    ['an objection', 'thorns on the bough'],
    ['a question', 'the bough curls into a fiddlehead'],
    ['a summons', 'a dotted bite-line from the left margin, and the fizz where the acid worked'],
    ['stop-out', 'an amber stroke between the bitten margin and her text: no agent may alter what lies behind it'],
    ['a counterproof', 'slate, set off from someone else’s wet sheet: a letter she received'],
  ];
  const KEYS = [
    ['L R S M A D G', 'the bed · the impression · the proof · the roots · the baths · grafts · the plant'],
    ['alt + arrows', 'walk the sheet to the next region'],
    ['tab', 'lift the impression off the proof (reader ⇄ studio)'],
    ['select · ↵ · @', 'note it (hers) · summon (theirs)'],
    ['K · C · X', 'keep · contest · burnish out (or prune)'],
    ['I', 'invite growth into the interline'],
    ['N · W', 'turn the sheet for night · lift every wash that is only a reading'],
    ['[ ]', 'the other texts on the bench'],
    ['graph: Y Z 0', 'regrow by year · leave it growing (ambient) · the whole plant'],
  ];
  const K = { init() {
    const host = $('#key');
    host.innerHTML = `<h2>The key to the processes</h2><p class="sub">Whose words these are is told by how they were printed. Colour only ever says <i>when</i>; lift it (W) and nothing true is lost.</p>
      <div class="voices">${VOICES.map((v) => `<div class="v"><h3>${v.h}</h3>${MX.agentName[v.k] ? `<div class="blk ${v.cls}"><canvas></canvas><p>${v.text}</p></div>` : `<p class="${v.cls}" style="${v.italic ? 'font-style:italic;font-size:17px;line-height:23px' : 'font-size:16px;line-height:23px'}">${v.text}</p>`}<p class="how">${v.how}</p></div>`).join('')}</div>
      <div class="rows"><div><h3>marks, grown not placed</h3><dl>${MARKS.map(([a, b]) => `<dt>${a}</dt><dd>${b}</dd>`).join('')}</dl></div>
      <div><h3>keys</h3><dl class="keys">${KEYS.map(([a, b]) => `<dt>${a}</dt><dd>${b}</dd>`).join('')}</dl><p class="close"><kbd>?</kbd> or <kbd>esc</kbd> to put the key away</p></div></div>`;
    host.addEventListener('click', (e) => { if (e.target === host || e.target.closest('.close')) document.body.classList.remove('key-open'); });
    K.paint();
    new MutationObserver(() => { if (document.body.classList.contains('key-open')) K.paint(); }).observe(document.body, { attributes: true, attributeFilter: ['class'] });
  }, paint() {
    for (const b of $$('#key .blk')) {
      const cv = $('canvas', b), w = b.offsetWidth + 24, h = b.offsetHeight + 24; if (w < 30) continue;
      const ag = b.className.match(/ag-(\w+)/)[1], dpr = window.devicePixelRatio || 1;
      cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr); cv.style.width = w + 'px'; cv.style.height = h + 'px';
      MX.Wash.paint(cv.getContext('2d'), { x: 0, y: 0, w, h, dpr, night: MX.night, seed: ag.length, sheet: MX.night ? [0.11, 0.082, 0.07] : [0.946, 0.926, 0.876], layers: MX.layers([[w / 2, h / 2, w / 2 - 14, h / 2 - 14, 12, 0, 1, ag + '#']]) });
    }
  } };
  MX.Key = K;
  const boot = MX.boot; MX.boot = async function () { await boot(); K.init(); };
})();
