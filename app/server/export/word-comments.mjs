import { escapeXml } from './markdown-ast.mjs';

// A margin note stays on one line in the chapter. Keep the signature visible,
// and keep the two anchors separate so the text between them can be edited.
const safe = (s) => s.replace(/&(?=#\d+;)|<(?=!--)|(?<=--)>|[\r\n\t|]/g, c => '&#' + c.charCodeAt(0) + ';');
const read = (s) => s.replace(/&#(38|60|62|13|10|9|124|8629);/g, (_, n) => String.fromCharCode(+n));
const dateOf = s => /^\d{4}-\d\d-\d\dT[\d:.+-]+Z?$/.test(s) ? s : '';
const signature = (author, date) => ['Word', author, date.slice(0, 10)].filter(Boolean).join(' · ') + ' — ';

export function wordNote(id, name, when, text) {
  const author = safe(name), date = dateOf(when);
  const content = safe(text).replaceAll('↵', '&#8629;').replaceAll('&#10;', ' ↵ ');
  return {
    start: `<!-- ax-word-start ${id} -->`,
    end: `<!-- ${signature(author, date)}${content} --><!-- ax-word-end ${id} ${date || '-'} ${encodeURIComponent(author)} -->`,
  };
}

// Only a Word note with its corresponding signature and end mark goes back.
// Ordinary notes to self, including a neighbour left after a deletion, stay out.
export function wordComments(warnings) {
  const comments = [], starts = new Map(), tokens = new Map();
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
    const end = /^<!-- ax-word-end (\d+) (\S+) (\S*) -->/.exec(line.slice(to));
    if (!end) return '';
    if (!own.startsWith('<!-- Word')) {
      warn('A changed Word comment could not be identified. Its note remains in the draft.');
      return '';
    }
    let author;
    try { author = decodeURIComponent(end[3]); } catch { return ''; }
    const date = dateOf(end[2]), prefix = '<!-- ' + signature(author, date);
    if (!own.startsWith(prefix)) {
      warn('A changed Word comment signature could not be read. Its note remains in the draft.');
      return '';
    }
    const id = comments.length, open = starts.get(end[1]);
    starts.delete(end[1]);
    if (open) open.xml = `<w:commentRangeStart w:id="${id}"/>`;
    const note = { author: read(author), date, text: read(own.slice(prefix.length, -4).replaceAll(' ↵ ', '\n')), id };
    comments.push(note);
    return marker({ note, open });
  }
  const reference = id => `<w:r><w:commentReference w:id="${id}"/></w:r>`;
  function runs(text, style, render) {
    if (!text.includes('\uE002')) return render(text, style);
    return text.split(/(\uE002\d+\uE003)/).map(part => {
      const item = tokens.get(part);
      if (!item) return part ? render(part, style) : '';
      if (!item.note) { item.seen = true; return item.xml; }
      const { id } = item.note;
      item.note.seen = true;
      return (item.open?.seen ? `<w:commentRangeEnd w:id="${id}"/>` : '') + reference(id);
    }).join('');
  }
  function finish(body) {
    for (const note of comments) if (!note.seen) {
      body.push('<w:p>' + reference(note.id) + '</w:p>');
      warn('A Word comment could not be placed at its words. It is at the end of the document.');
    }
  }
  function xml() {
    return comments.map(({ id, author, date, text }) => {
      const paragraphs = text.split('\n').map(line => `<w:p><w:r><w:t xml:space="preserve">${escapeXml(line)}</w:t></w:r></w:p>`).join('');
      return `<w:comment w:id="${id}" w:author="${escapeXml(author)}"${date ? ' w:date="' + date + '"' : ''}>${paragraphs}</w:comment>`;
    }).join('');
  }
  return { take, runs, finish, xml, get any() { return comments.length > 0; } };
}
