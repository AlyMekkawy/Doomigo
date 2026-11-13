// ITN-28: export or print an itinerary as PDF.
// buildItineraryPdfContent turns the owner's itinerary (ITN-03) into plain lines of text and
// is pure, so the content is unit tested without parsing a PDF; renderItineraryPdf only lays
// those lines out with pdfkit.
import { readFileSync } from 'fs';
import { join } from 'path';
import PDFDocument from 'pdfkit';

import { BudgetCategory, TransportMode, Visibility } from './itineraries.enums';
import type { CurrencyAmount, ItineraryDetail } from './itineraries.service';
import {
  bidiParagraph,
  cleanPdfText,
  lineStartX,
  type Script,
  splitRuns,
  visualLine,
} from './pdf-text';

export interface PlaceNames {
  cities: Map<string, string>;
  countries: Map<string, string>;
}

export interface PdfActivity {
  time: string | null;
  title: string;
  description: string | null;
  cost: string | null;
}

export interface PdfDay {
  heading: string;
  notes: string | null;
  activities: PdfActivity[];
  budgetEntries: string[];
}

export interface PdfBudgetLine {
  label: string;
  amounts: string[];
}

export interface ItineraryPdfContent {
  title: string;
  details: string[];
  description: string | null;
  credit: string | null;
  days: PdfDay[];
  transportCosts: string[];
  budget: PdfBudgetLine[];
  generatedOn: string;
}

const NO_DAYS = 'No days planned yet.';

const CATEGORY_LABELS: Record<BudgetCategory, string> = {
  [BudgetCategory.FOOD]: 'Food',
  [BudgetCategory.ACCOMMODATION]: 'Accommodation',
  [BudgetCategory.LOCAL_TRANSPORT]: 'Local transport',
  [BudgetCategory.ACTIVITY]: 'Activity',
};

const MODE_LABELS: Record<TransportMode, string> = {
  [TransportMode.FLIGHT]: 'Flight',
  [TransportMode.TRAIN]: 'Train',
  [TransportMode.BUS]: 'Bus',
  [TransportMode.CAR]: 'Car',
  [TransportMode.FERRY]: 'Ferry',
  [TransportMode.OTHER]: 'Other',
};

// Dates are calendar dates (YYYY-MM-DD), so they are formatted in UTC to avoid a shift.
const DATE_FORMAT = new Intl.DateTimeFormat('en-GB', {
  weekday: 'short',
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  timeZone: 'UTC',
});
const SHORT_DATE_FORMAT = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  timeZone: 'UTC',
});

export const formatDate = (date: string): string =>
  DATE_FORMAT.format(new Date(`${date}T00:00:00.000Z`));

// Amounts are stored in minor units; the currency's own number of decimals (EGP 2, JPY 0,
// KWD 3) comes from Intl. The code is shown rather than a symbol: the built-in PDF fonts
// cannot draw symbols such as ₹ or د.إ.
export const formatMoney = ({
  amountMinor,
  currency,
}: CurrencyAmount): string => {
  const format = new Intl.NumberFormat('en', {
    style: 'currency',
    currency,
    currencyDisplay: 'code',
  });
  const digits = format.resolvedOptions().maximumFractionDigits ?? 2;
  return format.format(amountMinor / 10 ** digits).replace(/\s/g, ' ');
};

// Sums amounts per currency, keeping the order in which each currency first appears.
const totalsByCurrency = (amounts: CurrencyAmount[]): CurrencyAmount[] => {
  const totals = new Map<string, number>();
  for (const { currency, amountMinor } of amounts) {
    totals.set(currency, (totals.get(currency) ?? 0) + amountMinor);
  }
  return [...totals].map(([currency, amountMinor]) => ({
    currency,
    amountMinor,
  }));
};

const dayRange = (fromDay: number, toDay: number): string =>
  fromDay === toDay ? `Day ${fromDay}` : `Days ${fromDay}-${toDay}`;

const plural = (count: number, word: string): string =>
  `${count} ${word}${count === 1 ? '' : 's'}`;

export const buildItineraryPdfContent = (
  itinerary: ItineraryDetail,
  names: PlaceNames,
  generatedAt: Date,
): ItineraryPdfContent => {
  // The reference data is seeded, so names should exist; fall back to the id rather than fail.
  const city = (id: string) => names.cities.get(id) ?? id;
  const country = (id: string) => names.countries.get(id) ?? id;
  const { days } = itinerary;

  const dates =
    days.length === 0
      ? `Starts ${formatDate(itinerary.startDate)}`
      : `${formatDate(days[0].date)} - ${formatDate(days[days.length - 1].date)}`;
  const details = [
    `Countries: ${itinerary.countryIds.map(country).join(', ')}`,
    `Dates: ${dates} (${plural(days.length, 'day')})`,
    `Visibility: ${itinerary.visibility === Visibility.PUBLIC ? 'Public' : 'Private'}`,
  ];

  const dayNumbers = new Map(days.map((day) => [day.id, day.dayNumber]));

  const transportCosts = itinerary.transportCosts.map((cost) => {
    const parts = [`${city(cost.fromCityId)} to ${city(cost.toCityId)}`];
    if (cost.mode) parts.push(MODE_LABELS[cost.mode]);
    const dayNumber = cost.dayId ? dayNumbers.get(cost.dayId) : undefined;
    if (dayNumber !== undefined) parts.push(`Day ${dayNumber}`);
    if (cost.description) parts.push(cost.description);
    parts.push(formatMoney(cost));
    return parts.join(' · ');
  });

  const transportTotals = totalsByCurrency(itinerary.transportCosts);
  const budget: PdfBudgetLine[] = itinerary.cityGroups
    .filter((group) => group.budgetSubtotals.length > 0)
    .map((group) => ({
      label: `${city(group.cityId)} (${dayRange(group.fromDay, group.toDay)})`,
      amounts: group.budgetSubtotals.map(formatMoney),
    }));
  if (transportTotals.length > 0) {
    budget.push({
      label: 'Transport',
      amounts: transportTotals.map(formatMoney),
    });
  }
  const grandTotals = totalsByCurrency([
    ...itinerary.cityGroups.flatMap((group) => group.budgetSubtotals),
    ...transportTotals,
  ]);
  if (grandTotals.length > 0) {
    budget.push({ label: 'Total', amounts: grandTotals.map(formatMoney) });
  }

  return {
    title: itinerary.title,
    details,
    description: itinerary.description,
    credit: itinerary.clonedFrom
      ? `Based on "${itinerary.clonedFrom.title}" by ${itinerary.clonedFrom.authorName}`
      : null,
    days: days.map((day) => ({
      heading: `Day ${day.dayNumber} · ${formatDate(day.date)} · ${city(day.cityId)}`,
      notes: day.notes,
      activities: day.activities.map((activity) => ({
        time: activity.startTime,
        title: activity.title,
        description: activity.description,
        cost: activity.cost ? formatMoney(activity.cost) : null,
      })),
      budgetEntries: day.budgetEntries.map((entry) =>
        [CATEGORY_LABELS[entry.category], entry.description, formatMoney(entry)]
          .filter(Boolean)
          .join(' · '),
      ),
    })),
    transportCosts,
    budget,
    generatedOn: SHORT_DATE_FORMAT.format(generatedAt),
  };
};

// An ASCII file name for Content-Disposition: accents are dropped, anything else that is not
// a letter or digit becomes a dash, and an empty result falls back to "itinerary".
export const pdfFileName = (title: string): string => {
  const slug = title
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .slice(0, 60)
    .replace(/^-+|-+$/g, '');
  return `${slug || 'itinerary'}.pdf`;
};

const MARGIN = 50;
const COLOR_TEXT = '#1f2933';
const COLOR_MUTED = '#616e7c';
const COLOR_RULE = '#cbd2d9';

// Noto Sans covers Latin, Greek and Cyrillic; Tajawal covers Arabic. Both are SIL Open Font
// License fonts shipped in ./fonts with OFL.txt (copied to dist by nest-cli.json assets);
// pdfkit embeds only the glyphs a document uses. Tajawal is used rather than Noto Sans
// Arabic because Noto draws several letters (ب ت ن ي, ر ز, ف ق) from one shared dotless
// glyph plus separate dots, and a PDF maps each glyph to one fixed text: copied or searched
// Arabic then comes out with the wrong letters. Tajawal has a glyph per letter form.
const FONT_DIR = join(__dirname, 'fonts');
const FONT_FILES = {
  Sans: 'NotoSans-Regular.ttf',
  'Sans-Bold': 'NotoSans-Bold.ttf',
  Arabic: 'Tajawal-Regular.ttf',
  'Arabic-Bold': 'Tajawal-Bold.ttf',
} as const;
type FontName = keyof typeof FONT_FILES;

let fontBuffers: Map<FontName, Buffer> | null = null;
const loadFonts = (): Map<FontName, Buffer> => {
  fontBuffers ??= new Map(
    (Object.keys(FONT_FILES) as FontName[]).map((name) => [
      name,
      readFileSync(join(FONT_DIR, FONT_FILES[name])),
    ]),
  );
  return fontBuffers;
};

const ARABIC_SCALE = 1.15;

const fontFor = (script: Script, bold: boolean): FontName =>
  script === 'arabic'
    ? bold
      ? 'Arabic-Bold'
      : 'Arabic'
    : bold
      ? 'Sans-Bold'
      : 'Sans';

interface TextStyle {
  bold?: boolean;
  color?: string;
  indent?: number;
}

export const renderItineraryPdf = (
  content: ItineraryPdfContent,
): Promise<Buffer> =>
  new Promise((resolve, reject) => {
    const fonts = loadFonts();
    const doc = new PDFDocument({
      size: 'A4',
      margin: MARGIN,
      bufferPages: true,
      // Without this pdfkit starts every document in Helvetica.
      font: join(FONT_DIR, FONT_FILES.Sans),
      info: {
        Title: cleanPdfText(content.title),
        Creator: 'Doomigo',
        Producer: 'Doomigo',
      },
    });
    for (const [name, buffer] of fonts) doc.registerFont(name, buffer);
    const chunks: Buffer[] = [];
    doc.on('data', (chunk: Buffer) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const width = doc.page.width - MARGIN * 2;
    const bottom = () => doc.page.height - MARGIN;

    // Tajawal looks smaller than Noto Sans at the same size, so Arabic runs are scaled up to
    // match the Latin text on the same line.
    const useFont = (script: Script, bold: boolean, size: number) =>
      doc
        .font(fontFor(script, bold))
        .fontSize(script === 'arabic' ? size * ARABIC_SCALE : size);
    const widthOf = (
      text: string,
      script: Script,
      bold: boolean,
      size: number,
    ) => useFont(script, bold, size).widthOfString(text);
    // Width of logical text: the sum of its runs, each measured in its own font.
    const measure = (text: string, bold: boolean, size: number) =>
      splitRuns(text).reduce(
        (total, run) => total + widthOf(run.text, run.script, bold, size),
        0,
      );
    // pdfkit does not type the current font's metrics; ascender is in 1/1000 em.
    const ascentOf = (script: Script, bold: boolean, size: number) => {
      const font = useFont(script, bold, size) as unknown as {
        _font: { ascender: number };
        _fontSize: number;
      };
      return (font._font.ascender / 1000) * font._fontSize;
    };

    // Greedy word wrap in logical order. Returns [start, end) ranges in UTF-16 code units; a
    // word wider than the line is cut between characters.
    const wrap = (
      text: string,
      maxWidth: number,
      bold: boolean,
      size: number,
    ) => {
      const lines: [number, number][] = [];
      let start = 0;
      while (start < text.length) {
        while (text[start] === ' ') start += 1;
        if (start >= text.length) break;
        let end = -1;
        for (let i = start; i <= text.length;) {
          const space = text.indexOf(' ', i);
          const wordEnd = space === -1 ? text.length : space;
          if (measure(text.slice(start, wordEnd), bold, size) > maxWidth) break;
          end = wordEnd;
          i = wordEnd + 1;
        }
        if (end === -1) {
          end = start + ((text.codePointAt(start) ?? 0) > 0xffff ? 2 : 1);
          while (end < text.length) {
            const next = end + ((text.codePointAt(end) ?? 0) > 0xffff ? 2 : 1);
            if (measure(text.slice(start, next), bold, size) > maxWidth) break;
            end = next;
          }
        }
        lines.push([start, end]);
        start = end;
      }
      return lines;
    };

    // Draws one paragraph. Every line is cut into font runs, put in visual order by the bidi
    // algorithm and drawn on a shared baseline. Right-to-left paragraphs are right-aligned.
    const text = (
      value: string,
      size: number,
      { bold = false, color = COLOR_TEXT, indent = 0 }: TextStyle = {},
    ) => {
      const left = MARGIN + indent;
      const boxWidth = width - indent;
      for (const line of cleanPdfText(value).split('\n')) {
        const paragraph = bidiParagraph(line);
        const ranges = wrap(line, boxWidth, bold, size);
        if (ranges.length === 0) ranges.push([0, 0]);
        for (const [start, end] of ranges) {
          const runs = visualLine(paragraph, start, end);
          const arabic = runs.some((run) => run.script === 'arabic');
          const used: Script[] = arabic ? ['latin', 'arabic'] : ['latin'];
          const lineHeight = Math.max(
            ...used.map((script) =>
              useFont(script, bold, size).currentLineHeight(true),
            ),
          );
          const ascent = Math.max(
            ...used.map((script) => ascentOf(script, bold, size)),
          );
          if (doc.y + lineHeight > bottom()) doc.addPage();

          const top = doc.y;
          const widths = runs.map((run) =>
            widthOf(run.text, run.script, bold, size),
          );
          const total = widths.reduce((sum, runWidth) => sum + runWidth, 0);
          let x = lineStartX(paragraph.rtl, left, boxWidth, total);
          // The glyphs of a right-to-left line are stored in visual order, and a ligature such
          // as لأ maps to its letters in one fixed order. ActualText gives viewers that support
          // it (copy, search, screen readers) the line's real text in reading order.
          if (arabic)
            doc.markContent('Span', { actual: line.slice(start, end) });
          runs.forEach((run, index) => {
            useFont(run.script, bold, size)
              .fillColor(color)
              .text(run.text, x, top + ascent, {
                lineBreak: false,
                baseline: 'alphabetic',
              });
            x += widths[index];
          });
          if (arabic) doc.endMarkedContent();
          doc.x = MARGIN;
          doc.y = top + lineHeight;
        }
      }
    };
    // Starts a new page when a heading would otherwise sit alone at the bottom of one.
    const keepWithNext = (space: number) => {
      if (doc.y + space > bottom()) doc.addPage();
    };
    const rule = () => {
      doc.moveDown(0.3);
      doc
        .moveTo(MARGIN, doc.y)
        .lineTo(MARGIN + width, doc.y)
        .strokeColor(COLOR_RULE)
        .lineWidth(0.5)
        .stroke();
      doc.moveDown(0.5);
    };
    const section = (heading: string) => {
      keepWithNext(60);
      doc.moveDown(0.8);
      text(heading, 14, { bold: true });
      rule();
    };

    text(content.title, 20, { bold: true });
    doc.moveDown(0.3);
    for (const line of content.details) text(line, 10, { color: COLOR_MUTED });
    if (content.credit) text(content.credit, 10, { color: COLOR_MUTED });
    if (content.description) {
      doc.moveDown(0.6);
      text(content.description, 11);
    }

    section('Day by day');
    if (content.days.length === 0) text(NO_DAYS, 11, { color: COLOR_MUTED });
    content.days.forEach((day, index) => {
      keepWithNext(50);
      if (index > 0) doc.moveDown(0.8);
      text(day.heading, 12, { bold: true });
      if (day.notes) text(day.notes, 10, { color: COLOR_MUTED });
      for (const activity of day.activities) {
        doc.moveDown(0.3);
        const time = activity.time ? `${activity.time}  ` : '';
        const cost = activity.cost ? `  (${activity.cost})` : '';
        text(`${time}${activity.title}${cost}`, 10, { bold: true, indent: 12 });
        if (activity.description)
          text(activity.description, 10, { indent: 12 });
      }
      if (day.budgetEntries.length > 0) {
        doc.moveDown(0.3);
        text('Budget', 10, { bold: true, color: COLOR_MUTED, indent: 12 });
        for (const entry of day.budgetEntries) {
          text(`- ${entry}`, 10, { color: COLOR_MUTED, indent: 12 });
        }
      }
    });

    if (content.transportCosts.length > 0) {
      section('Transport between cities');
      for (const line of content.transportCosts) text(line, 10);
    }

    if (content.budget.length > 0) {
      section('Budget summary');
      text(
        'Amounts are shown in the currency they were entered in; they are not converted.',
        9,
        {
          color: COLOR_MUTED,
        },
      );
      doc.moveDown(0.3);
      for (const line of content.budget) {
        text(`${line.label}: ${line.amounts.join(', ')}`, 10, {
          bold: line.label === 'Total',
        });
      }
    }

    // Footer on every page. The bottom margin is lifted while writing so that pdfkit does
    // not treat the footer as overflowing and add a page.
    const pages = doc.bufferedPageRange();
    for (let i = 0; i < pages.count; i += 1) {
      doc.switchToPage(pages.start + i);
      doc.page.margins.bottom = 0;
      useFont('latin', false, 8)
        .fillColor(COLOR_MUTED)
        .text(
          `Generated by Doomigo on ${content.generatedOn} · Page ${i + 1} of ${pages.count}`,
          MARGIN,
          doc.page.height - MARGIN + 15,
          { width, align: 'center', lineBreak: false },
        );
      doc.page.margins.bottom = MARGIN;
    }
    doc.end();
  });
