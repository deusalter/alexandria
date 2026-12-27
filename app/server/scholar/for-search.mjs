// Your questions, with what stands under them, and your sources, as Search looks through them: each line and each source
// with little more than its words. Nothing is written.
import { isReworded, listProjects, listResearchNotes } from './notes.mjs';
import { listSourcesWithPicker } from './sources.mjs';

const words = (...all) => all.filter((x) => typeof x === 'string' && x.trim()).map((x) => x.trim());

/**
 * `{ lines: [{ id, kind, title, quoted, text: [words], quotes: [words of books], parentId, project: { id, title, manuscriptId }, agent }],
 * sources: [{ id, title, short, author, year, text, workId }] }`. `quoted`: the title is a passage and nobody's own words. `agent`: who wrote
 * the line, null when you did, or wrote it anew since.
 */
export async function listForSearch(archiveDir) {
  const lines = [], projects = [];
  for (const { id, title, manuscriptId } of await listProjects(archiveDir)) {
    const project = { id, title, manuscriptId };
    const notes = await listResearchNotes(archiveDir, id).catch(() => []);
    projects.push({ ...project, count: notes.length });
    for (const n of notes) {
      const title = n.title.trim(), quotes = words(...n.links.map((l) => l.quote));
      lines.push({ id: n.id, kind: n.kind, title: n.title, quoted: quotes.includes(title), text: words(n.body).filter((x) => x !== title), quotes: quotes.filter((x) => x !== title), parentId: n.parentId, project, agent: isReworded(n) ? null : n.proposedBy });
    }
  }
  const { sources, picker } = await listSourcesWithPicker(archiveDir);
  return {
    lines, projects,
    sources: picker.map(({ id, title, author, year, workId }, i) => {
      const s = sources[i];
      return { id, title: title || s['title-short'] || id, short: s['title-short'] || '', author, year, text: words(words(s['container-title'], s.publisher).join(', '), s.abstract, s.note), workId };
    }),
  };
}
