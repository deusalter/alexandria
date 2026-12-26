// The name and the first words of a note that is in no index: one that lies in the trash.
import fs from 'node:fs/promises';
import path from 'node:path';
import { isOnlineOnly, isSyncedFolder } from '../check/files.mjs';
import { parseMarkdown } from './markdown.mjs';

const HEAD = 16 * 1024; // as much of it is read: enough for what stands before the first words

/** { title, opening } as a folder shows them, or nothing when it cannot be read, or would have to be fetched from the cloud to be. */
export async function openingOf(file, archiveDir) {
  let handle;
  try {
    const stat = await fs.lstat(file);
    if (!stat.isFile() || isOnlineOnly(stat, isSyncedFolder(archiveDir))) return {};
    handle = await fs.open(file, 'r');
    const { bytesRead, buffer } = await handle.read(Buffer.alloc(Math.min(HEAD, stat.size)), 0, Math.min(HEAD, stat.size), 0);
    const { title, opening } = parseMarkdown(buffer.toString('utf8', 0, bytesRead).replace(/^\uFEFF/, '').replace(/\uFFFD$/, ''), { fallbackTitle: path.parse(file).name, fileName: path.parse(file).name });
    return { title, ...(opening ? { opening } : {}) };
  } catch { return {}; } finally { await handle?.close().catch(() => {}); }
}
