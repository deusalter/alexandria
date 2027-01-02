// The packed dictionary: sorted tables cut into small Brotli blocks, so a word costs one block, not the whole book.
//   "ALXD1\n"  uint32 length of the index  index (Brotli JSON)  blocks
import { promisify } from 'node:util';
import zlib from 'node:zlib';

const MAGIC = 'ALXD1\n';
const brotliDecompressAsync = promisify(zlib.brotliDecompress);
const squeeze = (value) => zlib.brotliCompressSync(Buffer.from(JSON.stringify(value)), {
  params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 11, [zlib.constants.BROTLI_PARAM_LGWIN]: 24 },
});
const open = (bytes) => JSON.parse(zlib.brotliDecompressSync(bytes).toString('utf8'));
const openAsync = async (bytes) => JSON.parse((await brotliDecompressAsync(bytes)).toString('utf8'));

/** tables: { name: { rows, size, keyed } }. A keyed table's rows are [key, value] sorted by key; the rest go by number. */
export function pack(meta, tables) {
  const index = { meta, tables: {} };
  const blocks = [];
  let at = 0;
  for (const [name, { rows, size, keyed }] of Object.entries(tables)) {
    const table = { size, keyed, first: [], at: [] };
    for (let i = 0; i < rows.length; i += size) {
      const block = squeeze(rows.slice(i, i + size));
      if (keyed) table.first.push(rows[i][0]);
      table.at.push([at, block.length]);
      blocks.push(block);
      at += block.length;
    }
    index.tables[name] = table;
  }
  const head = squeeze(index);
  const length = Buffer.alloc(4);
  length.writeUInt32LE(head.length);
  return Buffer.concat([Buffer.from(MAGIC), length, head, ...blocks]);
}

function buildUnpacked(bytes, index, body, keep = 24) {
  const warm = new Map(); // the blocks read last, newest at the end

  const block = (name, n) => {
    const id = `${name}:${n}`;
    let rows = warm.get(id);
    if (rows) warm.delete(id);
    else {
      const [at, size] = index.tables[name].at[n];
      rows = open(bytes.subarray(body + at, body + at + size));
      if (index.tables[name].keyed) rows = new Map(rows);
      while (warm.size >= keep) warm.delete(warm.keys().next().value);
    }
    warm.set(id, rows);
    return rows;
  };

  return {
    meta: index.meta,
    /** The value kept under a key, or undefined. */
    find(name, key) {
      const { first } = index.tables[name];
      let low = 0;
      let high = first.length - 1;
      let found = -1;
      while (low <= high) {
        const middle = (low + high) >> 1;
        if (first[middle] <= key) { found = middle; low = middle + 1; } else high = middle - 1;
      }
      return found < 0 ? undefined : block(name, found).get(key);
    },
    /** Every row, in order. */
    all: (name) => index.tables[name].at.flatMap((_, n) => [...block(name, n)]),
    /** The row with that number. */
    at(name, number) {
      const { size } = index.tables[name];
      return block(name, Math.floor(number / size))[number % size];
    },
  };
}

export function unpack(bytes, keep = 24) {
  if (bytes.subarray(0, MAGIC.length).toString() !== MAGIC) throw new Error('The dictionary file is damaged.');
  const length = bytes.readUInt32LE(MAGIC.length);
  const start = MAGIC.length + 4;
  const index = open(bytes.subarray(start, start + length));
  return buildUnpacked(bytes, index, start + length, keep);
}

export async function unpackAsync(bytes, keep = 24) {
  if (bytes.subarray(0, MAGIC.length).toString() !== MAGIC) throw new Error('The dictionary file is damaged.');
  const length = bytes.readUInt32LE(MAGIC.length);
  const start = MAGIC.length + 4;
  const index = await openAsync(bytes.subarray(start, start + length));
  return buildUnpacked(bytes, index, start + length, keep);
}
