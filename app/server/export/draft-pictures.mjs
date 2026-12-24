// The pictures that come with a draft: taken out of a Word file or a zip of texts, and carried to the page that shows
// how the draft will be cut, and back. A chapter names each on a line of its own (ui/studio/picture.js).
import path from 'node:path';
import { slugify } from '../fs-atomic.mjs';
import { httpError } from '../http.mjs';
import { readPicture } from '../manuscripts/pictures.mjs';
import { FOLDER, NAME, pictureIn, wayOf } from '../../ui/studio/picture.js';

/**
 * Takes pictures out of a file, each under a name of its own; the same one twice is kept once.
 * `read(where)` answers with the bytes, or null. `cut` is how much of each side ([left, top, right, bottom], from 0 to 1)
 * Word does not show, and `turn` how many quarters it was turned there to the right.
 */
export function picturesFrom(read) {
  const all = new Map(), known = new Map();
  return {
    all, // name -> { data, mime, width, height, cut?, turn? }, all but the bytes as it is looked at
    take(where, { cut = null, turn = 0 } = {}) {
      const key = `${where} ${cut || ''} ${turn}`;
      if (known.has(key)) return known.get(key);
      let data = null;
      try { data = read(where); } catch { /* a damaged one is left out, and the words come */ }
      const is = data && readPicture(data);
      if (!is) { known.set(key, null); return null; }
      const stem = slugify(path.posix.basename(where).replace(/\.[^.]*$/, ''), 'picture');
      let name = stem + is.ext;
      for (let n = 2; all.has(name); n++) name = `${stem}-${n}${is.ext}`;
      // A photograph that says itself how it was held is turned by that, and Word's turning is the same one said twice.
      const way = wayOf(data), lies = way > 4;
      all.set(name, { data, mime: is.mime, width: lies ? is.height : is.width, height: lies ? is.width : is.height, ...(cut ? { cut: asSeen(cut, way) } : {}), ...(turn && way === 1 ? { turn } : {}) });
      known.set(key, name);
      return name;
    },
  };
}

/** A photograph held sideways is cut as its file lies, and looked at turned. */
const asSeen = ([l, t, r, b], way) => ({ 3: [r, b, l, t], 6: [b, l, t, r], 8: [t, r, b, l] })[way] || [l, t, r, b];

/** What the page is told of them beside the words: where a chapter names each, and how large it is. */
export const toldOf = (pictures) => [...pictures || []].map(([name, { width, height, cut, turn }]) => ({ src: FOLDER + name, width, height, ...(cut ? { cut } : {}), ...(turn ? { turn } : {}) }));

/** The names a draft's chapters call pictures by. */
export const namedIn = (chapters) => new Set(chapters.flatMap((c) => String(c.text ?? '').split(/\r?\n/).map((line) => pictureIn(line)?.name).filter(Boolean)));

/** A draft and its pictures as one answer: `draft` holds what would be sent alone, `picture` each file by its name. */
export async function asForm(draft, pictures) {
  const form = new FormData();
  form.append('draft', JSON.stringify(draft));
  for (const [name, { data, mime }] of pictures) form.append('picture', new Blob([data], { type: mime }), name);
  const made = new Response(form);
  return { type: made.headers.get('content-type'), body: Buffer.from(await made.arrayBuffer()) };
}

/** The same the other way: { draft, pictures: name -> { data } }. */
export async function fromForm(body, type) {
  try {
    const form = await new Response(body, { headers: { 'content-type': type } }).formData(), pictures = new Map();
    for (const file of form.getAll('picture')) pictures.set(file.name, { data: Buffer.from(await file.arrayBuffer()) });
    return { draft: JSON.parse(form.get('draft')), pictures };
  } catch {
    throw httpError(400, 'The draft could not be read.');
  }
}

/** The pictures these chapters name, and no others. Each has to be one. */
export function wanted(chapters, pictures) {
  const names = namedIn(chapters), out = new Map();
  for (const [name, { data }] of pictures || []) {
    if (!names.has(name)) continue;
    if (!NAME.test(name) || !readPicture(data)) throw httpError(415, `${name} is not a PNG, JPEG or GIF picture.`);
    out.set(name, data);
  }
  return out;
}
