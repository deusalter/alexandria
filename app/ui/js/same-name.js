// The names of notes and folders, as the rules about them compare them. The server and the pages ask the same.

/** A note's path, or a rule about it, as it is compared: in small letters, and each letter one sign with its accents. A Mac
    and some sync programs write é as two signs; it is the same name. */
export const sameName = path => path.normalize('NFC').toLowerCase();
/** A rule without the spaces around the name it is about. It could lose them once: it still closes what it was about. */
export const looseRef = ref => sameName(ref.replace(/^(note(?:-folder)?:)\s+/, '$1').trim());
