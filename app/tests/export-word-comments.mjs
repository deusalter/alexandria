import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import AdmZip from 'adm-zip';
import { parseDraftBuffer, previewDraftBuffer } from '../server/export/draft-import.mjs';
import { exportManuscriptDocx } from '../server/export/docx.mjs';
import { exportManuscriptMarkdown } from '../server/export/markdown.mjs';
import { p, says, word } from './helpers/word-draft.mjs';

const stamp = '2021-05-17T14:39:00Z';
const ref = id => `<w:r><w:commentReference w:id="${id}"/></w:r>`;
const comment = (id, body) => `<w:comment w:id="${id}" w:author="An Editor" w:date="${stamp}">${body}</w:comment>`;
const draft = (body, comments) => word(body, {}, {
  'word/comments.xml': `<w:comments xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">${comments}</w:comments>`,
});
const read = async buf => parseDraftBuffer(buf, 'shore.docx');
const body = p(says('The ') + '<w:commentRangeStart w:id="0"/>' + says('grey sea') + '<w:commentRangeEnd w:id="0"/>' + ref(0) + says(' was still.') + ref(7));
const notes = comment(0, p(says('Check the tide &amp; wind.')) + p(says('At dusk?'))) + comment(7, p(says('A point.')));
const imported = await read(draft(body, notes));
const words = imported.chapters[0].text;
assert.match(words, /grey sea.*An Editor.*2021-05-17.*Check the tide & wind.*At dusk\?.* was still\..*A point\./);
assert.equal(words.replace(/<!--.*?-->/g, ''), 'The grey sea was still.');
assert.doesNotMatch(imported.warnings.join(' '), /not imported|could not/);
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'comments-')), id = 'ms-shore', at = path.join(dir, 'manuscripts', id);
try {
  fs.mkdirSync(at, { recursive: true });
  fs.writeFileSync(path.join(at, 'manuscript.json'), JSON.stringify({ id, title: 'Shore', kind: 'novel', chapters: [{ n: 1, title: 'Water', file: '01.md' }] }));
  const write = text => fs.writeFileSync(path.join(at, '01.md'), text);
  write(words.replace('At dusk?', 'At noon?') + '<!-- Keep this to myself. -->');
  const { buffer } = await exportManuscriptDocx(dir, id);
  const out = new AdmZip(buffer), xml = out.readAsText('word/document.xml'), comments = out.readAsText('word/comments.xml');
  assert.match(xml, /<w:commentRangeStart w:id="(\d+)"\/>[^]*?grey sea[^]*?<w:commentRangeEnd w:id="\1"\/>[^]*?<w:commentReference w:id="\1"\/>[^]*?was still/);
  assert.match(comments, /w:author="An Editor"/);
  assert.ok(comments.includes(stamp));
  assert.match(comments, /Check the tide &amp; wind\.[^]*?<w:p>[^]*?At noon\?/);
  assert.equal((comments.match(/<w:comment /g) || []).length, 2);
  assert.match(out.readAsText('[Content_Types].xml'), /comments\+xml/);
  assert.match(out.readAsText('word/_rels/document.xml.rels'), /relationships\/comments"/);
  assert.doesNotMatch(xml + comments, /Keep this to myself|ax-word/);
  assert.doesNotMatch(xml, /Check the tide/);
  assert.doesNotMatch((await exportManuscriptMarkdown(dir, id)).buffer.toString(), /Check the tide|ax-word|Keep this to myself/);
  assert.doesNotMatch((await exportManuscriptMarkdown(dir, id, { preserveQuoteMarkers: true })).buffer.toString(), /An Editor|ax-word/);
  const again = (await read(buffer)).chapters[0].text;
  assert.equal(again.match(/At noon\?/g)?.length, 1);
  assert.match(again, /A point\./);
  const threaded = word(body, {}, {
    'word/comments.xml': '<w:comments xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:w14="http://schemas.microsoft.com/office/word/2010/wordml">' +
      comment(0, p(says('First.')).replace('<w:p>', '<w:p w14:paraId="00000001">')) + comment(1, p(says('Second.')).replace('<w:p>', '<w:p w14:paraId="00000002">')) + '</w:comments>',
    'word/commentsExtended.xml': '<w15:commentsEx xmlns:w15="http://schemas.microsoft.com/office/word/2012/wordml"><w15:commentEx w15:paraId="00000002" w15:paraIdParent="00000001"/></w15:commentsEx>',
  });
  const thread = (await read(threaded)).chapters[0].text;
  assert.match(thread, /First\..*Second\..*reply=0.*was still/);
  write(thread);
  const reply = (await exportManuscriptDocx(dir, id)).buffer;
  assert.match(new AdmZip(reply).readAsText('word/commentsExtended.xml'), /w15:paraIdParent="00000001"/);
  assert.equal((await read(reply)).chapters[0].text, thread);
  const orphan = await read(draft(p(says('One.')), comment(5, p(says('Lost position.')))));
  assert.match(orphan.chapters[0].text, /Lost position/);
  assert.match(orphan.warnings.join(' '), /comment/i);
  const missing = await read(word(body));
  assert.match(missing.warnings.join(' '), /comment/i);
  write('Nothing to send.<!-- For myself. -->');
  assert.equal(new AdmZip((await exportManuscriptDocx(dir, id)).buffer).getEntry('word/comments.xml'), null);
  const issues = [];
  const ticks = await read(draft(p(says('Before ') + ref(0) + says('the tide') + ref(1) + says(' and after.')), comment(0,p(says('One `'))) + comment(1,p(says('Two `')))));
  write(ticks.chapters[0].text);
  const tickDoc = new AdmZip((await exportManuscriptDocx(dir, id)).buffer);
  const sent = tickDoc.readAsText('word/comments.xml');
  if (!sent.includes('One `') || !sent.includes('Two `') || !tickDoc.readAsText('word/document.xml').includes('the tide')) issues.push('literal backticks');
  const code = await read(draft(p(says('return ') + '<w:commentRangeStart w:id="0"/>' + says('x;') + '<w:commentRangeEnd w:id="0"/>' + ref(0), 'CodeBlock') + p(says('Prose.')), comment(0,p(says('Review.')))));
  if (!code.chapters[0].text.includes('```\nreturn x;\n```')) issues.push('code changed');
  write(code.chapters[0].text);
  const codeDoc = new AdmZip((await exportManuscriptDocx(dir, id)).buffer);
  if (!codeDoc.readAsText('word/comments.xml').includes('Review.')) issues.push('missing comment on code');
  const outside = await read(draft(p(says('First ') + '<w:commentRangeStart w:id="0"/>' + says('here.')) + '<w:commentRangeEnd w:id="0"/>' + p(says('Later.')), comment(0,p(says('Look.')))));
  if (outside.chapters[0].text.includes('ax-word-start') || !outside.warnings.length) issues.push('stale start');

  // 1. Import preview firstWords must never leak raw Word comment markers.
  const preview = await previewDraftBuffer(draft(body, notes), 'shore.docx');
  assert.doesNotMatch(preview.chapters[0].firstWords, /<!--|ax-word|An Editor|Check the tide/, 'firstWords must strip Word comments');
  assert.equal(preview.chapters[0].firstWords, 'The grey sea was still.');

  // 2. Smart quotes immediately after ax-word-start must open (“), not close (”).
  write('He said <!-- ax-word-start 0 -->"grey sea"<!-- Word · An Editor · 2021-05-17 — Check. --><!-- ax-word-end 0 2021-05-17T14:39:00Z An%20Editor --> softly.');
  const smartXml = new AdmZip((await exportManuscriptDocx(dir, id, { smartTypography: true })).buffer).readAsText('word/document.xml');
  assert.match(smartXml, /<w:commentRangeStart w:id="0"\/>[^]*?\u201Cgrey sea\u201D[^]*?<w:commentRangeEnd w:id="0"\/>/, 'quote after ax-word-start must export as opening curly quote');

  // 3. Cross-chapter ranged comment must not emit an unmatched <w:commentRangeEnd>.
  fs.writeFileSync(path.join(at, 'manuscript.json'), JSON.stringify({
    id, title: 'Shore', kind: 'novel',
    chapters: [{ n: 1, title: 'Water', file: '01.md' }, { n: 2, title: 'Land', file: '02.md' }],
  }));
  write('Opening <!-- ax-word-start 0 -->across the break.');
  fs.writeFileSync(path.join(at, '02.md'), 'Closing<!-- Word · An Editor · 2021-05-17 — Spans two chapters. --><!-- ax-word-end 0 2021-05-17T14:39:00Z An%20Editor --> words.');
  const crossXml = new AdmZip((await exportManuscriptDocx(dir, id)).buffer).readAsText('word/document.xml');
  const rangeStarts = [...crossXml.matchAll(/<w:commentRangeStart w:id="(\d+)"\/>/g)].map(m => m[1]);
  const rangeEnds = [...crossXml.matchAll(/<w:commentRangeEnd w:id="(\d+)"\/>/g)].map(m => m[1]);
  assert.deepEqual(rangeEnds, rangeStarts, 'every exported commentRangeEnd must have a matching commentRangeStart');
  assert.match(crossXml, /<w:commentReference w:id="0"\/>/, 'cross-chapter comment must still export its commentReference');

  // 4. Comment inside a picture caption must not leak private-use marker tokens into wp:docPr descr.
  const png1x1 = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
  fs.mkdirSync(path.join(at, 'pictures'), { recursive: true });
  fs.writeFileSync(path.join(at, 'pictures', 'harbour.png'), png1x1);
  fs.writeFileSync(path.join(at, 'manuscript.json'), JSON.stringify({ id, title: 'Shore', kind: 'novel', chapters: [{ n: 1, title: 'Water', file: '01.md' }] }));
  write('![<!-- ax-word-start 0 -->Harbour view<!-- Word · An Editor · 2021-05-17 — Crop left. --><!-- ax-word-end 0 2021-05-17T14:39:00Z An%20Editor -->](pictures/harbour.png)\n\nProse.');
  const picZip = new AdmZip((await exportManuscriptDocx(dir, id)).buffer);
  const picXml = picZip.readAsText('word/document.xml');
  const descr = /<wp:docPr[^>]*descr="([^"]*)"/.exec(picXml)?.[1] ?? '';
  assert.equal(descr, 'Harbour view', `picture descr must contain clean alt text without marker tokens: ${JSON.stringify(descr)}`);
  assert.match(picZip.readAsText('word/comments.xml'), /Crop left\./, 'comment inside picture caption must still export');

  assert.deepEqual(issues, []);
} finally { fs.rmSync(dir, {recursive:true,force:true}); }
console.log('failed: 0');
