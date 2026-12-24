// The paragraph you write in, or all you have chosen: its lines are marked, and the page dims the others when you ask for it.
import { Decoration, EditorView, ViewPlugin } from '../vendor/codemirror/view.js';

const HERE = Decoration.line({ class: 'ed-here' });
const ends = (line) => !line.text.trim() || line.text.startsWith('\uE000');   // an empty line, or the name of a chapter
function mark(view) {
  const { doc, selection: { main } } = view.state; let a = doc.lineAt(main.from), b = main.empty ? a : doc.lineAt(main.to);
  if (!ends(a)) while (a.number > 1 && a.from > view.viewport.from) { const l = doc.line(a.number - 1); if (ends(l)) break; a = l; }
  if (!ends(b)) while (b.number < doc.lines && b.to < view.viewport.to) { const l = doc.line(b.number + 1); if (ends(l)) break; b = l; }
  const out = []; for (const { from, to } of view.visibleRanges) for (let at = Math.max(from, a.from); at <= Math.min(to, b.to);) { const l = doc.lineAt(at); out.push(HERE.range(l.from)); at = l.to + 1; }
  return Decoration.set(out, true);
}
export const lone = ViewPlugin.fromClass(class {
  constructor(view) { this.deco = mark(view); }
  update(u) { if (u.docChanged || u.selectionSet || u.viewportChanged) this.deco = mark(u.view); }
}, { provide: (plugin) => EditorView.decorations.of((view) => view.plugin(plugin)?.deco || Decoration.none) });
