// Words of a manuscript that this browser still keeps after the Studio was left. They are sent as the Studio would send
// them, without it: a chapter that was changed somewhere else meanwhile is kept beside yours.
import { EditorSelection, EditorState } from '../vendor/codemirror/state.js';
import { history, historyField } from '../vendor/codemirror/commands.js';
import { openDraft } from './draft.js';
import { alone, manuscriptOf } from './records.js';
import { manuscript } from './text.js';

// record: the name they are kept under. o: { api, local, onKept() }. Gives { how, both }: "sent", "no" (try again),
// "refused", "gone" (no such manuscript), or "open" (the Studio that keeps them has it open, here or in another window,
// and sends them itself); both: a chapter had been changed elsewhere.
export const sendLeft = async (record, o) => await alone(record, () => sendRecord(record, o)) || { how: 'open' };
export async function sendRecord(record, o) {
  let st = null, draft, both = false;
  const step = (spec) => { const tr = st.update(spec); st = tr.state; draft.changed({ state: st, docChanged: tr.docChanged, changes: tr.changes }); };
  // What is kept is not written anew from here, only taken away once the archive has it.
  const local = { getItem: (k) => o.local.getItem(k), setItem() {}, removeItem: (k) => o.local.removeItem(k) };
  try { draft = await openDraft(manuscriptOf(record), { api: o.api, local, record, apply: step, onKept: o.onKept, onOutside: () => { both = true; } }); } catch (e) { return { how: e.status === 404 ? 'gone' : 'no' }; }
  const u = draft.undo; st = EditorState.create({ doc: draft.doc, selection: u?.selection && EditorSelection.fromJSON(u.selection), extensions: [manuscript, history(), u ? historyField.init((s) => historyField.spec.fromJSON(u.history, s)) : []] });
  await draft.start(st); const ok = await draft.save(), how = ok ? 'sent' : draft.refused || draft.lost.length ? 'refused' : 'no'; await draft.close(ok); return { how, both };
}
