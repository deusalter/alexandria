// The voice on an open page: Listen at the foot, the line under the words as they are spoken, and the page that follows.
import { keyed } from '../js/commands.js';
import { h } from '../js/dom.js';
import { makeVoiceLine } from './line.js';

// o: { voice, text, say(what): at the foot, key: 'L', root, near, far, page, refocus(from), onLine() }
// page: { show(now) → { said, word, seen } | null: ranges on the page, and whether the word is in sight; follow(now): brings it there;
//         begin(): reads from where you are; free?(): you want to be taken along; stays?: when you come back to it, it is where you left it and not where the voice is }
export function makeReading(o) {
  const { voice, text, page, near, far } = o, marks = typeof Highlight === 'function' ? { 'aloud': new Highlight(), 'aloud-word': new Highlight() } : null; if (marks) for (const [k, v] of Object.entries(marks)) CSS.highlights.set(k, v);
  const act = (name, key, fn) => h('button', { type: 'button', ...(key ? keyed(key, name) : { title: name }), onclick: (e) => fn(e.currentTarget) }, name), to = (fn) => () => { free(); fn(); };
  const listen = act('Listen', o.key, () => press()), pause = act('Pause', o.key, () => voice.toggle()), others = [[...near.children, listen], [...far.children]]; listen.hidden = true; near.append(listen);
  const mine = [[pause, act('Back', '', to(voice.back)), act('Forward', '', to(voice.on))], [act('Voice', '', (b) => { if (line.open) return line.close(); o.onLine(); line.show(b); b.setAttribute('aria-expanded', 'true'); }), act('Stop', '', () => voice.stop())]];
  const line = makeVoiceLine({ host: o.root, voice, onClose: (from) => { mine[1][0].setAttribute('aria-expanded', 'false'); o.refocus(from); } });
  let dead = false, held = false, moved = false, bringing = false; const free = () => { moved = false; page.free?.(); }; voice.ready().then((yes) => { if (!dead) listen.hidden = !yes; });
  const here = () => (voice.now?.text.key === text.key ? voice.now : null);

  // The page goes with the voice, unless you have gone somewhere else on it yourself.
  async function draw(put) {
    const now = here(); for (const m of Object.values(marks || {})) m.clear(); if (dead || !now?.place || !now.sentence) return; const is = page.show(now);
    if (marks && is?.said) marks.aloud.add(is.said); if (marks && is?.word) marks['aloud-word'].add(is.word); if (is?.seen) { moved = false; return; } if (!put || moved || bringing) return;
    bringing = true; try { await page.follow(now); } catch { /* the voice goes on; the page stays */ } finally { bringing = false; } draw(false);
  }
  function dress() {
    const now = here(), yes = !!now; voice.show(text.key); if (yes) { pause.textContent = now.on ? 'Pause' : 'Go on'; pause.title = keyed(o.key, pause.textContent).title; } if (yes === held) return; const focus = near.contains(document.activeElement) || far.contains(document.activeElement); held = yes; if (!yes) line.close();
    near.replaceChildren(...(yes ? mine : others)[0]); far.replaceChildren(...(yes ? mine : others)[1]); if (focus) (yes ? pause : listen).focus({ preventScroll: true });
  }
  const off = voice.hear((what) => { if (dead) return; if (what === 'state') dress(); if (['word', 'sentence', 'state'].includes(what)) draw(what !== 'state'); });
  function press() { free(); if (here()) voice.toggle(); else page.begin(); }
  const gone = (e) => { if (!near.parentElement.contains(e.target) && !line.open && !(e.type === 'keydown' && (e.altKey || /^(l|shift|control|alt|meta|tab|escape)$/i.test(e.key)))) moved = true; }, KINDS = ['wheel', 'pointerdown', 'keydown'];
  for (const k of KINDS) o.root.addEventListener(k, gone, { capture: true, passive: true });
  voice.mouth = o.say;
  return {
    press, line, draw() { dress(); draw(false); }, away() { moved = true; },
    start() { dress(); if (!here()) return; moved = !!page.stays && voice.came !== text.key; voice.came = null; draw(true); },
    destroy() { dead = true; off(); if (voice.mouth === o.say) voice.mouth = null; if (voice.shown === text.key) voice.show(null); line.destroy(); for (const k of KINDS) o.root.removeEventListener(k, gone, { capture: true }); for (const [k, v] of Object.entries(marks || {})) if (CSS.highlights.get(k) === v) CSS.highlights.delete(k); },
  };
}
