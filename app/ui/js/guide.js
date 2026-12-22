/* The guide is a book. It is put on your shelf the first time you want to read it, and opens where you left it after that. */
import { api, refresh } from './archive.js';
import { toast } from './pieces.js';
import { go, openTarget } from './router.js';

export async function openGuide() {
  try {
    const { work } = await api('POST', '/api/guide');
    await refresh();
    go(openTarget(work.id));
  } catch (e) { toast(e.message); }
}
