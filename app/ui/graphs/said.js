/* What a line between two books stands on, where the line is: rest on it, or come to it with the keys. Of a discovery these
   are its two sentences, each on the side of its own book; of any other tie it is the reason. Written by each graph in its
   own letters. hosted.js asks the app for the words, and says where. */
const GRAPH = location.pathname.split('/').at(-2);
const HAND = {
  celestial: `--sd: italic 400 18px/1.36 "IM Fell English", serif; --sd-of: 400 13px/1.3 "IM Fell English SC", serif; --sd-paper: var(--bg); --sd-ink: var(--ink); --sd-rule: var(--ink2)`,
  cloisonne: `--sd: italic 400 17.5px/1.36 var(--serif); --sd-of: 500 13px/1.3 var(--caps); --sd-paper: #0b0a0a; --sd-ink: #f7efdc; --sd-rule: #b8904a`,
  murmuration: `--sd: italic 400 18px/1.42 "Spectral", serif; --sd-of: 400 14px/1.3 "Spectral", serif; --sd-paper: #f3ebdf; --sd-ink: #1d1b1a; --sd-rule: transparent`,
  pixelfield: `--sd: italic 400 16.5px/1.45 "Literata", serif; --sd-of: 400 11px/1.4 "Departure Mono", monospace; --sd-paper: var(--paper); --sd-ink: var(--ink); --sd-rule: var(--field)`,
  planet: `--sd: italic 400 17.5px/1.36 var(--serif); --sd-of: 600 13px/1.3 var(--caps); --sd-paper: var(--paper2); --sd-ink: var(--ink); --sd-rule: var(--ink)`,
}[GRAPH];
const NIGHT = { murmuration: '--sd-paper: #191720; --sd-ink: #f3e9d8', planet: '--sd-paper: #171a26; --sd-ink: #f4eedc' }[GRAPH] || '';
const EDGE = {
  celestial: 'border: 1px solid var(--sd-rule); outline: 1px solid var(--sd-rule); outline-offset: 3px',
  cloisonne: 'border: 1.5px solid var(--sd-rule)',
  murmuration: 'box-shadow: 0 0 16px 16px var(--sd-paper)',
  pixelfield: 'border: 2px solid var(--sd-rule)',
  planet: 'border: .6px solid var(--sd-rule)',
}[GRAPH];
const STYLE = `
#said { position: fixed; inset: 0; z-index: 6; pointer-events: none; ${HAND} }
[data-light=night] #said { ${NIGHT} }
#said p { position: absolute; left: 0; top: 0; margin: 0; width: max-content; max-width: min(300px, 40vw); padding: 10px 14px 11px; opacity: 0; transition: opacity .16s;
  font: var(--sd); font-synthesis: none; color: var(--sd-ink); background: var(--sd-paper); white-space: pre-line; text-wrap: pretty; ${EDGE} }
#said p.long { font-size: 15px; max-width: min(360px, 42vw); }
#said p.on { opacity: 1; }
#said span { display: block; margin-top: 6px; font: var(--sd-of); opacity: .8; }
[data-says] #tip, [data-says] #tooltip { opacity: 0 !important; }
[data-says] canvas { cursor: pointer !important; }
@media (prefers-reduced-motion: reduce) { #said p { transition: none; } }`;
const GAP = 24, // from the line to the words
  LONG = 220;

export function createSaid() {
  const style = document.createElement('style'),
    box = document.createElement('div'),
    slips = [0, 1].map(() => document.createElement('p'));
  let last = 0; // which words are there
  style.textContent = STYLE;
  box.id = 'said';
  box.setAttribute('aria-hidden', 'true'); // the app's list says the same in words
  box.append(...slips);
  document.head.append(style);
  document.body.append(box);
  const write = (slip, s) => {
    const of = document.createElement('span');
    of.textContent = s.of;
    slip.replaceChildren(s.words, ...(s.of ? [of] : []));
    slip.classList.toggle('long', s.words.length > LONG);
  };
  return {
    /** at: the place on the line; ends: where its two ends are, or null; says: one or two of { words, of }, in that order.
        free: { x, y, w, h }, the part of the window that is not covered. inks: [ink, halo] on what an agent composed. */
    show(at, ends, says, free, inks) {
      const mine = ++last;
      box.style.cssText = inks ? `--sd-ink: ${inks[0]}; --sd-paper: ${inks[1]}` : '';
      const [dx, dy] = ends[0] && ends[1] ? [ends[1][0] - ends[0][0], ends[1][1] - ends[0][1]] : [1, 0],
        aside = Math.abs(dx) >= Math.abs(dy) * 0.7,
        back = aside ? dx < 0 : dy < 0; // the second of them lies on the left, or above
      slips.forEach((slip, i) => {
        slip.classList.toggle('on', !!says[i]);
        if (says[i]) write(slip, says[i]);
      });
      this.place(at, aside, back, says.length, free);
      // the first time their letters are only now being fetched, and other letters need other room
      if (document.fonts.status === 'loading') document.fonts.ready.then(() => mine === last && this.place(at, aside, back, says.length, free));
      document.documentElement.dataset.says = '';
    },
    place(at, aside, back, count, free) {
      slips.slice(0, count).forEach((slip, i) => {
        const w = slip.offsetWidth,
          h = slip.offsetHeight,
          first = (i === 0) !== back;
        let x = count < 2 ? at[0] - w / 2 : aside ? (first ? at[0] - GAP - w : at[0] + GAP) : at[0] - w / 2,
          y = count < 2 ? at[1] - GAP - h : aside ? at[1] - h / 2 : first ? at[1] - GAP - h : at[1] + GAP;
        if (count < 2 && y < free.y + 10) y = at[1] + GAP;
        x = Math.max(free.x + 10, Math.min(free.x + free.w - w - 10, x));
        y = Math.max(free.y + 10, Math.min(free.y + free.h - h - 10, y));
        slip.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
        slip.at = [x, y, w, h];
      });
      // at the edge of the window one may have come to lie on the other: then they stand one above the other
      const [a, b] = slips.map(s => s.at);
      if (count > 1 && a[0] < b[0] + b[2] && b[0] < a[0] + a[2] && a[1] < b[1] + b[3] && b[1] < a[1] + a[3]) {
        const [up, low, k] = back ? [b, a, 0] : [a, b, 1],
          top = Math.max(free.y + 10, Math.min(up[1], free.y + free.h - up[3] - low[3] - 24));
        slips[1 - k].style.transform = `translate(${Math.round(up[0])}px, ${Math.round(top)}px)`;
        slips[k].style.transform = `translate(${Math.round(low[0])}px, ${Math.round(top + up[3] + 12)}px)`;
      }
    },
    hide() {
      last++;
      slips.forEach(s => s.classList.remove('on'));
      delete document.documentElement.dataset.says;
    },
  };
}
