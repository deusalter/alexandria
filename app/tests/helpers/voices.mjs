// Stands in for the voices of the computer: says nothing, but tells where it is, word after word (mute: it does not tell). For addInitScript.
export function voices({ pace = 25, none = false, mute = false, french = 'hortense' } = {}) {
  return { content: `(() => {
    const own = ${none ? '[]' : `[{ name: 'Microsoft David - English (United States)', voiceURI: 'david', lang: 'en-US', localService: true, default: true }, { name: 'Microsoft Zira - English (United States)', voiceURI: 'zira', lang: 'en-US', localService: true, default: false }, { name: 'Hortense', voiceURI: '${french}', lang: 'fr-FR', localService: ${french !== 'cloud'}, default: false }, { name: 'Google UK English Female', voiceURI: 'cloud', lang: 'en-GB', localService: false, default: false }]`};
    let now = null; const said = window.__said = []; window.__pace = ${pace}; window.__hold = false; window.__held = false; // held: told to hold, it has stopped, and stays at its word
    const synth = { getVoices: () => own, addEventListener() {}, removeEventListener() {},
      speak(u) { window.__held = false; const mine = now = { u }; said.push({ text: u.text, voice: u.voice.voiceURI, rate: u.rate }); const words = [...u.text.matchAll(/\\S+/g)]; let i = -1; const next = () => { if (now !== mine) return; window.__held = window.__hold && i >= 1; if (window.__held) return void setTimeout(next, 20); if (i < 0) u.onstart?.({}); i++; if (i >= words.length) { now = null; return u.onend?.({}); } if (!${mute}) u.onboundary?.({ name: 'word', charIndex: words[i].index, charLength: words[i][0].length }); setTimeout(next, window.__pace); }; setTimeout(next, window.__pace); },
      cancel() { const was = now; now = null; if (was) setTimeout(() => was.u.onerror?.({ error: 'interrupted' }), 0); }, pause() {}, resume() {} };
    Object.defineProperty(window, 'speechSynthesis', { value: synth, configurable: true }); window.SpeechSynthesisUtterance = function (text) { this.text = text; };
  })();` };
}
