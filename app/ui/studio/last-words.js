// The last words you wrote in a piece, as far as a line holds: the end of them, not the beginning.
export function lastWords(work, most = 90) {
  const text = String(work?.lastPage?.filter(Boolean).at(-1) || '').replace(/\s+/g, ' ').trim();
  if (text.length <= most) return text;
  const tail = text.slice(-most), at = tail.indexOf(' ');
  return '…' + tail.slice(at + 1);
}
