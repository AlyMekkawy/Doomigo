import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import PDFDocument from 'pdfkit';

import { CabinClass } from '../../common/enums/shared.enums';
import {
  Script,
  bidiParagraph,
  cleanPdfText,
  splitRuns,
  visualLine,
} from '../itineraries/pdf-text';
import { PassengerType, TripDirection } from './flight-bookings.enums';

// FLT-23: "offer a downloadable e-ticket (PDF)". The content is built by a pure function from the
// booking's snapshots (so it is unit tested without parsing a PDF); renderETicketPdf only lays
// it out, in the frontend's design system (frontend/.agents/DESIGN.md: ticket stub, flight path).
// It reuses the itinerary PDF's Arabic/bidi text helpers (ITN-28), so passenger names in Arabic
// print correctly.

export interface ETicketSource {
  bookingReference: string;
  confirmedAt: Date;
  segments: {
    direction: TripDirection;
    cabinClass: CabinClass;
    airlineName: string;
    flightNumber: string;
    originAirportId: string;
    // Absent when the airport is no longer in the reference data.
    originAirportName?: string;
    destinationAirportId: string;
    destinationAirportName?: string;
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

interface FlightEnd {
  time: string;
  code: string;
  airport: string;
}

export interface ETicketContent {
  title: string;
  reference: string;
  issued: string;
  flights: {
    heading: string;
    date: string;
    departure: FlightEnd;
    // daysLater: "+1" when it lands on the next local date, else empty.
    arrival: FlightEnd & { daysLater: string };
    airline: string;
    flightNumber: string;
    cabin: string;
  }[];
  seatColumns: string[];
  passengers: {
    name: string;
    type: string;
    document: string;
    ticket: string;
    // One per seat column; chosen is false for "On lap" and "Not chosen".
    seats: { label: string; chosen: boolean }[];
    bags: string[];
  }[];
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

const formatDate = (date: Date, options: Intl.DateTimeFormatOptions): string =>
  new Intl.DateTimeFormat('en-GB', {
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC',
    ...options,
  })
    .format(date)
    .replace(',', '');

// The calendar day of a local time such as "2026-12-01T10:30", as a UTC midnight.
const localDay = (local: string): Date =>
  new Date(`${local.slice(0, 10)}T00:00:00.000Z`);

const daysLater = (departure: string, arrival: string): string => {
  const days =
    (localDay(arrival).getTime() - localDay(departure).getTime()) / 86_400_000;
  // Negative when the flight crosses the date line eastwards.
  return days === 0 ? '' : `${days > 0 ? '+' : ''}${days}`;
};

const formatAmount = (minor: number, currency: string): string =>
  `${currency} ${(minor / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const titleCase = (value: string): string =>
  value
    .toLowerCase()
    .split('_')
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ');

export const buildETicketContent = (source: ETicketSource): ETicketContent => {
  const directions = source.segments.map((segment) => segment.direction);
  const roundTrip = directions.length > 1;
  const short = (direction: TripDirection) =>
    direction === TripDirection.OUTBOUND ? 'out' : 'back';
  return {
    title: 'E-ticket',
    reference: source.bookingReference,
    issued: `Issued ${formatDate(source.confirmedAt, { month: 'long' })}`,
    flights: source.segments.map((segment) => ({
      heading: DIRECTION_LABEL[segment.direction],
      date: formatDate(localDay(segment.departure.local), {
        weekday: 'short',
        month: 'short',
      }),
      departure: {
        time: segment.departure.local.slice(11, 16),
        code: segment.originAirportId,
        airport: segment.originAirportName ?? '',
      },
      arrival: {
        time: segment.arrival.local.slice(11, 16),
        code: segment.destinationAirportId,
        airport: segment.destinationAirportName ?? '',
        daysLater: daysLater(segment.departure.local, segment.arrival.local),
      },
      airline: segment.airlineName,
      flightNumber: segment.flightNumber,
      cabin: titleCase(segment.cabinClass),
    })),
    seatColumns: directions.map((direction) =>
      roundTrip ? `Seat ${short(direction)}` : 'Seat',
    ),
    passengers: source.passengers.map((passenger) => {
      const bags = directions.flatMap((direction) =>
        passenger.extraBags
          .filter((each) => each.direction === direction && each.count > 0)
          .map(
            (each) =>
              `${roundTrip ? `${titleCase(short(direction))} ` : ''}${each.count} × ${each.weightKgPerBag} kg`,
          ),
      );
      return {
        name: passenger.fullName,
        type: PASSENGER_LABEL[passenger.passengerType],
        document: passenger.documentNumber,
        ticket: passenger.ticketNumber,
        seats: directions.map((direction) => {
          const seat = passenger.seats[direction];
          if (seat) return { label: seat, chosen: true };
          return {
            label:
              passenger.passengerType === PassengerType.INFANT
                ? 'On lap'
                : 'Not chosen',
            chosen: false,
          };
        }),
        bags: bags.length > 0 ? bags : ['None'],
      };
    }),
    total: formatAmount(source.totalMinor, source.currency),
  };
};

// ---------- Rendering ----------

// The layout is in CSS pixels, as in the design (A4 = 794 × 1123); each page is scaled to points.
const PX = 0.75;
const PAGE_WIDTH = 794;
const PAGE_HEIGHT = 1123;
const MARGIN = 40;
const WIDTH = PAGE_WIDTH - MARGIN * 2;
const FOOTER_TOP = PAGE_HEIGHT - MARGIN - 18;
// The passenger table and the total end above this line; the rest goes to the next page.
const CONTENT_BOTTOM = FOOTER_TOP - 24;
const TOTAL_HEIGHT = 44;
const STUB_WIDTH = 160;
const CARD_PADDING = 28;

// frontend/src/styles/tokens.css
const COLOR = {
  paper: '#FAF3E7',
  card: '#FFFDF8',
  hairline: '#E6E0D4',
  divider: '#C9C8C4',
  text: '#1F2A4A',
  muted: '#5B6478',
  accent: '#C2410C',
};

const ARABIC_SCALE = 1.15;

// Lucide "plane", as in the frontend's Icon; 24 × 24, pointing up and to the right.
const PLANE =
  'M17.8 19.2 16 11l3.5-3.5C21 6 21.5 4 21 3c-1-.5-3 0-4.5 1.5L13 8 4.8 6.2c-.5-.1-.9.1-1.1.5l-.3.5c-.2.5-.1 1 .3 1.3L9 12l-2 3H4l-1 1 3 2 2 3 1-1v-3l3-2 3.5 5.3c.3.4.8.5 1.3.3l.5-.2c.4-.3.6-.7.5-1.2z';

// Copied to dist by nest-cli.json assets; the fonts' licences are in OFL.txt beside them.
const FONT_DIR = join(__dirname, '..', 'itineraries', 'fonts');
const IMAGE_DIR = join(__dirname, 'e-ticket-images');
const FONT_FILES = {
  regular: 'InstrumentSans-Regular.ttf',
  medium: 'InstrumentSans-Medium.ttf',
  bold: 'InstrumentSans-SemiBold.ttf',
  code: 'JetBrainsMono-Regular.ttf',
  'code-bold': 'JetBrainsMono-SemiBold.ttf',
  // Characters the design's fonts do not have (Greek and Cyrillic names) and Arabic.
  fallback: 'NotoSans-Regular.ttf',
  'fallback-bold': 'NotoSans-Bold.ttf',
  arabic: 'Tajawal-Regular.ttf',
  'arabic-bold': 'Tajawal-Bold.ttf',
} as const;
type FontName = keyof typeof FONT_FILES;
type Weight = 'regular' | 'medium' | 'bold' | 'code' | 'code-bold';

interface Assets {
  fonts: Map<FontName, Buffer>;
  wordmark: Buffer;
  wingo: Buffer;
}

let assets: Assets | null = null;
const loadAssets = (): Assets => {
  assets ??= {
    fonts: new Map(
      (Object.keys(FONT_FILES) as FontName[]).map((name) => [
        name,
        readFileSync(join(FONT_DIR, FONT_FILES[name])),
      ]),
    ),
    wordmark: readFileSync(join(IMAGE_DIR, 'wordmark.png')),
    wingo: readFileSync(join(IMAGE_DIR, 'confirmed.png')),
  };
  return assets;
};

interface TextStyle {
  size: number;
  lineHeight: number;
  weight?: Weight;
  color?: string;
  align?: 'left' | 'right';
  // Letter spacing in em.
  tracking?: number;
}

const LABEL: TextStyle = { size: 13, lineHeight: 18, color: COLOR.muted };
const BODY: TextStyle = { size: 14, lineHeight: 20 };
const CODE: TextStyle = { ...BODY, weight: 'code' };
const VALUE: TextStyle = { size: 15, lineHeight: 20, weight: 'bold' };

export const renderETicketPdf = (content: ETicketContent): Promise<Buffer> =>
  new Promise((resolve, reject) => {
    const { fonts, wordmark, wingo } = loadAssets();
    const doc = new PDFDocument({
      size: 'A4',
      margin: 0,
      autoFirstPage: false,
      bufferPages: true,
      // Without this pdfkit starts every document in Helvetica.
      font: join(FONT_DIR, FONT_FILES.regular),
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

    // pdfkit does not type the current font: its metrics (1/1000 em) and its fontkit font.
    const currentFont = () =>
      (
        doc as unknown as {
          _font: {
            ascender: number;
            descender: number;
            font: { hasGlyphForCodePoint(code: number): boolean };
          };
        }
      )._font;

    const useFont = (
      run: { text: string; script: Script },
      { size, weight = 'regular' }: TextStyle,
    ) => {
      const bold = weight !== 'regular' && weight !== 'code';
      if (run.script === 'arabic')
        return doc
          .font(bold ? 'arabic-bold' : 'arabic')
          .fontSize(size * ARABIC_SCALE);
      doc.font(weight).fontSize(size);
      const { font } = currentFont();
      const covered = Array.from(run.text).every((char) =>
        font.hasGlyphForCodePoint(char.codePointAt(0) ?? 0),
      );
      return covered ? doc : doc.font(bold ? 'fallback-bold' : 'fallback');
    };
    const spacing = ({ size, tracking = 0 }: TextStyle) => ({
      characterSpacing: size * tracking,
    });
    const measure = (text: string, style: TextStyle) =>
      splitRuns(text).reduce(
        (total, run) =>
          total + useFont(run, style).widthOfString(run.text, spacing(style)),
        0,
      );

    // Greedy word wrap in logical order, as [start, end) ranges; a word wider than the line is
    // cut between characters.
    const wrap = (text: string, style: TextStyle, maxWidth: number) => {
      const lines: [number, number][] = [];
      const fits = (from: number, to: number) =>
        measure(text.slice(from, to), style) <= maxWidth;
      let start = 0;
      for (const { 0: word, index } of text.matchAll(/\S+/g)) {
        const end = index + word.length;
        const last = lines[lines.length - 1];
        if (last && fits(last[0], end)) {
          last[1] = end;
          continue;
        }
        start = index;
        for (let i = index; i < end;) {
          const next = i + ((text.codePointAt(i) ?? 0) > 0xffff ? 2 : 1);
          if (i > start && !fits(start, next)) {
            lines.push([start, i]);
            start = i;
          }
          i = next;
        }
        lines.push([start, end]);
      }
      return lines;
    };

    // Draws text in a box and returns its height. x is the box's left edge, or its right edge
    // when aligned right. Each line's font runs are in visual order (bidi) on one baseline.
    const text = (
      value: string,
      x: number,
      y: number,
      maxWidth: number,
      style: TextStyle,
    ): number => {
      const { size, lineHeight, color = COLOR.text, align = 'left' } = style;
      const paragraph = bidiParagraph(cleanPdfText(value).replace(/\n/g, ' '));
      const lines = wrap(paragraph.text, style, maxWidth);
      lines.forEach(([start, end], index) => {
        const runs = visualLine(paragraph, start, end);
        const widths = runs.map((run) =>
          useFont(run, style).widthOfString(run.text, spacing(style)),
        );
        let left =
          align === 'right'
            ? x - widths.reduce((sum, each) => sum + each, 0)
            : x;
        // As a browser does: the font's ascent and descent centred in the line height.
        doc.font(style.weight ?? 'regular');
        const { ascender, descender } = currentFont();
        const baseline =
          y +
          index * lineHeight +
          lineHeight / 2 +
          ((ascender + descender) / 2000) * size;
        // As in the itinerary PDF: Arabic glyphs are stored in visual order and ligatures (e.g.
        // الله) map to fixed text, so ActualText gives copy and search the line's real text.
        const arabic = runs.some((run) => run.script === 'arabic');
        if (arabic)
          doc.markContent('Span', { actual: paragraph.text.slice(start, end) });
        runs.forEach((run, i) => {
          useFont(run, style)
            .fillColor(color)
            .text(run.text, left, baseline, {
              lineBreak: false,
              baseline: 'alphabetic',
              ...spacing(style),
            });
          left += widths[i];
        });
        if (arabic) doc.endMarkedContent();
      });
      return lines.length * lineHeight;
    };

    const rule = (y: number, color: string) =>
      doc
        .moveTo(MARGIN, y)
        .lineTo(MARGIN + WIDTH, y)
        .lineWidth(1)
        .strokeColor(color)
        .stroke();
    const dashed = (x1: number, y1: number, x2: number, y2: number) =>
      doc
        .moveTo(x1, y1)
        .lineTo(x2, y2)
        .lineWidth(2)
        .dash(6, { space: 4 })
        .strokeColor(COLOR.divider)
        .stroke()
        .undash();

    const addPage = () => {
      doc.addPage();
      doc.scale(PX);
      doc.rect(0, 0, PAGE_WIDTH + 1, PAGE_HEIGHT + 1).fill(COLOR.paper);
      // The wordmark's image has a soft margin: 8px left of the margin lines its letters up.
      doc.image(wordmark, MARGIN - 8, MARGIN, { width: 140 });
    };

    // One flight as a ticket stub: the trip, a perforation, then the flight number and cabin.
    const flightCard = (
      flight: ETicketContent['flights'][number],
      top: number,
    ): number => {
      const tear = MARGIN + WIDTH - STUB_WIDTH;
      const left = MARGIN + CARD_PADDING;
      const right = tear - CARD_PADDING;
      const half = (right - left - 24) / 2;
      const stubLeft = tear + 22;
      const stubWidth = STUB_WIDTH - 22 - 16;

      // Measured first: names may wrap, and the card is drawn under them.
      const heightOf = (value: string, style: TextStyle, width: number) =>
        wrap(cleanPdfText(value), style, width).length * style.lineHeight;
      const tripHeight =
        110 +
        22 +
        Math.max(
          heightOf(flight.departure.airport, LABEL, half),
          heightOf(flight.arrival.airport, LABEL, half),
        );
      const airlineHeight = heightOf(flight.airline, LABEL, stubWidth);
      const cabinTop = 25 + airlineHeight + 4 + 20 + 16;
      const stubHeight =
        cabinTop + 22 + heightOf(flight.cabin, VALUE, stubWidth);
      const height = Math.max(tripHeight, stubHeight) + 25;

      doc.save();
      doc.roundedRect(MARGIN, top, WIDTH, height, 18).clip();
      doc.rect(MARGIN, top, WIDTH, height).fill(COLOR.card);
      dashed(tear, top, tear, top + height);
      for (const y of [top, top + height])
        doc
          .circle(tear, y, 11)
          .lineWidth(1)
          .fillAndStroke(COLOR.paper, COLOR.hairline);
      doc.restore();
      doc
        .roundedRect(MARGIN, top, WIDTH, height, 18)
        .lineWidth(1)
        .strokeColor(COLOR.hairline)
        .stroke();

      const heading: TextStyle = { size: 16, lineHeight: 22, weight: 'bold' };
      text(flight.heading, left, top + 25, half, heading);
      text(
        flight.date,
        left + measure(flight.heading, heading) + 12,
        top + 26,
        half,
        BODY,
      );

      const time: TextStyle = {
        size: 36,
        lineHeight: 40,
        weight: 'medium',
        tracking: -0.03,
      };
      const later: TextStyle = {
        size: 14,
        lineHeight: 20,
        weight: 'bold',
        color: COLOR.accent,
      };
      const laterWidth = flight.arrival.daysLater
        ? measure(flight.arrival.daysLater, later) + 3
        : 0;
      text(flight.departure.time, left, top + 63, half, time);
      text(flight.arrival.time, right - laterWidth, top + 63, half, {
        ...time,
        align: 'right',
      });
      text(flight.arrival.daysLater, right, top + 63, half, {
        ...later,
        align: 'right',
      });

      // The flight path: dashed (still ahead), with the plane in the middle.
      const pathLeft = left + measure(flight.departure.time, time) + 20;
      const pathRight =
        right - laterWidth - measure(flight.arrival.time, time) - 20;
      const middle = (pathLeft + pathRight) / 2;
      const pathY = top + 83;
      dashed(pathLeft, pathY, middle - 20, pathY);
      dashed(middle + 20, pathY, pathRight, pathY);
      doc
        .save()
        .translate(middle, pathY)
        .rotate(45)
        .scale(20 / 24)
        .translate(-12, -12)
        .path(PLANE)
        .lineWidth(2)
        .lineCap('round')
        .lineJoin('round')
        .strokeColor(COLOR.text)
        .stroke()
        .restore();

      const code: TextStyle = { size: 16, lineHeight: 22, weight: 'code-bold' };
      for (const [end, x, align] of [
        [flight.departure, left, 'left'],
        [flight.arrival, right, 'right'],
      ] as const) {
        text(end.code, x, top + 110, half, { ...code, align });
        text(end.airport, x, top + 132, half, { ...LABEL, align });
      }

      text(flight.airline, stubLeft, top + 25, stubWidth, LABEL);
      text(
        flight.flightNumber,
        stubLeft,
        top + 25 + airlineHeight + 4,
        stubWidth,
        { ...VALUE, weight: 'code-bold' },
      );
      text('Cabin', stubLeft, top + cabinTop, stubWidth, LABEL);
      text(flight.cabin, stubLeft, top + cabinTop + 22, stubWidth, VALUE);
      return height;
    };

    const seatWidth = content.seatColumns.length > 1 ? 0.12 : 0.14;
    const columns = [
      {
        label: 'Passenger',
        share: content.seatColumns.length > 1 ? 0.27 : 0.3,
      },
      {
        label: 'Document',
        share: content.seatColumns.length > 1 ? 0.15 : 0.18,
      },
      { label: 'Ticket', share: content.seatColumns.length > 1 ? 0.16 : 0.18 },
      ...content.seatColumns.map((label) => ({ label, share: seatWidth })),
      {
        label: 'Extra bags',
        share: content.seatColumns.length > 1 ? 0.18 : 0.2,
      },
    ].map(({ label, share }) => ({ label, width: share * WIDTH }));
    const columnLeft = columns.map(
      (_, index) =>
        MARGIN +
        columns.slice(0, index).reduce((sum, each) => sum + each.width, 0),
    );

    const tableHead = (top: number): number => {
      columns.forEach(({ label, width }, index) =>
        text(label, columnLeft[index], top, width - 12, LABEL),
      );
      rule(top + 26, COLOR.divider);
      return top + 27;
    };

    const cellsOf = (
      passenger: ETicketContent['passengers'][number],
    ): [string, TextStyle][][] => [
      [
        [passenger.name, VALUE],
        [passenger.type, LABEL],
      ],
      [[passenger.document, CODE]],
      [[passenger.ticket, CODE]],
      ...passenger.seats.map((seat): [string, TextStyle][] => [
        [seat.label, seat.chosen ? { ...CODE, weight: 'code-bold' } : BODY],
      ]),
      passenger.bags.map((bag): [string, TextStyle] => [bag, BODY]),
    ];

    addPage();
    text(content.title, MARGIN, 130, 500, {
      size: 48,
      lineHeight: 52,
      weight: 'medium',
      tracking: -0.035,
    });
    text('Booking reference', MARGIN, 200, 500, LABEL);
    text(content.reference, MARGIN, 222, 500, {
      size: 24,
      lineHeight: 24,
      weight: 'code-bold',
    });
    doc.image(wingo, MARGIN + WIDTH - 136, 110, { width: 136 });

    let y = 278;
    for (const flight of content.flights) y += flightCard(flight, y) + 20;

    y = tableHead(y + 20);
    content.passengers.forEach((passenger, index) => {
      const cells = cellsOf(passenger);
      const last = index === content.passengers.length - 1;
      const height =
        21 +
        Math.max(
          ...cells.map((lines, column) =>
            lines.reduce(
              (sum, [value, style]) =>
                sum +
                wrap(cleanPdfText(value), style, columns[column].width - 12)
                  .length *
                  style.lineHeight,
              0,
            ),
          ),
        );
      // The total stays with the last passenger.
      if (y + height + (last ? TOTAL_HEIGHT : 0) > CONTENT_BOTTOM) {
        addPage();
        text(content.reference, MARGIN + WIDTH, MARGIN + 11, 300, {
          ...VALUE,
          weight: 'code-bold',
          align: 'right',
        });
        y = tableHead(MARGIN + 42 + 40);
      }
      cells.forEach((lines, column) => {
        let cellY = y + 10;
        for (const [value, style] of lines)
          cellY += text(
            value,
            columnLeft[column],
            cellY,
            columns[column].width - 12,
            style,
          );
      });
      y += height;
      rule(y - 0.5, last ? COLOR.divider : COLOR.hairline);
    });

    text('Total paid', MARGIN, y + 18, 300, { ...VALUE, lineHeight: 24 });
    text(content.total, MARGIN + WIDTH, y + 16, 400, {
      size: 22,
      lineHeight: 28,
      weight: 'bold',
      align: 'right',
    });

    const pages = doc.bufferedPageRange().count;
    for (let page = 0; page < pages; page += 1) {
      doc.switchToPage(page);
      if (page === pages - 1)
        text(
          `${content.issued}. Flight times are local to each airport. Carry the travel document listed next to each passenger.`,
          MARGIN,
          FOOTER_TOP - (pages > 1 ? 18 : 0),
          WIDTH,
          LABEL,
        );
      if (pages > 1)
        text(`Page ${page + 1} of ${pages}`, MARGIN, FOOTER_TOP, WIDTH, LABEL);
    }
    doc.end();
  });
