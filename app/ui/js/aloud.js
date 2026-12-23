/* The one voice of the app (ui/aloud), and its place in the bar. */
import { makeHeard } from '../aloud/bar.js';
import { makeKeys } from '../aloud/keys.js';
import { makeVoice } from '../aloud/voice.js';
import { toast } from './pieces.js';
import { go } from './router.js';
import { store } from './store.js';

export const voice = makeVoice({ store, say: text => toast(text) });
makeKeys({ voice });
export const startHeard = () => makeHeard({ el: document.getElementById('heard'), voice, go });
