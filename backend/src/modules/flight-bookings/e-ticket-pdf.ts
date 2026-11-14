import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import PDFDocument from 'pdfkit';

import { CabinClass } from '../../common/enums/shared.enums';
import {
  Script,
  bidiParagraph,
  cleanPdfText,
  lineStartX,
  visualLine,
} from '../itineraries/pdf-text';
import { PassengerType, TripDirection } from './flight-bookings.enums';

// FLT-23: "offer a downloadable e-ticket (PDF)". The content is built by a pure function from the
// booking's snapshots (so it is unit tested without parsing a PDF); renderETicketPdf only lays
// it out. It reuses the itinerary PDF's embedded fonts and its Arabic/bidi text helpers (ITN-28),
// so passenger names in Arabic print correctly.

export interface ETicketSource {
  bookingReference: string;
  confirmedAt: Date;
  segments: {
    direction: TripDirection;
    cabinClass: CabinClass;
    airlineName: string;
    airlineCode: string;
    flightNumber: string;
    originAirportId: string;
    destinationAirportId: string;
    // GEN-06: each time in its airport's local time zone.
    departure: { local: string; timeZone: string; utcOffset: string };
    arrival: { local: string; timeZone: string; utcOffset: string };
  }[];
  passengers: {
    fullName: string;
    passengerType: PassengerType;
    documentNumber: string;
    ticketNumber: string;
    extraBags: {
      direction: TripDirection;
      count: number;
      weightKgPerBag: number;
    }[];
    // FLT-28: the chosen seat per direction, if any.
    seats: Partial<Record<TripDirection, string>>;
  }[];
  totalMinor: number;
  currency: string;
}

export interface ETicketContent {
  title: string;
  reference: string;
  issued: string;
  flights: { heading: string; lines: string[] }[];
  passengers: { heading: string; lines: string[] }[];
  total: string;
}

const DIRECTION_LABEL: Record<TripDirection, string> = {
  [TripDirection.OUTBOUND]: 'Outbound',
  [TripDirection.RETURN]: 'Return',
};

const PASSENGER_LABEL: Record<PassengerType, string> = {
  [PassengerType.ADULT]: 'Adult',
  [PassengerType.CHILD]: 'Child',
  [PassengerType.INFANT]: 'Infant',
};

// "2026-12-01T10:30" in Africa/Cairo (UTC+02:00) -> "1 Dec 2026, 10:30 (Africa/Cairo, UTC+02:00)".
const formatLocal = (time: {
  local: string;
  timeZone: string;
  utcOffset: string;
}): string => {
  const [date, clock] = time.local.split('T');
  const day = new Intl.DateTimeFormat('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(`${date}T00:00:00.000Z`));
  return `${day}, ${clock.slice(0, 5)} (${time.timeZone}, UTC${time.utcOffset})`;
};

const formatAmount = (minor: number, currency: string): string =>
  `${currency} ${(minor / 100).toFixed(2)}`;

const titleCase = (value: string): string =>
  value
    .toLowerCase()
    .split('_')
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ');

export const buildETicketContent = (source: ETicketSource): ETicketContent => {
  const directions = source.segments.map((segment) => segment.direction);
  return {
    title: 'E-ticket',
    reference: `Booking reference ${source.bookingReference}`,
    issued: `Issued ${source.confirmedAt.toISOString().slice(0, 10)}`,
    flights: source.segments.map((segment) => ({
      heading: `${DIRECTION_LABEL[segment.direction]}: ${segment.airlineCode} ${segment.flightNumber} · ${segment.airlineName}`,
      lines: [
        `${segment.originAirportId} to ${segment.destinationAirportId} · ${titleCase(segment.cabinClass)}`,
        `Departs ${formatLocal(segment.departure)}`,
        `Arrives ${formatLocal(segment.arrival)}`,
      ],
    })),
    passengers: source.passengers.map((passenger) => ({
      // The type first, so every heading reads left to right even for an Arabic name (the name
      // itself is still laid out right to left).
      heading: `${PASSENGER_LABEL[passenger.passengerType]}: ${passenger.fullName}`,
      lines: [
        `Ticket ${passenger.ticketNumber} · Document ${passenger.documentNumber}`,
        ...directions.map((direction) => {
          const bags = passenger.extraBags.find(
            (each) => each.direction === direction,
          );
          const seat = passenger.seats[direction];
          return [
            `${DIRECTION_LABEL[direction]}: seat ${seat ?? (passenger.passengerType === PassengerType.INFANT ? 'on lap' : 'not chosen')}`,
            bags
              ? `${bags.count} extra bag${bags.count === 1 ? '' : 's'} (up to ${bags.weightKgPerBag} kg each)`
              : 'no extra bags',
          ].join(' · ');
        }),
      ],
    })),
    total: `Total paid: ${formatAmount(source.totalMinor, source.currency)}`,
  };
};

// ---------- Rendering ----------

const MARGIN = 50;
const COLOR_TEXT = '#1f2933';
const COLOR_MUTED = '#616e7c';
const COLOR_RULE = '#cbd2d9';
const ARABIC_SCALE = 1.15;

// The itinerary PDF's fonts (OFL, copied to dist with it by nest-cli.json assets).
const FONT_DIR = join(__dirname, '..', 'itineraries', 'fonts');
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

const fontFor = (script: Script, bold: boolean): FontName =>
  script === 'arabic'
    ? bold
      ? 'Arabic-Bold'
      : 'Arabic'
    : bold
      ? 'Sans-Bold'
      : 'Sans';

export const renderETicketPdf = (content: ETicketContent): Promise<Buffer> =>
  new Promise((resolve, reject) => {
    const fonts = loadFonts();
    const doc = new PDFDocument({
      size: 'A4',
      margin: MARGIN,
      font: join(FONT_DIR, FONT_FILES.Sans),
      info: {
        Title: `${content.title} ${content.reference}`,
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
    const useFont = (script: Script, bold: boolean, size: number) =>
      doc
        .font(fontFor(script, bold))
        .fontSize(script === 'arabic' ? size * ARABIC_SCALE : size);

    // One line of mixed Latin/Arabic text, its runs in visual order (bidi), right-aligned when
    // it reads right to left. E-ticket lines are short, so they are not wrapped.
    const line = (
      value: string,
      size: number,
      { bold = false, color = COLOR_TEXT } = {},
    ) => {
      const text = cleanPdfText(value).replace(/\n/g, ' ');
      const paragraph = bidiParagraph(text);
      const runs = visualLine(paragraph);
      const used: Script[] = runs.some((run) => run.script === 'arabic')
        ? ['latin', 'arabic']
        : ['latin'];
      const lineHeight = Math.max(
        ...used.map((script) =>
          useFont(script, bold, size).currentLineHeight(true),
        ),
      );
      // All runs share one baseline (pdfkit does not type the font's ascender, in 1/1000 em).
      const ascent = Math.max(
        ...used.map((script) => {
          const font = useFont(script, bold, size) as unknown as {
            _font: { ascender: number };
            _fontSize: number;
          };
          return (font._font.ascender / 1000) * font._fontSize;
        }),
      );
      if (doc.y + lineHeight > doc.page.height - MARGIN) doc.addPage();
      const widths = runs.map((run) =>
        useFont(run.script, bold, size).widthOfString(run.text),
      );
      let x = lineStartX(
        paragraph.rtl,
        MARGIN,
        width,
        widths.reduce((sum, each) => sum + each, 0),
      );
      const top = doc.y;
      // As in the itinerary PDF: Arabic glyphs are stored in visual order and ligatures (e.g.
      // الله) map to fixed text, so ActualText gives copy and search the line's real text.
      const arabic = used.includes('arabic');
      if (arabic) doc.markContent('Span', { actual: text });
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
    };
    const rule = () => {
      doc.moveDown(0.4);
      doc
        .moveTo(MARGIN, doc.y)
        .lineTo(MARGIN + width, doc.y)
        .strokeColor(COLOR_RULE)
        .lineWidth(0.5)
        .stroke();
      doc.moveDown(0.6);
    };

    line(content.title, 22, { bold: true });
    line(content.reference, 14, { bold: true });
    line(content.issued, 10, { color: COLOR_MUTED });
    rule();

    line('Flights', 14, { bold: true });
    doc.moveDown(0.3);
    for (const flight of content.flights) {
      line(flight.heading, 11, { bold: true });
      for (const each of flight.lines) line(each, 10);
      doc.moveDown(0.5);
    }
    rule();

    line('Passengers', 14, { bold: true });
    doc.moveDown(0.3);
    for (const passenger of content.passengers) {
      line(passenger.heading, 11, { bold: true });
      for (const each of passenger.lines)
        line(each, 10, { color: COLOR_MUTED });
      doc.moveDown(0.5);
    }
    rule();

    line(content.total, 12, { bold: true });
    doc.end();
  });
