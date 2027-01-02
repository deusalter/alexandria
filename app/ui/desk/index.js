// What stands at the desk, brought to the Studio as one object: citing as you write, the works at the end, the sources
// beside the page, and what an agent would change.
import { makeCiting, nameOfStyle } from './citing.js';
import { nearbyNote } from '../js/nearby-note.js';
import { makeNear } from './near.js';
import * as yes from '../js/while-writing.js';
import { makePictures } from './pictures.js';
import { makeQuoting } from './quoting.js';
import { onFiles } from '../js/bus.js';
import { makeSources } from './sources.js';
import { makeSuggesting } from './suggesting.js';
import { makeAsked } from '../team/asked.js';

const DEFAULT = 'chicago-note-bibliography';

// room: { id, A, api, go, root, essay, view(), meta(), patch(what), say(text, act), printed(), width(), closed(from, what), and what suggesting.js asks for }
export function makeDesk(room) {
  let style = null; const { api } = room;
  const now = () => style ?? (room.meta().style || DEFAULT);
  const restyle = (id) => { style = id; room.store?.set?.('citation.style', id); citing.ask(0); room.patch({ style: id }).catch(() => room.say('The style could not be kept.')); };
  const citing = makeCiting({ ...room, style: now, setStyle: restyle, openBook: (workId, end, opts) => { if (!quoting.after(end, opts)) room.readAt(workId, null, opts); }, mend: (key) => room.open('sources', key), onPrinted: () => { room.printed(); near.again(); sources.draw(); } });
  const quoting = makeQuoting({ ...room, taken: () => citing.again() });
  const pictures = makePictures(room);
  const sources = makeSources({
    host: room.root, A: room.A, api, store: room.store, width: room.width, say: room.say, onClose: (from, opts) => room.closed(from, 'sources', opts),
    style: now, styles: () => citing.styles.map((s) => ({ id: s.id, name: nameOfStyle(s) })), restyle, restyled: async (id) => { await citing.learnStyles(); restyle(id); },
    works: () => citing.works, missing: () => citing.missing, uses: citing.uses, see: (c) => room.see(c.from), cite: citing.put, read: (workId, opts) => room.readAt(workId, null, opts), arrived: room.arrived, changed: citing.again,
  });
  // A source changed elsewhere prints as it is now, also while the list of them is shut.
  const heard = onFiles('research', () => { citing.learnStyles(); citing.again().catch(() => {}); sources.follow(); });
  const suggesting = makeSuggesting({ ...room, settled: () => asked.load() }), asked = makeAsked({ ...room, waiting: suggesting.start });
  const popped = () => citing.open || quoting.open || suggesting.strip.open, near = makeNear({ ...room, nearbyNote, yes, quote: quoting.take, busy: popped });
  // What a citation prints as: printed(pos), and all those that print as notes.
  const printed = Object.assign((pos) => citing.at(pos), { notes: citing.notes, all: citing.all });
  return {
    extensions: [citing.extensions, pictures.extensions, quoting.extensions, suggesting.extensions, asked.extensions, near.extensions], start(seed = null) { citing.start(); quoting.start(); suggesting.start(seed?.suggestions || null); asked.start(seed?.asked || null); }, quote: quoting.take, sources, style: now, suggest: suggesting.strip, suggestReady: suggesting.ready, suggestFocus: suggesting.focusId, hushSuggestion: suggesting.hush, get citingOpen() { return citing.open || quoting.open; }, asked, pictures, near: { open: near.open, holds: near.holds, retune: near.retune, again: near.again, hush: (target) => !popped() && near.hush(target) }, printed, press: (pos) => { const c = citing.at(pos); if (c) citing.enter(c); }, seat: citing.seat,
    get open() { return popped() || near.whole; }, destroy() { heard(); near.destroy(); pictures.destroy(); sources.destroy(); citing.destroy(); quoting.destroy(); suggesting.destroy(); asked.destroy(); },
  };
}
