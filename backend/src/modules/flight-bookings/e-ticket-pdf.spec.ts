import { PDFParse } from 'pdf-parse';

import { CabinClass } from '../../common/enums/shared.enums';
import {
  ETicketSource,
  buildETicketContent,
  renderETicketPdf,
} from './e-ticket-pdf';
import { PassengerType, TripDirection } from './flight-bookings.enums';

const source = (): ETicketSource => ({
  bookingReference: 'AB12CD',
  confirmedAt: new Date('2026-11-14T09:00:00.000Z'),
  segments: [
    {
      direction: TripDirection.OUTBOUND,
      cabinClass: CabinClass.PREMIUM_ECONOMY,
      airlineName: 'Nile Air',
      airlineCode: 'NL',
      flightNumber: 'NL1234',
      originAirportId: 'CAI',
      destinationAirportId: 'DXB',
      departure: {
        local: '2026-12-01T10:30',
        timeZone: 'Africa/Cairo',
        utcOffset: '+02:00',
      },
      arrival: {
        local: '2026-12-01T15:30',
        timeZone: 'Asia/Dubai',
        utcOffset: '+04:00',
      },
    },
  ],
  passengers: [
    {
      fullName: 'Jane Traveler',
      passengerType: PassengerType.ADULT,
      documentNumber: 'A1234567',
      ticketNumber: 'AB12CD-1',
      extraBags: [
        { direction: TripDirection.OUTBOUND, count: 2, weightKgPerBag: 23 },
      ],
      seats: { [TripDirection.OUTBOUND]: '14C' },
    },
    {
      fullName: 'سارة أحمد',
      passengerType: PassengerType.INFANT,
      documentNumber: 'B7654321',
      ticketNumber: 'AB12CD-2',
      extraBags: [],
      seats: {},
    },
  ],
  totalMinor: 21000,
  currency: 'USD',
});

describe('buildETicketContent (FLT-23)', () => {
  it('lists the reference, each flight in local times (GEN-06), each passenger and the total', () => {
    const content = buildETicketContent(source());

    expect(content.reference).toBe('Booking reference AB12CD');
    expect(content.flights).toEqual([
      {
        heading: 'Outbound: NL NL1234 · Nile Air',
        lines: [
          'CAI to DXB · Premium Economy',
          'Departs 1 Dec 2026, 10:30 (Africa/Cairo, UTC+02:00)',
          'Arrives 1 Dec 2026, 15:30 (Asia/Dubai, UTC+04:00)',
        ],
      },
    ]);
    expect(content.passengers[0]).toEqual({
      heading: 'Adult: Jane Traveler',
      lines: [
        'Ticket AB12CD-1 · Document A1234567',
        'Outbound: seat 14C · 2 extra bags (up to 23 kg each)',
      ],
    });
    expect(content.passengers[1].lines[1]).toBe(
      'Outbound: seat on lap · no extra bags',
    );
    expect(content.total).toBe('Total paid: USD 210.00');
  });

  it('says when an adult has not chosen a seat (FLT-28 is optional)', () => {
    const data = source();
    data.passengers[0].seats = {};

    expect(buildETicketContent(data).passengers[0].lines[1]).toContain(
      'seat not chosen',
    );
  });
});

describe('renderETicketPdf (FLT-23)', () => {
  it('renders a PDF with the reference, ticket numbers and an Arabic name', async () => {
    const pdf = await renderETicketPdf(buildETicketContent(source()));

    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
    const parser = new PDFParse({ data: new Uint8Array(pdf) });
    try {
      const { text } = await parser.getText();
      expect(text).toContain('AB12CD');
      expect(text).toContain('AB12CD-1');
      expect(text).toContain('AB12CD-2');
      expect(text).toContain('14C');
      // pdf.js returns right-to-left words in on-page order.
      expect(text).toContain('أحمد سارة');
      expect(text).not.toContain('?');
    } finally {
      await parser.destroy();
    }
  });
});
