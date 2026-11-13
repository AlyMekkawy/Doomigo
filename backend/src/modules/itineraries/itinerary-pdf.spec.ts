import { PDFParse } from 'pdf-parse';

import { BudgetCategory, TransportMode, Visibility } from './itineraries.enums';
import type { ItineraryDayView, ItineraryDetail } from './itineraries.service';
import {
  buildItineraryPdfContent,
  formatDate,
  formatMoney,
  pdfFileName,
  renderItineraryPdf,
} from './itinerary-pdf';

// ITN-28: the PDF content is built by a pure function and tested here line by line; the
// renderer is checked by reading the text back out of the generated PDF.

const GENERATED_AT = new Date('2026-11-13T10:00:00.000Z');
const NAMES = {
  cities: new Map([
    ['cairo', 'Cairo'],
    ['dubai', 'Dubai'],
  ]),
  countries: new Map([
    ['EG', 'Egypt'],
    ['AE', 'United Arab Emirates'],
  ]),
};

const day = (
  dayNumber: number,
  cityId: string,
  extra: Partial<ItineraryDayView> = {},
): ItineraryDayView => ({
  id: `day-${dayNumber}`,
  dayNumber,
  date: `2026-12-0${dayNumber}`,
  cityId,
  notes: null,
  activities: [],
  budgetEntries: [],
  ...extra,
});

const itinerary = (
  overrides: Partial<ItineraryDetail> = {},
): ItineraryDetail => ({
  id: 'itinerary-id',
  title: 'Cairo and Dubai',
  description: null,
  countryIds: ['EG', 'AE'],
  startDate: '2026-12-01',
  visibility: Visibility.PRIVATE,
  publishedAt: null,
  displayCurrency: 'EGP',
  days: [],
  cityGroups: [],
  transportCosts: [],
  clonedFrom: null,
  createdAt: GENERATED_AT,
  updatedAt: GENERATED_AT,
  ...overrides,
});

const fullItinerary = (): ItineraryDetail =>
  itinerary({
    description: 'Pyramids, then the desert.',
    visibility: Visibility.PUBLIC,
    days: [
      day(1, 'cairo', {
        notes: 'Arrive early',
        activities: [
          {
            id: 'a1',
            title: 'Giza Pyramids',
            description: 'Inside ticket',
            attractionId: null,
            startTime: '09:00',
            cost: { amountMinor: 70000, currency: 'EGP' },
            images: [],
          },
          {
            id: 'a2',
            title: 'Nile cruise',
            description: null,
            attractionId: null,
            startTime: null,
            cost: null,
            images: [],
          },
        ],
        budgetEntries: [
          {
            id: 'b1',
            category: BudgetCategory.FOOD,
            description: 'Lunch',
            amountMinor: 25050,
            currency: 'EGP',
          },
          {
            id: 'b2',
            category: BudgetCategory.LOCAL_TRANSPORT,
            description: null,
            amountMinor: 5000,
            currency: 'EGP',
          },
        ],
      }),
      day(2, 'cairo'),
      day(3, 'dubai'),
    ],
    cityGroups: [
      {
        cityId: 'cairo',
        fromDay: 1,
        toDay: 2,
        dayCount: 2,
        budgetSubtotals: [{ currency: 'EGP', amountMinor: 100050 }],
      },
      {
        cityId: 'dubai',
        fromDay: 3,
        toDay: 3,
        dayCount: 1,
        budgetSubtotals: [{ currency: 'AED', amountMinor: 17900 }],
      },
    ],
    transportCosts: [
      {
        id: 't1',
        fromCityId: 'cairo',
        toCityId: 'dubai',
        dayId: 'day-3',
        mode: TransportMode.FLIGHT,
        description: 'Morning flight',
        amountMinor: 1200000,
        currency: 'EGP',
      },
      {
        id: 't2',
        fromCityId: 'dubai',
        toCityId: 'cairo',
        dayId: null,
        mode: null,
        description: null,
        amountMinor: 50000,
        currency: 'AED',
      },
    ],
  });

describe('formatMoney (ITN-28)', () => {
  it("uses each currency's own number of decimals", () => {
    expect(formatMoney({ amountMinor: 125050, currency: 'EGP' })).toBe(
      'EGP 1,250.50',
    );
    expect(formatMoney({ amountMinor: 1500, currency: 'JPY' })).toBe(
      'JPY 1,500',
    );
    expect(formatMoney({ amountMinor: 1500, currency: 'KWD' })).toBe(
      'KWD 1.500',
    );
  });

  it('formats zero and large amounts with plain spaces', () => {
    expect(formatMoney({ amountMinor: 0, currency: 'USD' })).toBe('USD 0.00');
    expect(
      formatMoney({ amountMinor: 1_000_000_000_000, currency: 'EUR' }),
    ).toBe('EUR 10,000,000,000.00');
    expect(formatMoney({ amountMinor: 100, currency: 'AED' })).not.toMatch(/ /);
  });
});

describe('formatDate (ITN-28)', () => {
  it('formats a calendar date without shifting it by time zone', () => {
    expect(formatDate('2026-12-01')).toBe('Tue, 1 Dec 2026');
    expect(formatDate('2027-01-01')).toBe('Fri, 1 Jan 2027');
  });
});

describe('buildItineraryPdfContent (ITN-28)', () => {
  it('lists the title, country names, date range, day count and visibility', () => {
    const content = buildItineraryPdfContent(
      fullItinerary(),
      NAMES,
      GENERATED_AT,
    );

    expect(content.title).toBe('Cairo and Dubai');
    expect(content.details).toEqual([
      'Countries: Egypt, United Arab Emirates',
      'Dates: Tue, 1 Dec 2026 - Thu, 3 Dec 2026 (3 days)',
      'Visibility: Public',
    ]);
    expect(content.description).toBe('Pyramids, then the desert.');
    expect(content.credit).toBeNull();
    expect(content.generatedOn).toBe('13 Nov 2026');
  });

  it('gives every day its number, date and city, in order', () => {
    const content = buildItineraryPdfContent(
      fullItinerary(),
      NAMES,
      GENERATED_AT,
    );

    expect(content.days.map((d) => d.heading)).toEqual([
      'Day 1 · Tue, 1 Dec 2026 · Cairo',
      'Day 2 · Wed, 2 Dec 2026 · Cairo',
      'Day 3 · Thu, 3 Dec 2026 · Dubai',
    ]);
  });

  it("lists each day's notes, activities and budget entries", () => {
    const [first, second] = buildItineraryPdfContent(
      fullItinerary(),
      NAMES,
      GENERATED_AT,
    ).days;

    expect(first.notes).toBe('Arrive early');
    expect(first.activities).toEqual([
      {
        time: '09:00',
        title: 'Giza Pyramids',
        description: 'Inside ticket',
        cost: 'EGP 700.00',
      },
      { time: null, title: 'Nile cruise', description: null, cost: null },
    ]);
    expect(first.budgetEntries).toEqual([
      'Food · Lunch · EGP 250.50',
      'Local transport · EGP 50.00',
    ]);
    expect(second).toEqual({
      heading: 'Day 2 · Wed, 2 Dec 2026 · Cairo',
      notes: null,
      activities: [],
      budgetEntries: [],
    });
  });

  it('lists transport costs with their mode and the day they belong to', () => {
    const content = buildItineraryPdfContent(
      fullItinerary(),
      NAMES,
      GENERATED_AT,
    );

    expect(content.transportCosts).toEqual([
      'Cairo to Dubai · Flight · Day 3 · Morning flight · EGP 12,000.00',
      'Dubai to Cairo · AED 500.00',
    ]);
  });

  it('omits the day reference when the transport day no longer exists', () => {
    const detail = fullItinerary();
    detail.transportCosts[0].dayId = 'deleted-day';

    const content = buildItineraryPdfContent(detail, NAMES, GENERATED_AT);

    expect(content.transportCosts[0]).toBe(
      'Cairo to Dubai · Flight · Morning flight · EGP 12,000.00',
    );
  });

  it('totals the budget per currency without converting', () => {
    const content = buildItineraryPdfContent(
      fullItinerary(),
      NAMES,
      GENERATED_AT,
    );

    expect(content.budget).toEqual([
      { label: 'Cairo (Days 1-2)', amounts: ['EGP 1,000.50'] },
      { label: 'Dubai (Day 3)', amounts: ['AED 179.00'] },
      { label: 'Transport', amounts: ['EGP 12,000.00', 'AED 500.00'] },
      { label: 'Total', amounts: ['EGP 13,000.50', 'AED 679.00'] },
    ]);
  });

  it('skips city groups with nothing budgeted', () => {
    const detail = fullItinerary();
    detail.cityGroups[1].budgetSubtotals = [];
    detail.transportCosts = [];

    const content = buildItineraryPdfContent(detail, NAMES, GENERATED_AT);

    expect(content.budget).toEqual([
      { label: 'Cairo (Days 1-2)', amounts: ['EGP 1,000.50'] },
      { label: 'Total', amounts: ['EGP 1,000.50'] },
    ]);
  });

  it('handles an itinerary with no days, costs or budget', () => {
    const content = buildItineraryPdfContent(itinerary(), NAMES, GENERATED_AT);

    expect(content.details).toEqual([
      'Countries: Egypt, United Arab Emirates',
      'Dates: Starts Tue, 1 Dec 2026 (0 days)',
      'Visibility: Private',
    ]);
    expect(content.days).toEqual([]);
    expect(content.transportCosts).toEqual([]);
    expect(content.budget).toEqual([]);
  });

  it('says "1 day" for a single day', () => {
    const content = buildItineraryPdfContent(
      itinerary({ days: [day(1, 'cairo')] }),
      NAMES,
      GENERATED_AT,
    );

    expect(content.details[1]).toBe(
      'Dates: Tue, 1 Dec 2026 - Tue, 1 Dec 2026 (1 day)',
    );
  });

  it('falls back to the id when a city or country name is missing', () => {
    const detail = itinerary({
      countryIds: ['EG', 'ZZ'],
      days: [day(1, 'atlantis')],
    });

    const content = buildItineraryPdfContent(detail, NAMES, GENERATED_AT);

    expect(content.details[0]).toBe('Countries: Egypt, ZZ');
    expect(content.days[0].heading).toBe('Day 1 · Tue, 1 Dec 2026 · atlantis');
  });

  it('credits the original author of a cloned itinerary', () => {
    const content = buildItineraryPdfContent(
      itinerary({
        clonedFrom: {
          itineraryId: 'source',
          authorUserId: 'author',
          authorName: 'Mona Adel',
          title: 'Egypt in winter',
          clonedAt: GENERATED_AT,
        },
      }),
      NAMES,
      GENERATED_AT,
    );

    expect(content.credit).toBe('Based on "Egypt in winter" by Mona Adel');
  });
});

describe('pdfFileName (ITN-28)', () => {
  it('turns the title into an ASCII file name', () => {
    expect(pdfFileName('Cairo & Dubai: Winter 2026!')).toBe(
      'cairo-dubai-winter-2026.pdf',
    );
    expect(pdfFileName('Café Crème')).toBe('cafe-creme.pdf');
    expect(pdfFileName('a"b\\c/d')).toBe('a-b-c-d.pdf');
  });

  it('falls back to "itinerary" when nothing usable is left', () => {
    expect(pdfFileName('رحلة القاهرة')).toBe('itinerary.pdf');
    expect(pdfFileName('---')).toBe('itinerary.pdf');
  });

  it('keeps the name short', () => {
    expect(pdfFileName('x'.repeat(100))).toBe(`${'x'.repeat(60)}.pdf`);
  });
});

describe('renderItineraryPdf (ITN-28)', () => {
  const textOf = async (pdf: Buffer) => {
    const parser = new PDFParse({ data: new Uint8Array(pdf) });
    try {
      return await parser.getText();
    } finally {
      await parser.destroy();
    }
  };

  it('produces a PDF that contains the itinerary', async () => {
    const pdf = await renderItineraryPdf(
      buildItineraryPdfContent(fullItinerary(), NAMES, GENERATED_AT),
    );

    expect(pdf.subarray(0, 5).toString('latin1')).toBe('%PDF-');
    const { text, total } = await textOf(pdf);
    expect(total).toBe(1);
    for (const expected of [
      'Cairo and Dubai',
      'Countries: Egypt, United Arab Emirates',
      'Day 1 · Tue, 1 Dec 2026 · Cairo',
      '09:00 Giza Pyramids (EGP 700.00)',
      'Food · Lunch · EGP 250.50',
      'Cairo to Dubai · Flight · Day 3 · Morning flight · EGP 12,000.00',
      'Total: EGP 13,000.50, AED 679.00',
      'Generated by Doomigo on 13 Nov 2026 · Page 1 of 1',
    ]) {
      expect(text.replace(/[ \t]+/g, ' ')).toContain(expected);
    }
  });

  it('says so when no days are planned', async () => {
    const pdf = await renderItineraryPdf(
      buildItineraryPdfContent(itinerary(), NAMES, GENERATED_AT),
    );

    expect((await textOf(pdf)).text).toContain('No days planned yet.');
  });

  it('flows a long itinerary over several numbered pages', async () => {
    const activity = (n: number) => ({
      id: `a${n}`,
      title: `Activity ${n}`,
      description: 'A long description that wraps. '.repeat(6),
      attractionId: null,
      startTime: '10:00',
      cost: null,
      images: [],
    });
    const days = Array.from({ length: 60 }, (_, i) => ({
      ...day(i + 1, 'cairo'),
      date: '2026-12-01',
      activities: Array.from({ length: 5 }, (_, n) => activity(n)),
    }));

    const pdf = await renderItineraryPdf(
      buildItineraryPdfContent(itinerary({ days }), NAMES, GENERATED_AT),
    );

    const { text, total } = await textOf(pdf);
    expect(total).toBeGreaterThan(10);
    expect(text).toContain(`Page ${total} of ${total}`);
    expect(text).toContain('Day 60 ·');
  });

  // pdf-parse returns the words of a right-to-left line in on-page (visual) order, so an
  // Arabic phrase is expected with its words reversed. Phrases avoid the lam-alef ligature
  // (لا, لأ), whose letters pdf.js extracts in visual order.
  const visual = (phrase: string) => phrase.split(' ').reverse().join(' ');

  it('renders Arabic, mixed and Latin text with the embedded fonts', async () => {
    const detail = itinerary({
      title: 'رحلة القاهرة',
      description: 'زيارة Khan el-Khalili في المساء',
      days: [
        day(1, 'cairo', {
          notes: 'الوصول مبكرا إلى الفندق',
          activities: [
            {
              id: 'a1',
              title: 'جولة نيلية',
              description: 'عشاء على متن المركب',
              attractionId: null,
              startTime: null,
              cost: null,
              images: [],
            },
          ],
        }),
      ],
    });

    const pdf = await renderItineraryPdf(
      buildItineraryPdfContent(detail, NAMES, GENERATED_AT),
    );

    const { text } = await textOf(pdf);
    for (const phrase of [
      'رحلة القاهرة',
      'الوصول مبكرا إلى الفندق',
      'جولة نيلية',
      'عشاء على متن المركب',
    ]) {
      expect(text).toContain(visual(phrase));
    }
    expect(text).toContain('Khan el-Khalili');
    expect(text).toContain('Day 1 · Tue, 1 Dec 2026 · Cairo');
    expect(text).toContain('Countries: Egypt, United Arab Emirates');
    expect(text).not.toContain('?');

    // Every font in the file is one of the embedded fonts; nothing falls back to Helvetica.
    const baseFonts = [
      ...pdf
        .toString('latin1')
        .matchAll(/\/BaseFont \/(?:[A-Z]{6}\+)?([\w-]+)/g),
    ].map((match) => match[1]);
    expect(new Set(baseFonts)).toEqual(
      new Set([
        'NotoSans-Bold',
        'NotoSans-Regular',
        'Tajawal-Bold',
        'Tajawal-Regular',
      ]),
    );
  });

  it('keeps question marks the user typed', async () => {
    const pdf = await renderItineraryPdf(
      buildItineraryPdfContent(
        itinerary({ title: 'Where next?' }),
        NAMES,
        GENERATED_AT,
      ),
    );

    expect((await textOf(pdf)).text).toContain('Where next?');
  });
});
