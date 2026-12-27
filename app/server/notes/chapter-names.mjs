/** A folder whose name only says what is in it. */
export const ONLY_CHAPTERS = /^(?:\d{1,3}[\s._-]+)?(?:(?:first|second|third|fourth|final|rough|working|current|active|main|clean|revised|full|latest|new|master|complete)\s+)?(?:chapters?|drafts?|manuscripts?|scenes?|book|novel|text|prose|kapitel|entwurf|chapitres|cap[ií]tulos|capitoli)(?:[\s._-]*(?:v\.?)?\d{1,3})?$/i;

const UNIT = `(?:act|part|book|volume|vol\\.?|section|cycle|arc|phase|teil|buch|partie|livre|acte|parte|libro|acto|atto)[\\s._-]*(?:\\d+|[ivxl]+|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)`;

/** A folder name that is only a structural division or draft container (e.g. "Draft", "Book", "Act 1 - Volume 1"), never the work's own title. */
export const ONLY_STRUCTURE = new RegExp(`^(?:${ONLY_CHAPTERS.source.slice(1, -1)}|(?:\\d{1,3}[\\s._-]+)?${UNIT}(?:[\\s.,:/&\\u2013\\u2014-]+${UNIT})*)$`, 'iu');
