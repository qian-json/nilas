// Keeps a number and its unit on one line. dom.ts runs every text through joinUnits, so words.ts and
// format.ts write plain spaces.
const NBSP = '\u00a0';
const UNIT = 'inch(?:es)?|in|feet|cm|mm|m|km|°C|°F';
const MONTH = 'January|February|March|April|May|June|July|August|September|October|November|December';
const BEFORE_UNIT = new RegExp(`([\\d½⅛]) (?=(?:${UNIT}|${MONTH})(?![\\w]))`, 'g');
/** A short amount in brackets: "(10 cm)", "(0 to 17 cm)", "(18 °F)". */
const IN_BRACKETS = new RegExp(`\\((?:under )?[\\d.]+(?: to [\\d.]+)? (?:${UNIT})\\)`, 'g');

/** "10 inches (26 cm)" with spaces that do not break inside "10 inches" and inside "(26 cm)". Dates too: "29 December". */
export function joinUnits(text: string): string {
  return text.replace(IN_BRACKETS, (s) => s.replaceAll(' ', NBSP)).replace(BEFORE_UNIT, `$1${NBSP}`);
}
