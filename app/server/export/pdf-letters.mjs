import { deflateSync, inflateSync } from 'node:zlib';

// Only for the classic, single xref table emitted by our Chromium print run.
// Offsets let us leave every drawing, font and image stream byte-for-byte alone.
function objectsOf(pdf) {
  const at = Number(/startxref\s+(\d+)\s+%%EOF\s*$/.exec(pdf.subarray(-96).toString('latin1'))?.[1]);
  if (!Number.isSafeInteger(at) || at < 1 || at >= pdf.length) return;
  const table = pdf.toString('latin1', at);
  const count = Number(/^xref\s+0\s+(\d+)\s/.exec(table)?.[1]);
  if (!count || /\/(?:Prev|XRefStm|Encrypt)\b/.test(table)) return;
  const entries = [...table.matchAll(/^(\d{10}) (\d{5}) ([fn])/gm)];
  if (entries.length !== count) return;
  const list = [];
  for (const [id,m] of entries.entries()) {
    if (m[3] !== 'n') continue;
    const start = Number(m[1]);
    if (start >= at || !pdf.toString('latin1', start, start + 32).startsWith(id + ' 0 obj')) return;
    list.push({ id, start, offset: m.index });
  }
  list.sort((a,b) => a.start - b.start);
  const byId = new Map();
  for (const [i,obj] of list.entries()) {
    const end = list[i+1]?.start ?? at;
    obj.bytes = pdf.subarray(obj.start, end);
    const marker = obj.bytes.indexOf('stream');
    const head = obj.bytes.subarray(0,marker < 0 ? end - obj.start : marker + 8).toString('latin1');
    const stream = /\bstream\r?\n/.exec(head);
    obj.header = stream ? head.slice(0,stream.index) : head;
    obj.from = stream ? stream.index + stream[0].length : 0;
    byId.set(obj.id,obj);
  }
  function rebuild() {
    const parts = [pdf.subarray(0,list[0].start)], xref = Buffer.from(table,'latin1');
    let size = parts[0].length;
    for (const obj of list) {
      xref.write(String(size).padStart(10,'0'),obj.offset,'ascii');
      parts.push(obj.bytes);
      size += obj.bytes.length;
    }
    parts.push(Buffer.from(xref.toString('latin1').replace(/startxref\s+\d+/, 'startxref\n'+size),'latin1'));
    return Buffer.concat(parts);
  }
  return { list, byId, rebuild };
}

function read(obj) {
  if (!obj?.from || !/\/FlateDecode\b/.test(obj.header)) return '';
  const length = Number(/\/Length\s+(\d+)\b(?!\s+\d+\s+R)/.exec(obj.header)?.[1]);
  if (!length || obj.from + length > obj.bytes.length) return '';
  try { return inflateSync(obj.bytes.subarray(obj.from,obj.from+length)).toString('latin1'); }
  catch { return ''; } // Never prevent a save for a stream we cannot read.
}

const pairs = /<([\da-f]+)>\s*<([\da-f]+)>/gi;
const ranges = /<([\da-f]+)>\s*<([\da-f]+)>\s*(<[\da-f]+>|\[[^\]]*\])/gi;
const hex = (n,width=4) => n.toString(16).padStart(width,'0').toUpperCase();
const letters = ['ff','fi','fl','ffi','ffl','st','st'].map(word =>
  [...word].map(c => hex(c.charCodeAt(0))).join(''));
const spelling = n => letters[n - 0xfb00] ?? hex(n);

// A CMap range can name its first destination or list all its destinations.
// Keep one range and the same count even when several glyphs need two letters.
function expandRange(old,lo,hi,value) {
  if (value.startsWith('[')) return old.slice(0,old.indexOf('[')) + value.replace(/<FB0([0-6])>/gi, (_,i) => '<'+letters[i]+'>');
  if (value.length !== 6) return old;
  const start = parseInt(value.slice(1),16), span = parseInt(hi,16) - parseInt(lo,16);
  if (start > 0xfb06 || start + span < 0xfb00 || span > 255) return old;
  const array = Array.from({length:span+1}, (_,i) => '<'+spelling(start+i)+'>');
  return '<'+lo+'> <'+hi+'> ['+array.join(' ')+']';
}

// Skia can print a single ligature over a discretionary hyphen in "offered"
// and put the original sequence in ActualText but a null in the font's CMap.
// A second glyph, a zero-width space for the hyphen, need not use the same font.
export function printedLetters(pdf) {
  const objects = objectsOf(pdf);
  if (!objects) return pdf;
  const fonts = new Map(), maps = new Map(), pages = [];
  for (const obj of objects.list) {
    const id = /\/ToUnicode\s+(\d+) 0 R/.exec(obj.header)?.[1];
    if (id) {
      if (!maps.has(id)) {
        const cmap = objects.byId.get(+id), text = read(cmap);
        const missing = new Map(), spaces = new Set();
        for (const [,chars] of text.matchAll(/beginbfchar([^]*?)endbfchar/g)) {
          for (const [,key,dest] of chars.matchAll(pairs)) {
            if (/^(0020|00ad)$/i.test(dest)) spaces.add(key.toUpperCase());
            if (dest === '0000') missing.set(key.toUpperCase(),new Set());
          }
        }
        // In some subsets the space is the first character of a range
        // instead of a separate mapping (Libertinus Serif, for instance).
        for (const [,block] of text.matchAll(/beginbfrange([^]*?)endbfrange/g)) {
          for (const [,lo,hi,value] of block.matchAll(ranges)) {
            if (value.startsWith('[') || value.length !== 6) continue;
            for (const point of [0x20,0xad]) {
              const key = parseInt(lo,16) + point - parseInt(value.slice(1),16);
              if (key >= parseInt(lo,16) && key <= parseInt(hi,16)) spaces.add(hex(key,lo.length));
            }
          }
        }
        const width = /begincodespacerange\s*<([\da-f]+)>/i.exec(text)?.[1].length;
        maps.set(id,{cmap,text,missing,spaces,width});
      }
      fonts.set(obj.id,maps.get(id));
    }
    if (/\/Type\s*\/Page\b/.test(obj.header)) pages.push(obj);
  }
  const needsSource = [...maps.values()].some(m=>m.missing.size);
  for (const page of needsSource ? pages : []) {
    const resources = /\/Resources\s+(\d+) 0 R/.exec(page.header);
    const dict = resources ? objects.byId.get(+resources[1])?.header : page.header;
    const local = new Map();
    for (const [,name,id] of (dict||'').matchAll(/\/(F\d+)\s+(\d+) 0 R/g)) local.set(name,fonts.get(+id));
    const contents = read(objects.byId.get(Number(/\/Contents\s+(\d+) 0 R/.exec(page.header)?.[1])));
    let font, actual, glyphs;
    for (const m of contents.matchAll(/\/(F\d+)\s+[\d.]+ Tf|\/ActualText\s*<FEFF([\da-f]+)>\s*>>\s*BDC|(<[\da-f]+>|\[[^\]]*\])\s*Tj|\bEMC\b/gi)) {
      if (m[1]) font = local.get(m[1]);
      else if (m[2]) {
        actual = m[2].toUpperCase().match(/.{4}/g)?.filter(c=>c!=='00AD').join('');
        glyphs = [];
      } else if (m[3]) {
        if (!actual) continue;
        if (!font || m[3].includes('(')) { actual = null; continue; }
        for (const [,codes] of m[3].matchAll(/<([\da-f]+)>/gi)) {
          const width = font.width || codes.length;
          for (let i=0; i<codes.length; i+=width) {
            const key = codes.slice(i,i+width).toUpperCase();
            if (!font.spaces.has(key)) glyphs.push(font.missing.get(key));
          }
        }
      } else if (actual) {
        // Never guess from a font name or glyph number. The cluster must
        // identify one missing glyph and spell letters in the source.
        if (glyphs.length === 1 && glyphs[0] && actual.length <= 24) {
          const word = Buffer.from(actual,'hex').swap16().toString('utf16le');
          if (/^\p{L}{2,6}$/u.test(word)) glyphs[0].add(actual);
        }
        actual = null;
      }
    }
  }
  let changed = false;
  for (const {cmap,text,missing} of maps.values()) {
    const fixed = text.replace(/beginbfchar([^]*?)endbfchar/g, chunk=>chunk.replace(pairs,(old,key,dest)=>{
      if (/^FB0[0-6]$/i.test(dest)) return '<'+key+'> <'+spelling(parseInt(dest,16))+'>';
      const words = dest === '0000' && missing.get(key.toUpperCase());
      return words?.size===1 ? '<'+key+'> <'+[...words][0]+'>' : old;
    })).replace(/beginbfrange([^]*?)endbfrange/g, chunk=>chunk.replace(ranges,expandRange));
    if (fixed===text) continue;
    const compressed = deflateSync(Buffer.from(fixed,'latin1'));
    const header = cmap.header.replace(/\/Length\s+\d+/, '/Length '+compressed.length);
    cmap.bytes = Buffer.concat([Buffer.from(header+'stream\n','latin1'),compressed,Buffer.from('\nendstream\nendobj\n')]);
    changed = true;
  }
  return changed ? objects.rebuild() : pdf;
}
