// Words of a manuscript that this browser still keeps after the Studio was left. They are sent as the Studio would send
// them, without it: a chapter that was changed somewhere else meanwhile is kept beside yours.
import { EditorSelection, EditorState } from '../vendor/codemirror/state.js';
import { history, historyField } from '../vendor/codemirror/commands.js';
import { openDraft, nameOfLock } from './draft.js';
import { manuscript } from './text.js';

// o: { api, local, onKept() }. Gives { how, both }: "sent", "no" (try again), "refused", "gone" (no such manuscript), or
// "open" (a Studio has it, here or in another window, and sends them itself); both: a chapter had been changed elsewhere.
export function sendLeft(id, o) {
  const locks = globalThis.navigator?.locks; if (!locks) return send(id, o);
  return locks.request(nameOfLock(id), { ifAvailable: true }, (lock) => lock ? send(id, o) : { how: 'open' });
}
async function send(id, o) {
  let st = null, draft, both = false;
  const step = (spec) => { const tr = st.update(spec); st = tr.state; draft.changed({ state: st, docChanged: tr.docChanged, changes: tr.changes }); };
  // What is kept is not written anew from here, only taken away once the archive has it.
  const local = { getItem: (k) => o.local.getItem(k), setItem() {}, removeItem: (k) => o.local.removeItem(k) };
  try { draft = await openDraft(id, { api: o.api, local, alone: true, apply: step, onKept: o.onKept, onOutside: () => { both = true; } }); } catch (e) { return { how: e.status === 404 ? 'gone' : 'no' }; }
  const u = draft.undo; st = EditorState.create({ doc: draft.doc, selection: u?.selection && EditorSelection.fromJSON(u.selection), extensions: [manuscript, history(), u ? historyField.init((s) => historyField.spec.fromJSON(u.history, s)) : []] });
  await draft.start(st); if (!await draft.save()) await draft.save(); const ok = await draft.save(), how = ok ? 'sent' : draft.refused ? 'refused' : 'no'; await draft.close(ok); return { how, both };
}
