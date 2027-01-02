// The last words you wrote in a piece, as far as a line holds: the end of them, not the beginning.
export function lastWords(work, most = 90) {
  const text = String(work?.lastPage?.filter(Boolean).at(-1) || '').replace(/\s+/g, ' ').trim();
  if (text.length <= most) return text;
  const cut = text.length - most;
  if (text[cut - 1] === ' ') return '…' + text.slice(cut);
  const tail = text.slice(cut), at = tail.indexOf(' ');
  return '…' + (at >= 0 ? tail.slice(at + 1) : tail);
}
