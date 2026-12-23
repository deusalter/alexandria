// The play key of a headset or a keyboard, and the place where the computer shows what is playing: they are for the voice as
// long as something is being read. The computer gives them only to a page that plays something, and does not count its own
// voices; so a file without any sound (still.wav) goes along. It rests when the voice does, and is let go when it stops.
export function makeKeys({ voice, media = navigator.mediaSession, Sound = window.Audio }) {
  if (!media || !Sound) return; const does = { play: () => voice.resume(), pause: () => voice.pause(), stop: () => voice.stop(), previoustrack: () => voice.back(), nexttrack: () => voice.on() }; let still = null, title = null;
  const hand = (yes) => { for (const [key, fn] of Object.entries(does)) try { media.setActionHandler(key, yes ? fn : null); } catch { /* a key this browser does not know */ } };
  function draw() {
    const now = voice.now;
    if (!now) { if (!still) return; still.pause(); still.removeAttribute('src'); still.load(); still = title = null; hand(false); media.metadata = null; media.playbackState = 'none'; return; }
    if (!still) { still = new Sound(new URL('./still.wav', import.meta.url).href); still.loop = true; hand(true); }
    if (title !== now.text.title && window.MediaMetadata) media.metadata = new MediaMetadata({ title: title = now.text.title });
    if (now.on) still.play()?.catch(() => { /* then only the keys of the app */ }); else still.pause(); media.playbackState = now.on ? 'playing' : 'paused';
  }
  voice.hear((what) => { if (what === 'state') draw(); }); draw();
}
