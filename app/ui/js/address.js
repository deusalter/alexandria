/* The way to a file, as it stands in an address, and back again. People name their folders and notes as they like: `What? #1`,
   `100%`. This is the one place that writes such a name into an address and reads it there. */
export const enc = path => path.split('/').map(encodeURIComponent).join('/');
const plain = part => {
  // Typed by hand, a % may stand for itself: `50% done`.
  for (const it of [part, part.replace(/%(?![\da-f]{2})/gi, '%25')]) try { return decodeURIComponent(it); } catch {}
  return part;
};
export const dec = way => way.split('/').map(plain).join('/');
/** The two-digit chapter id shared by the app and server (`<msId>/02`). */
export const chapterId = (msId, n) => `${msId}/${String(n).padStart(2, '0')}`;
