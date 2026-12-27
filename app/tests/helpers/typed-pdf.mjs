// A PDF typed on a typewriter: every letter is six tenths of its size wide, so a test knows where each line ends.
import fs from 'node:fs/promises';
import path from 'node:path';
import { importPdfBuffer } from '../../server/import/pdf.mjs';

export const W = 420, H = 600, LEFT = 60, SIZE = 10, LETTER = 6, STEP = 13;

const code = (c) => (c === '—' ? '\x97' : c === '’' ? '\x92' : c === '“' ? '\x93' : c === '”' ? '\x94' : c === '•' ? '\x95' : c);

/** pages: lists of [text, x, y from the top, size, 'bold'], and of { draw } for what is drawn, written as PDF has it, with y from the top. */
export function typed(pages, { title = 'A Typed Book', author = '' } = {}) {
  const objects = ['', '', '<< /Type /Font /Subtype /Type1 /BaseFont /Courier /Encoding /WinAnsiEncoding >>', `<< /Title (${title}) /Author (${author}) >>`], kids = [];
  for (const page of pages) {
    const stream = page.map((it) => it.draw ? `q 1 0 0 -1 0 ${H} cm ${it.draw} Q` : it).map((it) => typeof it === 'string' ? it : (([text, x, y, size = SIZE, bold = '']) => `BT /${bold ? 'F2' : 'F1'} ${size} Tf 1 0 0 1 ${x} ${H - y} Tm (${[...text].map(code).join('').replace(/[\\()]/g, '\\$&')}) Tj ET`)(it)).join('\n');
    objects.push(`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`);
    kids.push(objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W} ${H}] /Resources << /Font << /F1 3 0 R /F2 << /Type /Font /Subtype /Type1 /BaseFont /Courier-Bold /Encoding /WinAnsiEncoding >> >> >> /Contents ${objects.length} 0 R >>`));
  }
  objects[0] = '<< /Type /Catalog /Pages 2 0 R >>';
  objects[1] = `<< /Type /Pages /Kids [${kids.map((k) => `${k} 0 R`).join(' ')}] /Count ${kids.length} >>`;
  let out = '%PDF-1.4\n';
  const at = objects.map((body, i) => { const from = out.length; out += `${i + 1} 0 obj\n${body}\nendobj\n`; return from; });
  const xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${at.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R /Info 4 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}

/** A line ruled across the page. */
export const rule = (y, x0 = LEFT, x1 = W - LEFT) => ({ draw: `${x0} ${y} m ${x1} ${y} l S` });
/** Rows of a table: each cell a text, or a list of its lines. */
export function rows(list, xs, y, { step = STEP, gap = 0, bold = 0 } = {}) {
  const out = [];
  for (const [i, row] of list.entries()) {
    const cells = row.map((c) => [c].flat());
    cells.forEach((c, k) => c.forEach((t, n) => t && out.push([t, xs[k], y + n * step, SIZE, i < bold ? 'bold' : ''])));
    y += Math.max(...cells.map((c) => c.length)) * step + gap;
  }
  return out;
}

/** Lines under each other, from y down. */
export const lines = (texts, y = 80, { x = LEFT, size = SIZE, step = STEP } = {}) => texts.map((t, i) => [t, x, y + i * step, size]);

export async function read(archive, buffer, name = 'typed.pdf') {
  const { work } = await importPdfBuffer(archive, buffer, name);
  const dir = path.join(archive, 'books', work.id), texts = [];
  for (const f of (await fs.readdir(path.join(dir, 'text'))).sort()) texts.push(JSON.parse(await fs.readFile(path.join(dir, 'text', f), 'utf8')));
  return { work, texts, blocks: texts.flatMap((t) => t.blocks), notes: texts.flatMap((t) => t.footnotes) };
}
