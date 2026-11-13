import {
  bidiParagraph,
  cleanPdfText,
  isRtlParagraph,
  lineStartX,
  scriptOf,
  splitRuns,
  visualLine,
} from './pdf-text';

// ITN-28: font runs and right-to-left ordering for Arabic text in the itinerary PDF.
// Control characters are built with String.fromCharCode so that they are visible here.
const char = (code: number) => String.fromCharCode(code);

const visual = (text: string) =>
  visualLine(bidiParagraph(text)).map(({ text: run, script, rtl }) => ({
    run,
    script,
    rtl,
  }));

describe('cleanPdfText (ITN-28)', () => {
  it('keeps Arabic, accented Latin, Greek, Cyrillic and emoji as they are', () => {
    const text = 'رحلة القاهرة · Café — Ελλάδα Москва 😀 ?';
    expect(cleanPdfText(text)).toBe(text);
  });

  it('removes control characters but keeps line breaks and turns tabs into spaces', () => {
    const raw = `a${char(0)}b${char(7)}c${char(0x7f)}d${char(0x85)}e\r\nf\rg\th`;
    expect(cleanPdfText(raw)).toBe('abcde\nf\ng h');
  });

  it('removes bidi formatting marks', () => {
    const raw = `${char(0x200f)}مرحبا${char(0x202a)}x${char(0x202c)}${char(0x2066)}y${char(0x2069)}`;
    expect(cleanPdfText(raw)).toBe('مرحباxy');
  });
});

describe('scriptOf (ITN-28)', () => {
  it('sends Arabic letters, Arabic punctuation and Arabic-Indic digits to the Arabic font', () => {
    for (const c of ['ب', 'ة', '،', '؟', '٣', 'ﻻ'])
      expect(scriptOf(c)).toBe('arabic');
  });

  it('sends everything else to the Latin font', () => {
    for (const c of ['a', 'é', '3', ' ', '(', 'Ω', 'Ж'])
      expect(scriptOf(c)).toBe('latin');
  });
});

describe('splitRuns (ITN-28)', () => {
  it('keeps Latin text in one run', () => {
    expect(splitRuns('Giza Pyramids, 09:00')).toEqual([
      { text: 'Giza Pyramids, 09:00', script: 'latin' },
    ]);
  });

  it('keeps Arabic words in Arabic runs, with the spaces between them in the Latin font', () => {
    expect(splitRuns('رحلة القاهرة')).toEqual([
      { text: 'رحلة', script: 'arabic' },
      { text: ' ', script: 'latin' },
      { text: 'القاهرة', script: 'arabic' },
    ]);
  });

  it('splits mixed text at every change of script', () => {
    expect(splitRuns('زيارة Khan el-Khalili، 42')).toEqual([
      { text: 'زيارة', script: 'arabic' },
      { text: ' Khan el-Khalili', script: 'latin' },
      { text: '،', script: 'arabic' },
      { text: ' 42', script: 'latin' },
    ]);
  });

  it('returns no runs for an empty string', () => {
    expect(splitRuns('')).toEqual([]);
  });
});

describe('isRtlParagraph (ITN-28)', () => {
  it('follows the first strong character', () => {
    expect(isRtlParagraph('رحلة القاهرة')).toBe(true);
    expect(isRtlParagraph('09:00  جولة نيلية (EGP 700.00)')).toBe(true);
    expect(isRtlParagraph('Day 1 · القاهرة')).toBe(false);
    expect(isRtlParagraph('Giza Pyramids')).toBe(false);
  });

  it('reads text with no strong character left to right', () => {
    expect(isRtlParagraph('42 - 7')).toBe(false);
    expect(isRtlParagraph('')).toBe(false);
  });
});

describe('visualLine (ITN-28)', () => {
  it('leaves a Latin line as one left-to-right run', () => {
    expect(visual('Giza Pyramids')).toEqual([
      { run: 'Giza Pyramids', script: 'latin', rtl: false },
    ]);
  });

  it('orders Arabic words right to left, keeping each word in logical order for shaping', () => {
    expect(visual('رحلة القاهرة')).toEqual([
      { run: 'القاهرة', script: 'arabic', rtl: true },
      { run: ' ', script: 'latin', rtl: true },
      { run: 'رحلة', script: 'arabic', rtl: true },
    ]);
  });

  it('keeps an embedded Latin phrase left to right inside an Arabic line', () => {
    expect(
      visual('زيارة Khan el-Khalili في المساء').map(({ run, rtl }) => [
        run,
        rtl,
      ]),
    ).toEqual([
      ['المساء', true],
      [' ', true],
      ['في', true],
      [' ', true],
      ['Khan el-Khalili', false],
      [' ', true],
      ['زيارة', true],
    ]);
  });

  it('keeps numbers left to right inside an Arabic line', () => {
    expect(visual('رقم الحجز 42').map(({ run }) => run)).toEqual([
      '42',
      ' ',
      'الحجز',
      ' ',
      'رقم',
    ]);
  });

  it('mirrors brackets around Arabic text', () => {
    // Read right to left, the page shows "(مع العائلة)".
    expect(visual('(مع العائلة)').map(({ run }) => run)).toEqual([
      '(',
      'العائلة',
      ' ',
      'مع',
      ')',
    ]);
  });

  it('reverses punctuation runs between Arabic words', () => {
    expect(visual('مرحبا - أهلا').map(({ run }) => run)).toEqual([
      'أهلا',
      ' - ',
      'مرحبا',
    ]);
    expect(visual('هذا: ذاك').map(({ run }) => run)).toEqual([
      'ذاك',
      ' :',
      'هذا',
    ]);
  });

  it('puts an Arabic word at the end of a left-to-right line', () => {
    expect(visual('Day 1 · القاهرة')).toEqual([
      { run: 'Day 1 · ', script: 'latin', rtl: false },
      { run: 'القاهرة', script: 'arabic', rtl: true },
    ]);
  });

  it('reorders only the requested part of a wrapped paragraph', () => {
    const paragraph = bidiParagraph('رحلة القاهرة');

    expect(visualLine(paragraph, 0, 4).map(({ text }) => text)).toEqual([
      'رحلة',
    ]);
    expect(visualLine(paragraph, 5).map(({ text }) => text)).toEqual([
      'القاهرة',
    ]);
  });
});

describe('lineStartX (ITN-28)', () => {
  it('right-aligns a right-to-left line in its box', () => {
    expect(lineStartX(true, 62, 483, 100)).toBe(445);
  });

  it('left-aligns a left-to-right line', () => {
    expect(lineStartX(false, 62, 483, 100)).toBe(62);
  });
});
