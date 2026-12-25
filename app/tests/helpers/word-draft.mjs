// A Word file with pictures, written as Word writes it (its own drawings, and a German Word's names for its styles).
import zlib from 'node:zlib';
import AdmZip from 'adm-zip';

const crc = (b) => { let c = ~0; for (const x of b) { c ^= x; for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1; } return ~c >>> 0; };
/** Of one colour, or of another in its right half. */
export function png(w, h, ink = [40, 80, 120], other = ink) {
  const part = (type, data) => { const out = Buffer.alloc(12 + data.length); out.writeUInt32BE(data.length, 0); out.write(type, 4, 'latin1'); data.copy(out, 8); out.writeUInt32BE(crc(out.subarray(4, 8 + data.length)), 8 + data.length); return out; };
  const head = Buffer.alloc(13); head.writeUInt32BE(w, 0); head.writeUInt32BE(h, 4); head[8] = 8; head[9] = 2;
  const row = Buffer.concat([Buffer.from([0]), ...Array.from({ length: w }, (_, x) => Buffer.from(x < w / 2 ? ink : other))]);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10]), part('IHDR', head), part('IDAT', zlib.deflateSync(Buffer.concat(Array(h).fill(row)))), part('IEND', Buffer.alloc(0))]);
}

const NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture" xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006" xmlns:v="urn:schemas-microsoft-com:vml" xmlns:wps="http://schemas.microsoft.com/office/word/2010/wordprocessingShape"';
const style = (id, name) => `<w:style w:type="paragraph" w:styleId="${id}"><w:name w:val="${name}"/></w:style>`;
const STYLES = `<w:styles ${NS}>${style('Title', 'Title')}${style('Berschrift1', 'heading 1')}${style('Beschriftung', 'caption')}</w:styles>`;
const NUMBERS = `<w:numbering ${NS}><w:abstractNum w:abstractNumId="2"><w:lvl w:ilvl="0"><w:numFmt w:val="decimal"/></w:lvl></w:abstractNum><w:num w:numId="2"><w:abstractNumId w:val="2"/></w:num></w:numbering>`;
export const says = (t) => `<w:r><w:t xml:space="preserve">${t}</w:t></w:r>`; export const TURN = '<w:r><w:br w:type="page"/></w:r>';
export const draws = (id, { cut = '', alt = 'A picture containing sky. Description automatically generated', link = '', lies = '' } = {}) => `<w:r><w:drawing><wp:inline><wp:docPr id="1" name="Picture 1" descr="${alt}"/><a:graphic><a:graphicData><pic:pic><pic:nvPicPr><pic:cNvPr id="0" name=""/></pic:nvPicPr><pic:blipFill><a:blip ${link ? `r:link="${link}"` : `r:embed="${id}"`}/>${cut}<a:stretch/></pic:blipFill><pic:spPr><a:xfrm ${lies}/></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`;
export const p = (inside, kind = '', more = '') => `<w:p><w:pPr>${kind ? `<w:pStyle w:val="${kind}"/>` : ''}${more}</w:pPr>${inside}</w:p>`; export const head = (t) => p(says(t), 'Berschrift1'); export const under = (t) => p(says(t), 'Beschriftung');
export function word(body, media = {}, extra = {}) {
  const zip = new AdmZip(), put = (name, s) => zip.addFile(name, Buffer.isBuffer(s) ? s : Buffer.from(s));
  put('word/document.xml', `<w:document ${NS}><w:body>${body}</w:body></w:document>`); put('word/styles.xml', STYLES); put('word/numbering.xml', NUMBERS);
  put('word/_rels/document.xml.rels', `<Relationships>${Object.entries(media).map(([id, [target]]) => `<Relationship Id="${id}" Type="image" Target="${target}"/>`).join('')}<Relationship Id="rId9" Type="image" Target="https://example.org/a.png" TargetMode="External"/></Relationships>`);
  for (const [target, data] of Object.values(media)) put(`word/${target}`, data);
  for (const [name, s] of Object.entries(extra)) put(name, s);
  return zip.toBuffer();
}
