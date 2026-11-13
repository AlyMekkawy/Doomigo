// ITN-28: mixed Latin and Arabic text for the itinerary PDF.
// Each line is cut into runs that use one font (Noto Sans or the Arabic font) and one bidi
// level, and the runs are put in visual (left-to-right on the page) order with the Unicode
// bidi algorithm. Inside a run the characters stay in logical order: fontkit shapes Arabic
// (joined letter forms) and lays an Arabic run out right to left itself. Only runs drawn with
// the Latin font at a right-to-left level (spaces and punctuation between Arabic words) are
// reversed and mirrored here.
import bidiFactory from 'bidi-js';

export type Script = 'latin' | 'arabic';

export interface TextRun {
  text: string;
  script: Script;
}

export interface VisualRun extends TextRun {
  rtl: boolean;
}

const bidi = bidiFactory();

// A regex character class built from code point ranges, so that the source holds no
// invisible characters.
const charClass = (ranges: [number, number][], flags = ''): RegExp =>
  new RegExp(
    `[${ranges
      .map(
        ([from, to]) =>
          `${String.fromCodePoint(from)}-${String.fromCodePoint(to)}`,
      )
      .join('')}]`,
    flags,
  );

// Arabic, Arabic Supplement, Arabic Extended-A and the presentation forms A and B.
const ARABIC = charClass([
  [0x0600, 0x06ff],
  [0x0750, 0x077f],
  [0x08a0, 0x08ff],
  [0xfb50, 0xfdff],
  [0xfe70, 0xfeff],
]);

// C0 and C1 controls (except the line break) and the bidi formatting marks, which the bidi
// step below replaces and the fonts cannot draw.
const STRIPPED = charClass(
  [
    [0x00, 0x09],
    [0x0b, 0x1f],
    [0x7f, 0x9f],
    [0x200e, 0x200f],
    [0x202a, 0x202e],
    [0x2066, 0x2069],
  ],
  'g',
);

// Keeps every printable character (the fonts draw Latin, Greek, Cyrillic and Arabic) and
// removes only control characters. Line breaks are kept, tabs become spaces.
export const cleanPdfText = (text: string): string =>
  text.replace(/\r\n?/g, '\n').replace(/\t/g, ' ').replace(STRIPPED, '');

export const scriptOf = (char: string): Script =>
  ARABIC.test(char) ? 'arabic' : 'latin';

// Maximal runs of characters that use the same font, in logical order.
export const splitRuns = (text: string): TextRun[] => {
  const runs: TextRun[] = [];
  for (const char of text) {
    const script = scriptOf(char);
    const last = runs[runs.length - 1];
    if (last?.script === script) last.text += char;
    else runs.push({ text: char, script });
  }
  return runs;
};

// A paragraph reads right to left when its first strong character is right-to-left
// (Unicode bidi rules P2-P3); text with no strong character reads left to right.
export const isRtlParagraph = (text: string): boolean =>
  bidi.getEmbeddingLevels(text).paragraphs[0]?.level === 1;

export interface BidiParagraph {
  text: string;
  rtl: boolean;
  levels: Uint8Array;
}

// Resolves the bidi levels of a single paragraph (no line breaks) once; lines cut from it
// are then reordered with visualLine.
export const bidiParagraph = (text: string): BidiParagraph => {
  const rtl = isRtlParagraph(text);
  const { levels } = bidi.getEmbeddingLevels(text, rtl ? 'rtl' : 'ltr');
  return { text, rtl, levels };
};

// The runs of paragraph.text[start, end) in visual order. Indices are UTF-16 code units, as
// in bidi-js.
export const visualLine = (
  paragraph: BidiParagraph,
  start = 0,
  end = paragraph.text.length,
): VisualRun[] => {
  const { text, levels } = paragraph;
  const runs: (TextRun & { level: number })[] = [];
  for (let i = start; i < end;) {
    const code = text.codePointAt(i) ?? 0;
    const size = code > 0xffff ? 2 : 1;
    const char = text.slice(i, i + size);
    const script = scriptOf(char);
    const level = levels[i];
    const last = runs[runs.length - 1];
    if (last?.script === script && last.level === level) last.text += char;
    else runs.push({ text: char, script, level });
    i += size;
  }
  for (const run of runs) {
    if (run.level % 2 === 1 && run.script === 'latin') {
      // Neutrals between Arabic words: mirror brackets and reverse the characters, since
      // fontkit lays a Latin-font run out left to right.
      run.text = Array.from(
        run.text,
        (char) => bidi.getMirroredCharacter(char) ?? char,
      )
        .reverse()
        .join('');
    }
  }

  // Unicode bidi rule L2: from the highest level down to the lowest odd level, reverse every
  // contiguous sequence of runs at that level or higher.
  const ordered = [...runs];
  const maxLevel = Math.max(0, ...ordered.map((run) => run.level));
  const oddLevels = ordered
    .map((run) => run.level)
    .filter((level) => level % 2 === 1);
  const minOdd = oddLevels.length > 0 ? Math.min(...oddLevels) : maxLevel + 1;
  for (let level = maxLevel; level >= minOdd; level -= 1) {
    for (let i = 0; i < ordered.length;) {
      if (ordered[i].level < level) {
        i += 1;
        continue;
      }
      let j = i;
      while (j < ordered.length && ordered[j].level >= level) j += 1;
      const reversed = ordered.slice(i, j).reverse();
      ordered.splice(i, j - i, ...reversed);
      i = j;
    }
  }
  return ordered.map(({ text: runText, script, level }) => ({
    text: runText,
    script,
    rtl: level % 2 === 1,
  }));
};

// Where a line starts on the page: right-to-left paragraphs are right-aligned in their box,
// left-to-right ones left-aligned.
export const lineStartX = (
  rtl: boolean,
  left: number,
  boxWidth: number,
  lineWidth: number,
): number => (rtl ? left + boxWidth - lineWidth : left);
