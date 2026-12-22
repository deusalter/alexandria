// The voice in an open book: Listen at the foot, the line under the words as they are spoken, and the page that follows.
import { h } from '../js/dom.js';
import { rangeOf } from '../reader/offsets.js';
import { makeVoiceLine } from './line.js';
import { sentences } from './words.js';

// o: { voice, text, store, root, scroller, near, far, flow(), chosen() → { block, start } | null, refocus(from), onLine(yes) }
export function makeReading(o) {
  const { voice, text, near, far } = o, marks = typeof Highlight === 'function' ? { 'aloud': new Highlight(), 'aloud-word': new Highlight() } : null; if (marks) for (const [k, v] of Object.entries(marks)) CSS.highlights.set(k, v);
  const act = (name, key, fn) => h('button', { type: 'button', title: key ? `${name} (${key})` : name, onclick: (e) => fn(e.currentTarget) }, name);
  const listen = act('Listen', 'L', () => press()), pause = act('Pause', 'L', () => voice.toggle()), others = [[...near.children], [...far.children]]; listen.hidden = true; near.append(listen); others[0].push(listen);
  const mine = [[pause, act('Back', '', () => { moved = false; voice.back(); }), act('Forward', '', () => { moved = false; voice.on(); })], [act('Voice', '', (b) => (line.open ? line.close() : (o.onLine(true), line.show(b), b.setAttribute('aria-expanded', 'true')))), act('Stop', '', () => voice.stop())]];
  const line = makeVoiceLine({ host: o.root, voice, onClose: (from) => { mine[1][0].setAttribute('aria-expanded', 'false'); o.refocus(from); } });
  let dead = false, held = false, moved = false, bringing = false; voice.ready().then((yes) => { if (!dead) listen.hidden = !yes; });
  const here = () => voice.now?.text.key === text.key && voice.now;

  // ---- the words ----
  const elementOf = (P, place) => (place.block ? P.blocks.get(place.block)?.el : null);
  function sees(P, range) {
    const flow = o.flow(), r = range?.getClientRects(), a = r?.[0], b = r?.[r.length - 1]; if (!a || !P.page.isConnected || (flow.type.turned && flow.active !== P)) return false; const s = o.scroller.getBoundingClientRect(), c = flow.type.turned ? P.col.getBoundingClientRect() : s;
    return a.left >= c.left - 2 && b.right <= c.right + 8 && a.top >= s.top && b.bottom <= s.bottom - near.offsetHeight;
  }
  function draw(put) {
    const now = here(); for (const m of Object.values(marks || {})) m.clear(); if (!now?.place || !now.sentence || dead) return; const flow = o.flow(), P = flow.pageOf(now.place.textId), el = P && elementOf(P, now.place), w = now.word, at = w || { start: now.from, end: now.from + 1 };
    if (P && !el) { if (put && (flow.active !== P || !flow.type.turned)) follow(now, P, null); return; }   // the name of a chapter
    const word = el && rangeOf(el, at.start, at.end); if (word && marks) { const said = w ? rangeOf(el, now.sentence.start, w.end) : null; if (said) marks.aloud.add(said); if (w) marks['aloud-word'].add(word); }
    if (word && sees(P, word)) moved = false; else if (put) follow(now, P, word);
  }
  // The page goes with the voice, unless you have gone somewhere else in the book yourself.
  async function follow(now, P, word) {
    if (moved || bringing) return; const flow = o.flow(); if (P && word && flow.active === P) return flow.reveal(P, word); if (P && !word && flow.active === P && flow.place()?.block == null) return;
    bringing = true; try { await flow.go(now.place.textId, { block: now.place.block, at: now.word?.start ?? now.from, top: .28 }); } catch { /* the voice goes on; the page stays */ } finally { bringing = false; } if (!dead) draw(false);
  }

  // ---- the foot ----
  function dress() {
    const yes = !!here(); voice.show(text.key); if (yes) { const word = here().on ? 'Pause' : 'Go on'; pause.textContent = word; pause.title = word + ' (L)'; } if (yes === held) return; const focus = near.contains(document.activeElement) || far.contains(document.activeElement); held = yes; if (!yes) line.close();
    near.replaceChildren(...(yes ? mine : others)[0]); far.replaceChildren(...(yes ? mine : others)[1]); if (focus) (yes ? pause : listen).focus({ preventScroll: true });
  }
  const off = voice.hear((what) => { if (dead) return; if (what === 'state') dress(); if (['word', 'sentence', 'state'].includes(what)) draw(what !== 'state'); });

  // ---- beginning ----
  function begin() {
    const flow = o.flow(), P = flow.active; if (!P) return; const is = o.chosen(); if (is) return voice.read(text, { textId: P.id, block: is.block }, is.start);
    const was = o.store.get('aloud.' + text.key, null), Q = was && flow.pageOf(was.textId), el = Q && elementOf(Q, was), r = el && rangeOf(el, was.at, was.at + 1); if (r && sees(Q, r)) return voice.read(text, { textId: was.textId, block: was.block }, was.at);
    const p = flow.place(), x = p.block && P.blocks.get(p.block)?.el?._text; let at = p.at || 0; if (x && at) at = sentences(x, P.chapter.lang).find((s) => s.start >= at && s.start < at + 400)?.start ?? at;   // where a sentence begins, not in the middle of one
    return voice.read(text, { textId: P.id, block: p.block ?? null }, at);
  }
  function press() { moved = false; if (here()) voice.toggle(); else begin(); }
  const away = (e) => { if (!near.parentElement.contains(e.target) && !line.open && !(e.type === 'keydown' && /^(l|shift|control|alt|meta|tab|escape)$/i.test(e.key))) moved = true; }, KINDS = ['wheel', 'pointerdown', 'keydown'];
  for (const k of KINDS) o.root.addEventListener(k, away, { capture: true, passive: true });
  return { press, line, draw: () => { dress(); draw(false); }, away: () => { moved = true; }, start() { dress(); if (here()) { moved = false; draw(true); } }, destroy() { dead = true; off(); voice.show(null); line.destroy(); for (const k of KINDS) o.root.removeEventListener(k, away, { capture: true }); for (const k of Object.keys(marks || {})) CSS.highlights.delete(k); } };
}
