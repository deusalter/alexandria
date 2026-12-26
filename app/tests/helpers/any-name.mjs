// Names people give their folders and notes, for the checks that every one of them opens. Made-up notes only.
const HERE = { win32: (n) => !/[<>:"|?*]|^con$|^ |[. ]$/.test(n), darwin: (n) => !/:/.test(n) }[process.platform] || (() => true);
export const NAMES = [
  'What? #1', 'What? #2', '?', '#', '%', '%20', '100% sure', '%E0%A4%A', 'a&b', 'a+b', 'a;b', 'a:b', 'a=b', "it's", 'say "hi"', '[a]', 'a]b', 'a^b', 'a|b', '(a', '<b>x', '*', '$&', '…', '🌿',
  'caf\u00e9', 'cafe\u0301 2', '日本語', 'مرحبا', ' lead', 'trail.', 'trail ', 'v1.2', 'x'.repeat(200), 'é'.repeat(90), '123', 'con', '__proto__', 'constructor', 'n', 'f', 'h-1', 'templates', 'a?at=b', 'a#b',
  ...(process.platform === 'linux' ? ['Case', 'case'] : []), // elsewhere the two are one
].filter(HERE);
export const enc = (p) => p.split('/').map(encodeURIComponent).join('/');
/** A name as people see it in a message of a check. */
export const said = (n) => JSON.stringify(n.length > 20 ? n.slice(0, 20) + '…' : n);
