// The people in a line that names who wrote a book, as the Library has it: "Ana Ruiz, Bo Li", "Ruiz, Ana; Li, Bo",
// "Karl Marx & Friedrich Engels". Knows nothing of the page or the server.
const AFTER = /^(?:jr|sr|ii|iii|iv|esq|ph\.?\s?d|m\.?d|sir|dame)\.?$/i; // what stands behind a comma and is nobody else
const BETWEEN = /\s*;\s*|,?\s+(?:and|&)\s+/i;
const several = (s) => /\s/.test(s) && !/^(?:\p{Ll}[\p{L}'’]*\s+)+\S+$/u.test(s); // a first name and a family name, not "van Gogh"
/** The family name, with the small words that belong to it: Li, van Gogh. */
export const familyOf = (name) => (name.includes(',') ? name.slice(0, name.indexOf(',')) : /(?:(?<=\S\s+)(?:\p{Ll}[\p{L}'’]*\s+)+)?\S+$/u.exec(name)?.[0] || name).trim();
/** As one says it: Bo Li, Ada O’Brien, Jr. */
export const spoken = (name) => { const [family, given, after] = name.split(/\s*,\s*/); return given && !AFTER.test(given) ? `${given} ${family}${after ? ', ' + after : ''}` : name; };

/** Each of them by themselves, as "Bo Li" or, where the line has it so, "Li, Bo". */
export function peopleIn(line) {
  const parts = String(line || '').split(BETWEEN).map((p) => p.split(',').map((x) => x.trim()).filter(Boolean)).filter((p) => p.length);
  return parts.flatMap((all) => {
    const own = []; for (const x of all) if (own.length && AFTER.test(x)) own.at(-1).after = x; else own.push({ name: x });
    const say = ({ name, after }) => { if (!after || !several(name)) return after ? `${name}, ${after}` : name; const family = familyOf(name); return `${family}, ${name.slice(0, -family.length).trim()}, ${after}`; };
    const [first, second] = own; if (!second) return [say(first)];
    // "García Márquez, Gabriel" is one person, and so is every name that begins with the family's.
    const whole = several(first.name) && (own.length > 2 || (several(second.name) && !/\s\p{Lu}\.?$/u.test(second.name)));
    if (whole) return own.map(say);
    if (own.length % 2) return [all.join(', ')];
    return own.flatMap((x, i) => (i % 2 ? [] : [[x.name, own[i + 1].name, own[i + 1].after || x.after].filter(Boolean).join(', ')]));
  });
}
