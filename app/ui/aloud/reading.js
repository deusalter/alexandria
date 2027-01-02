// The voice on an open page: Listen at the foot, the sentence that keeps its ink while the rest of the page steps back,
// and the page that follows.
import { keyed } from '../js/commands.js';
import { h } from '../js/dom.js';
import { calledBy, tongueOf } from './words.js';

const FADE = 240, SPEEDS = [.5, .6, .7, .8, .9, 1, 1.1, 1.2, 1.3, 1.5, 1.75, 2, 2.5, 3];

// Kept at module scope so a pending voice.ready() promise never retains a destroyed page's closure context.
function waitVoiceReady(voice, box) {
  voice.ready().then((yes) => {
    if (!box.dead && box.listen) {
      box.listen.hidden = !yes;
      box.onFoot?.();
    }
  });
}

// o: { voice, text, say(what): at the foot, key: 'L', root, near, page, onVoice(): the voice or the speed is another one }
// page: { show(now) → { said, word, seen, yours, first } | null: ranges on the page, whether the word is in sight, whether you are writing there,
//           and the paragraph whose first letter is being said;
//         follow(now): brings it there; begin(): reads from where you are, or on from where it stopped;
//         free?(): you want to be taken along; stays?: when you come back to it, it is where you left it and not where the voice is }
export function makeReading(o) {
  const { voice, text, page, near, root } = o, marks = typeof Highlight === 'function' ? { aloud: new Highlight(), 'aloud-out': new Highlight(), 'aloud-word': new Highlight() } : null;
  if (marks) { marks['aloud-word'].priority = 2; marks.aloud.priority = 1; for (const [k, v] of Object.entries(marks)) CSS.highlights.set(k, v); }
  const act = (name, key, fn) => h('button', { type: 'button', ...(key ? keyed(key, name) : { title: name }), onclick: fn }, name);
  const listen = act('Listen', o.key, () => press()), pause = act('Pause', o.key, () => press());
  const slower = act('Slower', '', () => pace(-1)), faster = act('Faster', '', () => pace(1));
  const stopBtn = h('button', { type: 'button', class: 'aloud-act aloud-stop', title: o.stopKey ? `Stop reading aloud (${o.stopKey})` : 'Stop reading aloud', 'aria-label': 'Stop reading aloud', onclick: () => stop() }, '×');
  pause.classList.add('aloud-act'); slower.classList.add('aloud-act'); faster.classList.add('aloud-act');
  const kept = o.keep ? [...near.children] : [], usual = [...near.children, listen], mine = [...kept, pause, slower, faster, stopBtn];
  listen.hidden = true; listen.classList.add('listen'); near.append(listen);
  let dead = false, held = false, moved = false, bringing = false, shown = null, going = 0, lang = null, stirred = -1e4, lost = false; const free = () => { moved = lost = false; stirred = -1e4; page.free?.(); };
  const readyBox = { dead: false, listen, onFoot: o.onFoot };
  waitVoiceReady(voice, readyBox);
  const here = () => (voice.now?.text.key === text.key ? voice.now : null);

  // ---- the light ----
  const block = (range) => { const n = range?.startContainer; return (n?.nodeType === 1 ? n : n?.parentElement)?.closest('.blk, .text-head, .cm-content'); };
  const still = matchMedia('(prefers-reduced-motion: reduce)'); let fades = [];
  const over = (el, how) => { const f = el?.animate?.(how, { duration: FADE, easing: 'ease-out' }); fades = fades.filter((x) => x.playState === 'running'); if (f) fades.push(f); };
  const COMES = { '--lit': ['var(--ink-soft)', 'var(--ink)'], '--glow': ['transparent', 'var(--lamplight, transparent)'] }, GOES = { '--out': ['var(--ink)', 'var(--ink-soft)'] };
  // A paragraph is set anew when you mark something in it, or a typeface finishes loading: the light goes to the new one.
  const anew = new MutationObserver(() => { if (shown?.range.collapsed) draw(false); });
  let watchingFonts = false;
  const onFonts = () => { if (!dead && shown) draw(false); };
  function light(is, key) {
    const was = shown, el = block(is.said), again = was?.key === key; marks?.aloud.clear(); marks?.['aloud-word'].clear(); marks?.aloud.add(is.said); if (is.word) marks?.['aloud-word'].add(is.word);
    if (was?.first && was.first !== is.first) was.first.classList.remove('said-first'); is.first?.classList.add('said-first'); shown = { key, range: is.said, el, first: is.first };
    if (!watchingFonts && document.fonts) { watchingFonts = true; document.fonts.addEventListener('loadingdone', onFonts); }
    if (again) return;
    root.classList.add('hearing', 'lamp'); anew.observe(root, { childList: true, subtree: true }); clearTimeout(going); marks?.['aloud-out'].clear(); if (still.matches || !was) return;
    marks?.['aloud-out'].add(was.range); going = setTimeout(() => marks?.['aloud-out'].clear(), FADE); if (was.el === el) over(el, { ...COMES, ...GOES }); else { over(el, COMES); over(was.el, GOES); }
  }
  function dark() {
    if (watchingFonts) { watchingFonts = false; document.fonts?.removeEventListener('loadingdone', onFonts); }
    marks?.['aloud-word'].clear(); if (!shown) return; const { range, first } = shown; shown = null; first?.classList.remove('said-first'); for (const f of fades) f.cancel(); fades = []; /* one that has only just come does not go again */ for (const m of Object.values(marks || {})) m.clear(); clearTimeout(going); anew.disconnect();
    root.classList.remove('lamp'); marks?.['aloud-out'].add(range); going = setTimeout(() => { marks?.['aloud-out'].clear(); root.classList.remove('hearing'); }, FADE);
  }

  // The page goes with the voice, unless you have gone somewhere else on it yourself.
  async function draw(put) {
    const now = here(); if (dead || !now?.on || !now.place || !now.sentence) return dark(); const is = page.show(now);
    if (is?.seen && (lost || performance.now() - stirred > 500)) moved = lost = false; else if (moved && !is?.seen) lost = true;
    if (is?.said && !is.yours && (!moved || is.seen)) light(is, JSON.stringify([now.place, now.sentence.start]));
    else { dark(); if (is?.yours) { if (is.word) marks?.['aloud-word'].add(is.word); else if (!now.worded && is.said) marks?.['aloud-word'].add(is.said); } }   // while you write the page keeps its ink; a voice with no word marks keeps the sentence marked instead
    if (is?.seen || !put || moved || bringing) return;
    bringing = true; try { await page.follow(now); } catch { /* the voice goes on; the page stays */ } finally { bringing = false; } draw(false);
  }

  // ---- the foot ----
  function dress() {
    const yes = !!here()?.on; voice.show(text.key); if (yes === held) return; const focus = document.activeElement, inNear = near.contains(focus); held = yes;
    near.classList.toggle('is-aloud', yes);
    near.replaceChildren(...(yes ? mine : usual));
    if (inNear) (focus?.isConnected && near.contains(focus) ? focus : (yes ? pause : listen)).focus({ preventScroll: true });
    o.onFoot?.();
  }
  function pace(d) { const now = voice.wish().speed, to = d > 0 ? SPEEDS.find((x) => x > now + .01) : SPEEDS.findLast((x) => x < now - .01); if (to) voice.set({ speed: to }); o.say(`${to || now}×`); }
  const off = voice.hear((what) => { if (dead) return; if (what === 'state') dress(); if (what === 'wish' || lang !== spoken()) { lang = spoken(); o.onVoice?.(); } if (['word', 'sentence', 'state'].includes(what)) draw(what !== 'state'); });
  function press() { free(); if (here()?.on) voice.pause(); else page.begin(); }
  async function stop() {
    const last = here();
    if (!last) return false;
    const snap = last.place ? { place: last.place, sentence: last.sentence, word: last.word, from: last.from } : null;
    const inNear = near.contains(document.activeElement);
    voice.stop();
    if (snap?.place) {
      free();
      if (!page.show(snap)?.seen) {
        try { await page.follow(snap); } catch { /* stay where we are */ }
      }
    }
    if (inNear) listen.focus({ preventScroll: true });
    return true;
  }
  const gone = (e) => { if (!near.parentElement.contains(e.target) && !e.target.closest?.('.type-line') && !(e.type === 'keydown' && (e.altKey || /^(l|shift|control|alt|meta|tab|escape)$/i.test(e.key)))) { moved = true; if (e.type === 'wheel') stirred = performance.now(); } }, KINDS = ['wheel', 'pointerdown', 'keydown'];
  const rolls = () => { if (moved && !bringing) stirred = performance.now(); };   // on your way, the words are still in sight for a while: that is not coming back to them. Once they were out of sight (lost), it is
  for (const k of KINDS) root.addEventListener(k, gone, { capture: true, passive: true }); root.addEventListener('scroll', rolls, { capture: true, passive: true });
  voice.mouth = o.say;

  // The language it is reading, or would begin with.
  function spoken() { return here()?.on ? voice.tongue : tongueOf('', text.lang); }
  /** Which voice, for the line where the type is set. Nothing when there is no choice. */
  function choice() {
    const lang = spoken(), l = voice.voices(lang), i = l.indexOf(voice.chosen(lang)); if (l.length < 2) return [];
    const names = l.map((x) => calledBy(x.name)), name = names.indexOf(names[i]) === names.lastIndexOf(names[i]) ? names[i] : `${names[i]}, ${l[i].lang}`, to = (d) => voice.set({ voice: l[(i + d + l.length) % l.length].voiceURI, lang });
    const turn = (d, sign) => h('button', { type: 'button', tabindex: '-1', 'aria-hidden': 'true', onclick: () => to(d) }, sign);
    return [h('div', { class: 'dial voice', role: 'spinbutton', tabindex: '0', 'data-k': 'voice', 'aria-label': 'Voice', 'aria-valuemin': 1, 'aria-valuemax': l.length, 'aria-valuenow': i + 1, 'aria-valuetext': name, onkeydown: (e) => { const d = { ArrowUp: -1, ArrowLeft: -1, ArrowDown: 1, ArrowRight: 1 }[e.key]; if (d) { e.preventDefault(); e.stopPropagation(); to(d); } } },
      h('span', { class: 'dial-n' }, 'Voice'), turn(-1, '‹'), h('span', { class: 'dial-v', title: l[i].name }, name), turn(1, '›'))];
  }
  return {
    get active() { return !!here()?.on; },
    press, stop, choice, draw() { dress(); draw(false); }, away() { moved = true; },
    start() { dress(); if (!here()) return; moved = !!page.stays && voice.came !== text.key; voice.came = null; draw(true); },
    destroy() { dead = true; readyBox.dead = true; readyBox.listen = null; readyBox.onFoot = null; off(); dark(); if (watchingFonts) { watchingFonts = false; document.fonts?.removeEventListener('loadingdone', onFonts); } near.classList.remove('is-aloud'); clearTimeout(going); anew.disconnect(); if (voice.mouth === o.say) voice.mouth = null; if (voice.shown === text.key) voice.show(null); for (const k of KINDS) root.removeEventListener(k, gone, { capture: true }); root.removeEventListener('scroll', rolls, { capture: true }); for (const [k, v] of Object.entries(marks || {})) if (CSS.highlights.get(k) === v) CSS.highlights.delete(k); },
  };
}
