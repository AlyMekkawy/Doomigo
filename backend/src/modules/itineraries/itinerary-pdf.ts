// ITN-28: export or print an itinerary as PDF.
// buildItineraryPdfContent turns the owner's itinerary (ITN-03) into plain lines of text and
// is pure, so the content is unit tested without parsing a PDF; renderItineraryPdf only lays
// those lines out with pdfkit.
import PDFDocument from 'pdfkit';

import { BudgetCategory, TransportMode, Visibility } from './itineraries.enums';
import type { CurrencyAmount, ItineraryDetail } from './itineraries.service';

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

// The built-in Helvetica only covers the WinAnsi character set (Latin-1 plus a few
// punctuation marks); anything else would be drawn as garbage, so it is replaced with "?".
// The "u" flag makes a character outside the Basic Multilingual Plane (an emoji) one "?".
const NOT_WIN_ANSI = /[^\n\x20-\x7e\xa0-\xff€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ]/gu;
export const toPdfText = (text: string): string =>
  text.replace(/\r\n?/g, '\n').replace(/\t/g, ' ').replace(NOT_WIN_ANSI, '?');

const MARGIN = 50;
const COLOR_TEXT = '#1f2933';
const COLOR_MUTED = '#616e7c';
const COLOR_RULE = '#cbd2d9';

export const renderItineraryPdf = (
  content: ItineraryPdfContent,
): Promise<Buffer> =>
  new Promise((resolve, reject) => {
    const doc = new PDFDocument({
      size: 'A4',
      margin: MARGIN,
      bufferPages: true,
      info: {
        Title: toPdfText(content.title),
        Creator: 'Doomigo',
        Producer: 'Doomigo',
      },
    });
    const chunks: Buffer[] = [];
    doc.on('data', (chunk: Buffer) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const width = doc.page.width - MARGIN * 2;
    const bottom = () => doc.page.height - MARGIN;
    // indent shifts the whole paragraph, so wrapped lines stay aligned under the first one.
    const text = (
      value: string,
      size: number,
      {
        bold = false,
        color = COLOR_TEXT,
        indent = 0,
      }: { bold?: boolean; color?: string; indent?: number } = {},
    ) =>
      doc
        .font(bold ? 'Helvetica-Bold' : 'Helvetica')
        .fontSize(size)
        .fillColor(color)
        .text(toPdfText(value), MARGIN + indent, doc.y, {
          width: width - indent,
        });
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
      doc
        .font('Helvetica')
        .fontSize(8)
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
