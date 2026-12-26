/** A note's path, or a rule about it, as it is compared: in small letters, and each letter one sign with its accents. A Mac
    and some sync programs write é as two signs; it is the same name. */
export const sameName = (path) => path.normalize('NFC').toLowerCase();

/** The same for a permission. Where two files can lie side by side whose names differ in this only, it is about the one it names. */
export const openedName = { darwin: sameName, win32: (path) => path.toLowerCase() }[process.platform] || ((path) => path);
