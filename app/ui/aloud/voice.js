// The voice that reads aloud. It belongs to no page: it goes on while you write or walk about, and whoever shows the text
// asks it where it is. It speaks one sentence at a time, with the voices of this computer and never with one from the network.
//
// A text: { key, title, lang, href(place), get(place) → { text, skip, lang, verse?, title?: a pause comes after it, who?: said before it } | null,
//           next(place, d) → place | null, kept(place, at, went), ended?() }.  A place names one paragraph; only the text knows how.
import { languageOf, plain, sentenceFrom, sentences, tongueOf, voiceRank, voicesFor } from './words.js';

const SLOW = .5, FAST = 3, FAR = 200, REST = 650;   // so many paragraphs are passed over at most; a rest after a title

export function makeVoice({ synth = window.speechSynthesis, Say = window.SpeechSynthesisUtterance, store, say = () => {}, patience = 15000 }) {
  let text = null, place = null, para = null, list = [], n = 0, from = 0, word = null, saidSentence = null, on = false, turn = 0, shown = null, waiting = 0, moves = [], going = false, way = 1, mute = 0, short = false, went = false;   // went: it has said something since a page last showed the text; way: where you are going, past what has nothing to say; mute: what was passed over since something was said; short: it ended before the end
  const boundaryVoices = new Set(); let activeVoiceURI = null;
  const listeners = new Set(), tell = (what) => { for (const fn of [...listeners]) try { fn(what); } catch (e) { console.error(e); } };
  const wish = () => { const w = store.get('aloud', null) || {}; return { voices: w.voices && typeof w.voices === 'object' ? w.voices : {}, speed: Math.min(FAST, Math.max(SLOW, Number(w.speed) || 1)) }; };

  // ---- the voices ----
  let known = null;
  const all = () => { try { return synth?.getVoices() || []; } catch { return []; } };
  const ready = () => known ||= new Promise((done) => {
    if (!synth || !Say) return done(false); const own = () => voicesFor(all()).length > 0; if (own()) return done(true);
    const come = () => { if (!own()) return; synth.removeEventListener?.('voiceschanged', come); clearTimeout(late); done(true); }, late = setTimeout(() => { synth.removeEventListener?.('voiceschanged', come); known = null; done(false); }, 4000); synth.addEventListener?.('voiceschanged', come);
  });
  const tongue = () => para?.tongue ?? tongueOf('', text?.lang), voices = (lang = tongue()) => voicesFor(all(), lang);
  const chosen = (lang = tongue()) => {
    const l = voices(lang), w = wish().voices[lang || 'any'];
    return l.find((v) => v.voiceURI === w) || l.find((v) => v.default) || [...l].sort((a, b) => voiceRank(b) - voiceRank(a))[0] || null;
  };

  // The sentences that have something to say.
  const parts = (x, lang) => sentences(x.text, x.lang || lang).filter((s) => /[\p{L}\p{N}]/u.test(plain(x.text, s.start, s.end, x.skip, x.verse).say));
  // Said at the foot of the page that shows the text, beside Pause; anywhere else, where the app says things.
  const aside = (what) => (me.mouth && shown === text?.key ? me.mouth : say)(what);
  const keep = () => { if (place && list.length) text?.kept?.(place, from, went); };

  // ---- speaking ----
  function silence() { turn++; going = false; clearTimeout(waiting); try { synth.cancel(); } catch { /* nothing was said */ } }
  function speak() {
    silence(); const mine = turn, s = list[n]; if (!s || !on) return; const voice = chosen(); if (!voice) return void step(way, true);   // you wrote on in another language
    const begin = Math.max(s.start, Math.min(from, s.end)), it = plain(para.text, begin, s.end, para.skip, para.verse), who = para.who && begin === list[0].start ? para.who + '. ' : '', words = who + it.say, at = it.at; if (!/[\p{L}\p{N}]/u.test(it.say)) return void step(way, true); way = 1; const its = para.text;
    activeVoiceURI = voice.voiceURI || voice.name || '';
    saidSentence = { start: s.start, end: s.end, text: its.slice(s.start, s.end), sure: true };
    moves = []; const moved = (x, side) => moves.reduce((y, fn) => fn(y, side), x);   // what you wrote in the paragraph since this sentence began
    const u = new Say(words); u.voice = voice; u.lang = voice.lang; u.rate = wish().speed;
    // A computer that slept, or an engine that lost its thread, says nothing more: then it begins again at the same word.
    const begun = () => { clearTimeout(waiting); waiting = setTimeout(() => { if (mine === turn) speak(); }, patience + words.length * 200 / u.rate); };
    u.onstart = () => { if (mine === turn) begun(); };
    u.onboundary = (e) => {
      if (mine !== turn || (e.name && e.name !== 'word')) return; boundaryVoices.add(activeVoiceURI); begun(); if (shown !== text.key) went = true; const is = words.slice(e.charIndex, e.charIndex + (e.charLength || /^\S+/.exec(words.slice(e.charIndex))?.[0].length || 1)), core = /[\p{L}\p{N}](?:.*[\p{L}\p{N}])?/u.exec(is), i = e.charIndex - who.length + (core?.index || 0), long = (core?.[0] || is).length || 1; if (i < 0) return;   // the word, without the comma after it
      const a0 = at[Math.min(i, at.length - 1)], b0 = at[Math.min(i + long, at.length) - 1] + 1, a = moved(a0, 1), b = moved(b0, -1); if (word && word.start === a) return;
      word = { start: a, end: Math.max(a + 1, b), said: its.slice(a0, Math.max(a0 + 1, b0)) }; from = a; tell('word');
    };
    u.onend = () => {
      if (mine !== turn) return; clearTimeout(waiting); const more = moves.length && list[n]; let end = moved(s.end, -1); if (more && /[\p{L}\p{N}’']/u.test(para.text[end - 1] || '')) end += /^[\p{L}\p{N}’']*/u.exec(para.text.slice(Math.max(0, end)))[0].length;
      if (more && end >= more.start && /[\p{L}\p{N}]/u.test(para.text.slice(end, more.end))) { from = end; word = null; return speak(); }
      if (para.title && !list[n + 1]) waiting = setTimeout(() => { if (mine === turn) step(1, true); }, REST / u.rate); else step(1, true);   // two sentences have become one: the rest of it
    };
    u.onerror = (e) => { if (mine !== turn) return; if (/interrupted|canceled/.test(e.error)) { on = false; turn++; clearTimeout(waiting); tell('state'); } else trouble('The voice stopped.'); };
    spoken.current = u;   // held on to: some browsers forget an utterance nobody holds, and never say that it ended
    if (shown !== text.key) went = true; keep(); tell('sentence'); synth.speak(u); waiting = setTimeout(() => { if (mine === turn) trouble('The voice did not begin.'); }, 12000);
  }
  const spoken = { current: null };
  function trouble(what) { on = false; silence(); tell('state'); aside(what); }

  // The paragraph at a place, from an offset on. False when there is nothing more to say. One that no voice here can speak is
  // passed over; but when that is the language of the whole text, or a very long stretch, it ends there and says why.
  async function enter(where, at = 0, d = 1) {
    const mine = ++turn, its = text, own = tongueOf('', its.lang); mute = 0; short = false; for (let p = where; p; p = await its.next(p, d)) {
      const x = await its.get(p); if (mine !== turn || its !== text) return null; const l = x?.text ? parts(x, its.lang) : []; if (!l.length) { at = 0; continue; }
      x.tongue = tongueOf(x.text, x.lang || its.lang); if (!voicesFor(all(), x.tongue).length) { at = 0; if (d > 0 && ((x.tongue === own && !x.title) || ++mute > FAR)) { const name = x.tongue !== 'roman' && languageOf(x.tongue); short = true; aside(name ? `There is no ${name} voice on this computer.` : 'No voice on this computer can read this.'); return false; } continue; }
      place = p; para = x; list = l; const i = d < 0 ? l.length - 1 : sentenceFrom(l, at); if (i < 0) { at = 0; continue; } n = i; from = d < 0 ? l[i].start : Math.max(l[i].start, at); word = null; return true;
    }
    return mine === turn ? false : null;
  }
  async function step(d, itself = false) {
    if (!text) return; way = d; if (!itself) silence();
    if (list[n + d]) { n += d; from = list[n].start; word = null; return on ? speak() : (keep(), tell('sentence')); }
    const last = { place, para, list, n, from }; let more; going = true; try { more = await go(d); } catch (e) { return trouble(e.message); }
    if (more === null) return; going = false; if (more) return on ? speak() : (keep(), tell('sentence'));
    ({ place, para, list, n, from } = last); if (d > 0 && itself) { const its = text, all = !short; stop(); if (all) its.ended?.(); } else if (on) { way = 1; speak(); }   // the end of the book; or its beginning, once more
  }
  async function go(d) { const its = text, mine = ++turn, p = await its.next(place, d); if (mine !== turn || its !== text) return null; return p ? enter(p, 0, d) : false; }

  // ---- what you do ----
  /** Reads a text from a place on. */
  async function read(what, where, at = 0) {
    silence(); if (!await ready()) { say('There is no voice on this computer.'); return false; }
    text = what; on = true; went = false; way = 1; place = where; para = null; list = []; word = null; tell('state'); let yes; try { yes = await enter(where, at); } catch (e) { trouble(e.message); return false; }
    if (yes === null) return false; if (!yes) { if (mute && !short) aside('No voice on this computer can read this.'); stop(); return false; } speak(); return true;
  }
  /** The paragraph being read was changed. map(offset, side): where an offset is now. What is being said is said to its end. */
  function again(x, map) {
    if (!text || !place) return; moves.push(map); from = Math.max(0, map(from, 1)); if (word) word = { ...word, start: map(word.start, 1), end: map(word.end, -1) };
    para = { ...(x || { text: '' }) }; para.tongue = tongueOf(para.text, para.lang || text.lang); list = parts(para, text.lang); const i = sentenceFrom(list, from); n = i < 0 ? Math.max(0, list.length - 1) : i;
    if (saidSentence) {
      const a = map(saidSentence.start, 1), b = map(saidSentence.end, -1), needle = saidSentence.text;
      if (needle && a >= 0 && b >= a && para.text.slice(a, b) === needle) {
        saidSentence = { ...saidSentence, start: a, end: b, sure: true };
      } else {
        const first = needle ? para.text.indexOf(needle) : -1;
        const unique = first >= 0 && para.text.indexOf(needle, first + 1) < 0;
        saidSentence = unique ? { ...saidSentence, start: first, end: first + needle.length, sure: true } : { ...saidSentence, sure: false };
      }
    }
  }
  function pause() { if (!on) return; on = false; silence(); keep(); tell('state'); }
  function resume() { if (on || !text) return; on = true; if (going) return tell('state'); way = 1; tell('state'); if (list.length) speak(); else read(text, place, from); }
  function stop() { if (!text) return; on = false; silence(); keep(); text = para = place = word = saidSentence = null; list = []; tell('state'); }
  function set({ voice, lang = tongue(), ...change }) { const w = wish(); store.set('aloud', { ...w, ...change, ...(voice && { voices: { ...w.voices, [lang || 'any']: voice } }) }); tell('wish'); if (on && list.length) speak(); }

  window.addEventListener?.('pagehide', () => silence());
  const me = {
    mouth: null, ready, voices, chosen, wish, set, read, again, pause, resume, stop, SLOW, FAST, toggle: () => (on ? pause() : resume()), back: () => step(-1), on: () => step(1),
    hear(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    /** What is being read: null, or { text, place, on, sentence, saidSentence, word, worded, from }. */
    get now() { return text && { text, place, on, sentence: list[n] || null, saidSentence, word, worded: Boolean(word || (activeVoiceURI && boundaryVoices.has(activeVoiceURI))), from }; },
    /** Who shows it: the key of the text that is open. The bar says the rest. */
    get tongue() { return tongue(); }, came: null, get shown() { return shown; }, show(key) { if (shown === key) return; shown = key; if (key && key === text?.key) went = false; tell('shown'); },
  };
  return me;
}
