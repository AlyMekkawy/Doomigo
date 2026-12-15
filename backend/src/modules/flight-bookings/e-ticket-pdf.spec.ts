import { PDFParse } from 'pdf-parse';

import { CabinClass } from '../../common/enums/shared.enums';
import { MAX_PASSENGERS_PER_BOOKING } from '../../config/business.constants';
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
      flightNumber: 'NL1234',
      originAirportId: 'CAI',
      originAirportName: 'Cairo International Airport',
      destinationAirportId: 'DXB',
      destinationAirportName: 'Dubai International Airport',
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

// The outbound flight plus a return that lands on the next local day.
const roundTrip = (): ETicketSource => {
  const data = source();
  const [outbound] = data.segments;
  data.segments.push({
    ...outbound,
    direction: TripDirection.RETURN,
    flightNumber: 'NL1235',
    originAirportId: 'DXB',
    originAirportName: outbound.destinationAirportName,
    destinationAirportId: 'CAI',
    destinationAirportName: undefined,
    departure: { ...outbound.arrival, local: '2026-12-31T23:40' },
    arrival: { ...outbound.departure, local: '2027-01-01T01:10' },
  });
  return data;
};

const textOf = async (data: ETicketSource) => {
  const pdf = await renderETicketPdf(buildETicketContent(data));
  expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
  const parser = new PDFParse({ data: new Uint8Array(pdf) });
  try {
    return await parser.getText();
  } finally {
    await parser.destroy();
  }
};

describe('buildETicketContent (FLT-23)', () => {
  it('lists the reference, each flight in local times (GEN-06), each passenger and the total', () => {
    expect(buildETicketContent(source())).toEqual({
      title: 'E-ticket',
      reference: 'AB12CD',
      issued: 'Issued 14 November 2026',
      flights: [
        {
          heading: 'Outbound',
          date: 'Tue 1 Dec 2026',
          departure: {
            time: '10:30',
            code: 'CAI',
            airport: 'Cairo International Airport',
          },
          arrival: {
            time: '15:30',
            code: 'DXB',
            airport: 'Dubai International Airport',
            daysLater: '',
          },
          airline: 'Nile Air',
          flightNumber: 'NL1234',
          cabin: 'Premium Economy',
        },
      ],
      seatColumns: ['Seat'],
      passengers: [
        {
          name: 'Jane Traveler',
          type: 'Adult',
          document: 'A1234567',
          ticket: 'AB12CD-1',
          seats: [{ label: '14C', chosen: true }],
          bags: ['2 × 23 kg'],
        },
        {
          name: 'سارة أحمد',
          type: 'Infant',
          document: 'B7654321',
          ticket: 'AB12CD-2',
          seats: [{ label: 'On lap', chosen: false }],
          bags: ['None'],
        },
      ],
      total: 'USD 210.00',
    });
  });

  it('names the direction of seats and bags on a round trip, and marks a next-day arrival', () => {
    const data = roundTrip();
    data.totalMinor = 2425000;
    const content = buildETicketContent(data);

    expect(content.seatColumns).toEqual(['Seat out', 'Seat back']);
    expect(content.passengers[0].bags).toEqual(['Out 2 × 23 kg']);
    // FLT-28 is optional: no return seat was chosen.
    expect(content.passengers[0].seats).toEqual([
      { label: '14C', chosen: true },
      { label: 'Not chosen', chosen: false },
    ]);
    expect(content.flights[1].arrival).toEqual({
      time: '01:10',
      code: 'CAI',
      airport: '',
      daysLater: '+1',
    });
    expect(content.total).toBe('USD 24,250.00');
  });
});

describe('renderETicketPdf (FLT-23)', () => {
  it('renders one page with the reference, ticket numbers and an Arabic name', async () => {
    const { text, total } = await textOf(source());

    expect(total).toBe(1);
    expect(text).toContain('AB12CD');
    expect(text).toContain('AB12CD-1');
    expect(text).toContain('AB12CD-2');
    expect(text).toContain('14C');
    expect(text).toContain('Cairo International Airport');
    // pdf.js returns right-to-left words in on-page order.
    expect(text).toContain('أحمد سارة');
    expect(text).not.toContain('?');
  });

  it('continues a full booking on a second page with every passenger and one total', async () => {
    const data = roundTrip();
    data.passengers = Array.from(
      { length: MAX_PASSENGERS_PER_BOOKING },
      (_, index) => ({
        ...data.passengers[0],
        // A Greek name is not in the design's font, and a long one wraps.
        fullName:
          index === 0 ? 'Ελένη Παπαδοπούλου' : 'Jane '.repeat(20).trim(),
        ticketNumber: `AB12CD-${index + 1}`,
      }),
    );
    const { text, total } = await textOf(data);

    expect(total).toBe(2);
    expect(text).toContain('Ελένη');
    data.passengers.forEach(({ ticketNumber }) =>
      expect(text).toContain(ticketNumber),
    );
    expect(text.match(/Total paid/g)).toHaveLength(1);
    expect(text).toContain('Page 2 of 2');
  });
});
