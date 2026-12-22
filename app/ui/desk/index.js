// What a scholar needs at the desk, brought to the Studio as one object: citing as you write, the works at the end, and
// the sources beside the page.
import { makeCiting, nameOfStyle } from './citing.js';
import { makePictures } from './pictures.js';
import { makeQuoting } from './quoting.js';
import { makeSources } from './sources.js';

const DEFAULT = 'chicago-note-bibliography';

// room: { id, A, api, go, root, essay, view(), meta(), patch(what), say(text, act), printed(), width(), closed(from) }
export function makeDesk(room) {
  let style = null; const { api } = room;
  const now = () => style ?? (room.meta().style || DEFAULT);
  const restyle = (id) => { style = id; citing.ask(0); room.patch({ style: id }).catch(() => room.say('The style could not be kept.')); };
  const citing = makeCiting({ ...room, style: now, setStyle: restyle, openBook: (workId, end) => { if (!quoting.after(end)) room.readAt(workId); }, mend: (key) => room.open('sources', key), onPrinted: () => { room.printed(); sources.draw(); } });
  const quoting = makeQuoting({ ...room, taken: () => citing.again() });
  const pictures = makePictures(room);
  const sources = makeSources({
    host: room.root, A: room.A, api, width: room.width, say: room.say, onClose: room.closed,
    style: now, styles: () => citing.styles.map((s) => ({ id: s.id, name: nameOfStyle(s) })), restyle, restyled: async (id) => { await citing.learnStyles(); restyle(id); },
    works: () => citing.works, missing: () => citing.missing, uses: citing.uses, see: (c) => room.see(c.from), cite: citing.put, read: (workId) => room.readAt(workId), changed: citing.again,
  });
  // What a citation prints as: printed(pos), and all those that print as notes.
  const printed = Object.assign((pos) => citing.at(pos), { notes: citing.notes, all: citing.all });
  return {
    extensions: [pictures.extensions, citing.extensions, quoting.extensions], pictures, start() { citing.start(); quoting.start(); }, quote: quoting.take, sources, printed, press: (pos) => { const c = citing.at(pos); if (c) citing.enter(c); },
    get open() { return citing.open || quoting.open; }, destroy() { pictures.destroy(); sources.destroy(); citing.destroy(); quoting.destroy(); },
  };
}
