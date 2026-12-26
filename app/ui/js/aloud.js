/* The one voice of the app (ui/aloud), and its place in the bar. */
import { makeHeard } from '../aloud/bar.js';
import { makeVoice } from '../aloud/voice.js';
import { toast } from './pieces.js';
import { go } from './router.js';
import { store } from './store.js';

export const voice = makeVoice({ store, say: text => toast(text) });
const keys = voice.hear(what => { if (what === 'state') { keys(); import('../aloud/keys.js').then(m => m.makeKeys({ voice })).catch(() => { /* then only the keys of the app */ }); } }); // from the first time something is read
// Nothing is heard before a page that reads aloud has been opened, so the bar's part comes with it.
makeHeard({ el: document.getElementById('heard'), voice, go });
