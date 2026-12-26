/** A note's path, or a rule about it, as it is compared: in small letters, and each letter one sign with its accents. A Mac
    and some sync programs write é as two signs; it is the same name. */
export const sameName = (path) => path.normalize('NFC').toLowerCase();

/** The same for a permission. Where two files can lie side by side whose names differ in this only, it is about the one it names. */
export const openedName = { darwin: sameName, win32: (path) => path.toLowerCase() }[process.platform] || ((path) => path);

/** A note's path without the `#heading` or `^block` behind it. A `#` before its ending (`C#/Notes.md`) is part of its name. */
export const withoutPlace = (rel) => /^.*?\.(?:md|markdown|txt|canvas|base)(?=#|$)/is.exec(rel)?.[0] ?? rel.split('#')[0];

/** What Windows cannot have as the name of a file or a folder. Nothing new is called so, that your notes can go to any computer. */
export const notForWindows = (name) => /[<>:"|?*\x00-\x1f]|^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(name);
/** Whether no file on this computer can be called so. One that is there already is opened, moved and thrown away like any other. */
export const cannotBeHere = (name) => (process.platform === 'win32' ? notForWindows(name) : /[\x00-\x1f]/.test(name));

/** What a rule is about, as it is written down. Of a note or a folder the spaces around its name are part of it. */
export const wholeRef = (ref) => (/^\s*note(?:-folder)?:/.test(ref) ? ref.trimStart() : ref.trim());
/** The same without them, in small letters. A rule could lose them once: it still closes what it was about. */
export const looseRef = (ref) => ref.replace(/^(note(?:-folder)?:)\s+/, '$1').trim().toLowerCase();
