// Your questions, with what stands under them, and your sources, as Search looks through them: each line and each source
// with little more than its words. Nothing is written.
import { listProjects, listResearchNotes } from './notes.mjs';
import { listSourcesWithPicker } from './sources.mjs';

const words = (...all) => all.filter((x) => typeof x === 'string' && x.trim()).map((x) => x.trim());

/** `{ lines: [{ id, kind, title, text: [words], parentId, project: { id, title, manuscriptId }, agent }], sources: [{ id, title, author, year, text, workId }] }` */
export async function listForSearch(archiveDir) {
  const lines = [];
  for (const { id, title, manuscriptId } of await listProjects(archiveDir)) {
    const project = { id, title, manuscriptId };
    for (const n of await listResearchNotes(archiveDir, id).catch(() => [])) {
      lines.push({ id: n.id, kind: n.kind, title: n.title, text: words(n.body, ...n.links.map((l) => l.quote)).filter((x) => x !== n.title.trim()), parentId: n.parentId, project, agent: n.proposedBy });
    }
  }
  const { sources, picker } = await listSourcesWithPicker(archiveDir);
  return {
    lines,
    sources: picker.map(({ id, title, author, year, workId }, i) => {
      const s = sources[i];
      return { id, title: title || s['title-short'] || id, author, year, text: words(words(s['container-title'], s.publisher).join(', '), s.abstract, s.note), workId };
    }),
  };
}
