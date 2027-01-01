import { escapeXml } from './markdown-ast.mjs';

import { signedNote } from '../../ui/studio/word-note.js';

// Only a Word note with its corresponding signature and end mark goes back.
// Ordinary notes to self, including a neighbour left after a deletion, stay out.
export function wordComments(warnings) {
  const comments = [], starts = new Map(), tokens = new Map(), byKey = new Map();
  const warn = (message) => { if (!warnings.includes(message)) warnings.push(message); };
  function marker(key) {
    const tag = '\uE002' + tokens.size + '\uE003';
    tokens.set(tag, key);
    return tag;
  }
  function take(line, from, to) {
    const own = line.slice(from, to);
    const start = /^<!-- ax-word-start (\d+) -->$/.exec(own);
    if (start) {
      const open = { xml: '' };
      starts.set(start[1], open);
      return marker(open);
    }
    const after = line.slice(to);
    if (!after.startsWith('<!-- ax-word-end ')) return '';
    const signed = signedNote(own.slice(5, -4), after);
    if (!signed) {
      warn('A changed Word comment signature could not be read. Its note remains in the draft.');
      return '';
    }
    const id = comments.length, open = starts.get(signed.key);
    starts.delete(signed.key);
    if (open) open.xml = '<w:commentRangeStart w:id="' + id + '"/>';
    const note = { ...signed, id, open, parent: byKey.get(signed.parent) };
    byKey.set(signed.key, id);
    comments.push(note);
    return marker({ note, open });
  }
  const reference = id => `<w:r><w:commentReference w:id="${id}"/></w:r>`;
  function runs(text, style, render) {
    if (!text.includes('\uE002')) return render(text, style);
    return text.split(/(\uE002\d+\uE003)/).map(part => {
      const item = tokens.get(part);
      if (!item) return part ? render(part, style) : '';
      if (!item.note) { if (!item.xml) return ''; item.seen = true; return item.xml; }
      const { id } = item.note;
      item.note.seen = true;
      return (item.open?.seen ? `<w:commentRangeEnd w:id="${id}"/>` : '') + reference(id);
    }).join('');
  }
  function finish(body) {
    for (const note of comments) if (!note.seen) {
      if (note.open?.seen) {
        const at = body.findIndex(p => p.includes(note.open.xml));
        if (at >= 0) body[at] = body[at].replace(note.open.xml, '');
      }
      body.push('<w:p>' + reference(note.id) + '</w:p>');
      warn('A Word comment could not be placed at its words. It is at the end of the document.');
    }
  }
  const paraId = id => (id + 1).toString(16).padStart(8, '0').toUpperCase();
  function extended() {
    return comments.map(c => '<w15:commentEx w15:paraId="' + paraId(c.id) + '"' +
      (c.parent != null ? ' w15:paraIdParent="' + paraId(c.parent) + '"' : '') + ' w15:done="0"/>').join('');
  }
  const replies = () => comments.some(c => c.parent != null);
  function xml() {
    const threaded = replies();
    return comments.map(({ id, author, date, text }) => {
      const paragraphs = text.split('\n\n').map((para, i, all) => {
        const runsXml = para.split('\n').map((line, j) => (j ? '<w:br/>' : '') + `<w:t xml:space="preserve">${escapeXml(line)}</w:t>`).join('');
        return `<w:p${threaded && i === all.length - 1 ? ' w14:paraId="' + paraId(id) + '"' : ''}><w:r>${runsXml}</w:r></w:p>`;
      }).join('');
      return `<w:comment w:id="${id}" w:author="${escapeXml(author)}"${date ? ' w:date="' + date + '"' : ''}>${paragraphs}</w:comment>`;
    }).join('');
  }
  return { take, runs, finish, xml, extended, get threaded() { return replies(); }, get any() { return comments.length > 0; } };
}
