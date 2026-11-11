import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
  PayloadTooLargeException,
} from '@nestjs/common';
import { getModelToken } from '@nestjs/mongoose';
import { Test, TestingModule } from '@nestjs/testing';
import { Types } from 'mongoose';

import { CabinClass } from '../../common/enums/shared.enums';
import { StorageService } from '../../common/media/storage.service';
import { MAX_IMAGE_BYTES } from '../../config/business.constants';
import { ReferenceDataService } from '../reference-data/reference-data.service';
import { UsersService } from '../users/users.service';
import { CreateCabinDto } from './dto/create-cabin.dto';
import { UpdateFlightDto } from './dto/update-flight.dto';
import { FlightStatus } from './flights.enums';
import {
  FLIGHT_BOOKING_NOTIFIER,
  FlightBookingNotifier,
  FlightsService,
  calculateCancellationRefund,
} from './flights.service';
import { Airline } from './schemas/airline.schema';
import { Flight } from './schemas/flight.schema';
import {
  AuditAction,
  AuditActorRole,
} from '../administration/administration.enums';
import { AuditService } from '../administration/audit.service';
import { CancellationPolicy } from '../../common/schemas/cancellation-policy.schema';
import { UpdateBaggagePolicyDto } from './dto/update-baggage-policy.dto';
import { UpdateCancellationPolicyDto } from './dto/update-cancellation-policy.dto';

const PNG = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.alloc(32, 1),
]);
const at = new Date('2026-11-01T00:00:00.000Z');

type Query = { select: jest.Mock; exec: jest.Mock };
const query = (result: unknown): Query => {
  const chain: Query = { select: jest.fn(), exec: jest.fn() };
  chain.select.mockReturnValue(chain);
  chain.exec.mockResolvedValue(result);
  return chain;
};
const duplicateKey = () =>
  Object.assign(new Error('E11000 duplicate key'), { code: 11000 });

const responseOf = async (promise: Promise<unknown>) => {
  try {
    await promise;
  } catch (error) {
    return (error as BadRequestException).getResponse() as Record<
      string,
      unknown
    >;
  }
  throw new Error('expected the call to fail');
};

describe('FlightsService', () => {
  let service: FlightsService;

  const airlineId = new Types.ObjectId();
  const moderatorId = new Types.ObjectId().toString();
  const oldLogo = {
    _id: new Types.ObjectId(),
    url: '/uploads/old-logo.png',
    storageKey: 'old-logo.png',
    mimeType: 'image/png',
    sizeBytes: 1000,
    uploadedAt: at,
  };
  const stored = (fields: Record<string, unknown> = {}) => ({
    _id: airlineId,
    name: 'EgyptAir',
    code: 'MS',
    description: 'National carrier',
    logo: null,
    isActive: true,
    baggagePolicy: null,
    cancellationPolicy: null,
    createdAt: at,
    updatedAt: at,
    ...fields,
  });

  const airlineModel = {
    create: jest.fn(),
    exists: jest.fn(),
    findOne: jest.fn(),
    findOneAndUpdate: jest.fn(),
  };

  const flightModel = {
    create: jest.fn(),
    exists: jest.fn(),
    findById: jest.fn(),
    findOne: jest.fn(),
    findOneAndUpdate: jest.fn(),
    updateOne: jest.fn(),
    updateMany: jest.fn(),
  };

  const usersService = { findAssignedProviderId: jest.fn() };
  const storageService = { save: jest.fn(), delete: jest.fn() };
  const referenceDataService = { validateAirportsExist: jest.fn() };
  const auditService = { record: jest.fn() };

  const notifyMock = jest.fn();
  const mockNotifier: FlightBookingNotifier = {
    notifyScheduleChange: notifyMock,
  };

  const arrangeUpdate = (current = stored()) => {
    usersService.findAssignedProviderId.mockResolvedValue(airlineId.toString());
    airlineModel.findOne.mockReturnValue(query(current));
    airlineModel.exists.mockReturnValue(query(null));
  };

  beforeEach(async () => {
    jest.resetAllMocks();
    storageService.save.mockResolvedValue({
      url: '/uploads/new-logo.png',
      storageKey: 'new-logo.png',
    });
    storageService.delete.mockResolvedValue(undefined);

    flightModel.create.mockImplementation((dto: any) =>
      Promise.resolve({
        _id: new Types.ObjectId(),
        ...dto,
        save: jest.fn().mockResolvedValue(dto),
      }),
    );

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        FlightsService,
        { provide: getModelToken(Airline.name), useValue: airlineModel },
        { provide: getModelToken(Flight.name), useValue: flightModel },
        { provide: UsersService, useValue: usersService },
        { provide: StorageService, useValue: storageService },
        { provide: ReferenceDataService, useValue: referenceDataService },
        { provide: AuditService, useValue: auditService },
        { provide: FLIGHT_BOOKING_NOTIFIER, useValue: mockNotifier },
      ],
    }).compile();

    service = module.get<FlightsService>(FlightsService);
  });

  // ==========================================
  // FLT-01: Airline Profile Tests
  // ==========================================

  describe('createAirline', () => {
    const dto = { name: 'EgyptAir', code: 'MS', description: 'Flag carrier' };

    beforeEach(() => {
      airlineModel.exists.mockReturnValue(query(null));
      airlineModel.create.mockImplementation(
        (fields: Record<string, unknown>) => Promise.resolve(stored(fields)),
      );
    });

    it('creates the airline and returns the public profile only', async () => {
      const result = await service.createAirline(dto);

      expect(airlineModel.exists).toHaveBeenCalledWith({ code: 'MS' });
      expect(airlineModel.create).toHaveBeenCalledWith({
        ...dto,
        logo: null,
      });
      expect(result).toEqual({
        id: airlineId.toString(),
        name: 'EgyptAir',
        code: 'MS',
        description: 'Flag carrier',
        logo: null,
        createdAt: at,
        updatedAt: at,
      });
    });

    it('stores a PNG logo and returns it without its storage key', async () => {
      const result = await service.createAirline(dto, { buffer: PNG });

      expect(storageService.save).toHaveBeenCalledWith(PNG, 'image/png');
      expect(result.logo).toEqual({
        id: expect.any(String),
        url: '/uploads/new-logo.png',
        mimeType: 'image/png',
        sizeBytes: PNG.length,
        uploadedAt: expect.any(Date),
      });
    });

    it('rejects an unsupported image type with 400', async () => {
      const gif = Buffer.from('GIF89a...');
      await expect(service.createAirline(dto, { buffer: gif })).rejects.toThrow(
        BadRequestException,
      );
      expect(storageService.save).not.toHaveBeenCalled();
    });

    it('rejects a file over MAX_IMAGE_BYTES with 413', async () => {
      const large = Buffer.alloc(MAX_IMAGE_BYTES + 1);
      await expect(
        service.createAirline(dto, { buffer: large }),
      ).rejects.toThrow(PayloadTooLargeException);
    });

    it('deletes the stored logo when the database insert fails', async () => {
      airlineModel.create.mockRejectedValue(new Error('db down'));

      await expect(service.createAirline(dto, { buffer: PNG })).rejects.toThrow(
        'db down',
      );
      expect(storageService.delete).toHaveBeenCalledWith('new-logo.png');
    });

    it('turns a duplicate-key race on the code into 409', async () => {
      airlineModel.create.mockRejectedValue(duplicateKey());

      const response = await responseOf(service.createAirline(dto));
      expect(response).toMatchObject({
        statusCode: 409,
        code: 'AIRLINE_CODE_TAKEN',
      });
    });
  });

  describe('findAirlineById', () => {
    it('returns the public profile for an existing active airline', async () => {
      airlineModel.findOne.mockReturnValue(query(stored({ logo: oldLogo })));

      const result = await service.findAirlineById(airlineId.toString());

      expect(airlineModel.findOne).toHaveBeenCalledWith({
        _id: airlineId.toString(),
        isActive: true,
      });
      expect(result).toMatchObject({
        id: airlineId.toString(),
        name: 'EgyptAir',
        code: 'MS',
        logo: { url: '/uploads/old-logo.png' },
      });
    });

    it('throws NotFoundException for a malformed id', async () => {
      await expect(service.findAirlineById('not-an-id')).rejects.toThrow(
        NotFoundException,
      );
      expect(airlineModel.findOne).not.toHaveBeenCalled();
    });

    it('throws NotFoundException when no active airline matches', async () => {
      airlineModel.findOne.mockReturnValue(query(null));

      await expect(
        service.findAirlineById(airlineId.toString()),
      ).rejects.toThrow(NotFoundException);
    });
  });

  describe('updateAirline', () => {
    const id = airlineId.toString();

    it('rejects an update with nothing to change with 400', async () => {
      await expect(service.updateAirline(id, moderatorId, {})).rejects.toThrow(
        BadRequestException,
      );
    });

    it('rejects a moderator assigned to another airline with 403', async () => {
      usersService.findAssignedProviderId.mockResolvedValue(
        new Types.ObjectId().toString(),
      );

      await expect(
        service.updateAirline(id, moderatorId, { name: 'X' }),
      ).rejects.toThrow(ForbiddenException);
      expect(airlineModel.findOneAndUpdate).not.toHaveBeenCalled();
    });

    it('rejects a code used by another airline with 409', async () => {
      arrangeUpdate();
      airlineModel.exists.mockReturnValue(query({ _id: new Types.ObjectId() }));

      await expect(
        service.updateAirline(id, moderatorId, { code: 'EK' }),
      ).rejects.toThrow(ConflictException);
      expect(airlineModel.findOneAndUpdate).not.toHaveBeenCalled();
    });

    it('replaces the logo and deletes the old file only after the update', async () => {
      arrangeUpdate(stored({ logo: oldLogo }));
      const order: string[] = [];
      airlineModel.findOneAndUpdate.mockImplementation(() => {
        order.push('update');
        return query(stored());
      });
      storageService.delete.mockImplementation(() => {
        order.push('delete old');
        return Promise.resolve();
      });

      await service.updateAirline(id, moderatorId, {}, { buffer: PNG });

      const [, set] = airlineModel.findOneAndUpdate.mock.calls[0] as [
        unknown,
        { $set: { logo: { storageKey: string } } },
      ];
      expect(set.$set.logo.storageKey).toBe('new-logo.png');
      expect(storageService.delete).toHaveBeenCalledWith('old-logo.png');
      expect(order).toEqual(['update', 'delete old']);
    });
  });

  // ==========================================
  // FLT-03, FLT-04, FLT-05, FLT-30: flights
  // ==========================================

  const CAIRO = { iataCode: 'CAI', timeZone: 'Africa/Cairo' };
  const LONDON = { iataCode: 'LHR', timeZone: 'Europe/London' };
  const DUBAI = { iataCode: 'DXB', timeZone: 'Asia/Dubai' };
  const AIRPORTS: Record<string, { iataCode: string; timeZone: string }> = {
    CAI: CAIRO,
    LHR: LONDON,
    DXB: DUBAI,
  };

  // Cairo is UTC+2 and London UTC+0 in November 2030.
  const createPayload = {
    flightNumber: 'MS777',
    originAirportId: 'CAI',
    destinationAirportId: 'LHR',
    departureLocal: '2030-11-20T10:00',
    arrivalLocal: '2030-11-20T14:30',
  };

  const cabinOf = (fields: Record<string, unknown> = {}) => ({
    _id: new Types.ObjectId(),
    cabinClass: CabinClass.ECONOMY,
    capacity: 150,
    seatsAvailable: 150,
    heldCount: 0,
    confirmedCount: 0,
    priceMinor: 20000,
    fares: { adultMinor: 20000, childMinor: 20000, infantMinor: 2000 },
    currency: 'USD',
    freeBagCount: 1,
    maxWeightKgPerBag: 23,
    ...fields,
  });

  const flightOf = (fields: Record<string, unknown> = {}): any => ({
    _id: new Types.ObjectId(),
    airlineId,
    flightNumber: 'MS777',
    originAirportId: 'CAI',
    destinationAirportId: 'LHR',
    departureLocal: '2030-11-20T10:00',
    arrivalLocal: '2030-11-20T14:30',
    departureLocalDate: '2030-11-20',
    departureUtc: new Date('2030-11-20T08:00:00.000Z'),
    arrivalUtc: new Date('2030-11-20T14:30:00.000Z'),
    status: FlightStatus.SCHEDULED,
    cabins: [],
    lastScheduleChangeAt: null,
    createdAt: at,
    updatedAt: at,
    ...fields,
  });

  // The flight as stored, and what the conditional write returns (null: the filter matched nothing).
  let current: any;
  let written: any;

  const arrangeFlights = () => {
    current = flightOf();
    written = undefined;
    usersService.findAssignedProviderId.mockResolvedValue(airlineId.toString());
    airlineModel.exists.mockReturnValue(query({ _id: airlineId }));
    flightModel.exists.mockReturnValue(query(null));
    flightModel.findById.mockImplementation(() => query(current));
    flightModel.updateOne.mockReturnValue(query({ modifiedCount: 1 }));
    // findFlightById's "record Departed" update matches nothing for a future flight.
    flightModel.findOneAndUpdate.mockImplementation(
      (_filter: unknown, update: { $set?: { status?: string } }) =>
        query(
          update?.$set?.status === FlightStatus.DEPARTED
            ? null
            : written === undefined
              ? current
              : written,
        ),
    );
    referenceDataService.validateAirportsExist.mockImplementation(
      (codes: Record<string, string>) =>
        Promise.resolve(
          Object.fromEntries(
            Object.entries(codes).map(([field, code]) => [
              field,
              AIRPORTS[code],
            ]),
          ),
        ),
    );
  };

  // The conditional write: [filter, update, options].
  const writeCall = () =>
    flightModel.findOneAndUpdate.mock.calls.find(
      ([, update]) =>
        (update as { $set?: { status?: string } })?.$set?.status !==
        FlightStatus.DEPARTED,
    ) as [Record<string, any>, any, Record<string, unknown>] | undefined;

  describe('createFlight (FLT-03)', () => {
    beforeEach(() => {
      arrangeFlights();
      flightModel.create.mockImplementation((doc: Record<string, unknown>) =>
        Promise.resolve(flightOf({ ...doc })),
      );
    });

    it("stores the local times, their UTC instants and the local departure date for the moderator's airline", async () => {
      const flight = await service.createFlight(createPayload, moderatorId);

      expect(usersService.findAssignedProviderId).toHaveBeenCalledWith(
        moderatorId,
        expect.anything(),
      );
      expect(flightModel.create).toHaveBeenCalledWith(
        expect.objectContaining({
          airlineId,
          flightNumber: 'MS777',
          originAirportId: 'CAI',
          destinationAirportId: 'LHR',
          departureLocal: '2030-11-20T10:00',
          arrivalLocal: '2030-11-20T14:30',
          departureLocalDate: '2030-11-20',
          departureUtc: new Date('2030-11-20T08:00:00.000Z'),
          arrivalUtc: new Date('2030-11-20T14:30:00.000Z'),
          status: FlightStatus.SCHEDULED,
          cabins: [],
        }),
      );
      expect(flight).toMatchObject({
        airlineId: airlineId.toString(),
        status: FlightStatus.SCHEDULED,
        departureUtc: new Date('2030-11-20T08:00:00.000Z'),
        cabins: [],
      });
      expect(flight.id).toEqual(expect.any(String));
    });

    it('accepts an arrival earlier in local time when it is later in UTC', async () => {
      // 10:00 in Cairo is 08:00Z; 09:00 in London is 09:00Z.
      await service.createFlight(
        { ...createPayload, arrivalLocal: '2030-11-20T09:00' },
        moderatorId,
      );
      expect(flightModel.create).toHaveBeenCalledWith(
        expect.objectContaining({
          arrivalUtc: new Date('2030-11-20T09:00:00.000Z'),
        }),
      );
    });

    it('rejects an arrival at the same UTC instant as the departure on arrivalLocal', async () => {
      // 10:00 in Cairo and 08:00 in London are both 08:00Z.
      const response = await responseOf(
        service.createFlight(
          { ...createPayload, arrivalLocal: '2030-11-20T08:00' },
          moderatorId,
        ),
      );
      expect(response).toMatchObject({
        code: 'VALIDATION_FAILED',
        details: {
          arrivalLocal: [expect.stringContaining('after the departure')],
        },
      });
      expect(flightModel.create).not.toHaveBeenCalled();
    });

    it('rejects an arrival later in local time but earlier in UTC', async () => {
      // 10:00 in London is 10:00Z; 13:30 in Dubai is 09:30Z.
      const response = await responseOf(
        service.createFlight(
          {
            ...createPayload,
            originAirportId: 'LHR',
            destinationAirportId: 'DXB',
            departureLocal: '2030-11-20T10:00',
            arrivalLocal: '2030-11-20T13:30',
          },
          moderatorId,
        ),
      );
      expect(response.details).toHaveProperty('arrivalLocal');
    });

    it('rejects identical airports on destinationAirportId before looking them up', async () => {
      const response = await responseOf(
        service.createFlight(
          { ...createPayload, destinationAirportId: 'CAI' },
          moderatorId,
        ),
      );
      expect(response).toMatchObject({
        code: 'VALIDATION_FAILED',
        details: { destinationAirportId: [expect.any(String)] },
      });
      expect(referenceDataService.validateAirportsExist).not.toHaveBeenCalled();
    });

    it('passes an unknown-airport 400 from the airport list through unchanged', async () => {
      const unknown = new BadRequestException({
        statusCode: 400,
        code: 'VALIDATION_FAILED',
        details: { destinationAirportId: ['Unknown airport'] },
      });
      referenceDataService.validateAirportsExist.mockRejectedValue(unknown);

      await expect(
        service.createFlight(
          { ...createPayload, destinationAirportId: 'ZZZ' },
          moderatorId,
        ),
      ).rejects.toBe(unknown);
      expect(flightModel.create).not.toHaveBeenCalled();
    });

    it('rejects a departure in the past on departureLocal', async () => {
      const response = await responseOf(
        service.createFlight(
          {
            ...createPayload,
            departureLocal: '2020-01-01T10:00',
            arrivalLocal: '2020-01-01T14:00',
          },
          moderatorId,
        ),
      );
      expect(response.details).toEqual({
        departureLocal: ['The departure must be in the future'],
      });
    });

    it('rejects a local departure time the clocks skip (DST gap) on departureLocal', async () => {
      // London moves from 01:00 to 02:00 on 30 March 2031.
      const response = await responseOf(
        service.createFlight(
          {
            ...createPayload,
            originAirportId: 'LHR',
            destinationAirportId: 'CAI',
            departureLocal: '2031-03-30T01:30',
            arrivalLocal: '2031-03-30T09:00',
          },
          moderatorId,
        ),
      );
      expect(response.details).toHaveProperty('departureLocal');
      expect(flightModel.create).not.toHaveBeenCalled();
    });

    it('rejects a flight number the airline already uses on that local departure date', async () => {
      flightModel.exists.mockReturnValue(query({ _id: new Types.ObjectId() }));

      const response = await responseOf(
        service.createFlight(createPayload, moderatorId),
      );
      expect(response).toMatchObject({
        statusCode: 409,
        code: 'FLIGHT_NUMBER_TAKEN',
        details: { flightNumber: [expect.stringContaining('2030-11-20')] },
      });
      expect(flightModel.exists).toHaveBeenCalledWith({
        airlineId,
        flightNumber: 'MS777',
        departureLocalDate: '2030-11-20',
      });
      expect(flightModel.create).not.toHaveBeenCalled();
    });

    it('turns a duplicate-key race on create into 409 FLIGHT_NUMBER_TAKEN', async () => {
      flightModel.create.mockRejectedValue(duplicateKey());

      const response = await responseOf(
        service.createFlight(createPayload, moderatorId),
      );
      expect(response).toMatchObject({ code: 'FLIGHT_NUMBER_TAKEN' });
    });

    it('rethrows any other database error', async () => {
      const failure = new Error('connection lost');
      flightModel.create.mockRejectedValue(failure);

      await expect(
        service.createFlight(createPayload, moderatorId),
      ).rejects.toBe(failure);
    });

    it('rejects a moderator with no assigned airline with 403', async () => {
      usersService.findAssignedProviderId.mockResolvedValue(null);

      await expect(
        service.createFlight(createPayload, moderatorId),
      ).rejects.toThrow(ForbiddenException);
      expect(flightModel.create).not.toHaveBeenCalled();
    });

    it("rejects with 404 when the moderator's airline is inactive", async () => {
      airlineModel.exists.mockReturnValue(query(null));

      await expect(
        service.createFlight(createPayload, moderatorId),
      ).rejects.toThrow(NotFoundException);
    });
  });

  describe('findFlightById / getFlight (FLT-03, FLT-30)', () => {
    beforeEach(arrangeFlights);

    it('records DEPARTED with one conditional update once departureUtc has passed', async () => {
      const id = new Types.ObjectId().toString();
      const departed = flightOf({ status: FlightStatus.DEPARTED });
      flightModel.findOneAndUpdate.mockReturnValue(query(departed));

      await expect(service.findFlightById(id)).resolves.toBe(departed);
      const [filter, update] = flightModel.findOneAndUpdate.mock.calls[0];
      expect(filter).toEqual({
        _id: id,
        status: FlightStatus.SCHEDULED,
        departureUtc: { $lte: expect.any(Date) },
      });
      expect(update).toEqual({ $set: { status: FlightStatus.DEPARTED } });
      expect(flightModel.findById).not.toHaveBeenCalled();
    });

    it('returns a future flight unchanged', async () => {
      await expect(
        service.findFlightById(current._id.toString()),
      ).resolves.toBe(current);
    });

    it('throws 404 for a malformed id without touching the database', async () => {
      await expect(service.findFlightById('not-an-id')).rejects.toThrow(
        NotFoundException,
      );
      expect(flightModel.findOneAndUpdate).not.toHaveBeenCalled();
    });

    it('throws 404 for a flight that does not exist', async () => {
      current = null;
      await expect(
        service.findFlightById(new Types.ObjectId().toString()),
      ).rejects.toThrow(NotFoundException);
    });

    it('shows cabins without the internal held and confirmed counters', async () => {
      current = flightOf({
        cabins: [
          cabinOf({ heldCount: 3, confirmedCount: 2, seatsAvailable: 145 }),
        ],
      });

      const flight = await service.getFlight(current._id.toString());

      expect(flight.cabins).toEqual([
        {
          id: current.cabins[0]._id.toString(),
          cabinClass: CabinClass.ECONOMY,
          capacity: 150,
          seatsAvailable: 145,
          priceMinor: 20000,
          fares: { adultMinor: 20000, childMinor: 20000, infantMinor: 2000 },
          currency: 'USD',
          freeBagCount: 1,
          maxWeightKgPerBag: 23,
        },
      ]);
      expect(flight).not.toHaveProperty('_id');
    });
  });

  describe('addCabin (FLT-04)', () => {
    const dto: CreateCabinDto = {
      cabinClass: CabinClass.ECONOMY,
      capacity: 180,
      priceMinor: 25005,
      freeBagCount: 1,
      maxWeightKgPerBag: 23,
    };

    beforeEach(() => {
      arrangeFlights();
      flightModel.findOneAndUpdate.mockImplementation(
        (_filter: unknown, update: any) =>
          query(
            update?.$set?.status === FlightStatus.DEPARTED
              ? null
              : written === undefined
                ? {
                    ...current,
                    cabins: [...current.cabins, update.$push.cabins],
                  }
                : written,
          ),
      );
    });

    it('pushes the cabin only if the flight is still Scheduled, in the future and without that class', async () => {
      const flight = await service.addCabin(
        current._id.toString(),
        dto,
        moderatorId,
      );

      const [filter, update, options] = writeCall()!;
      expect(filter).toEqual({
        _id: current._id,
        status: FlightStatus.SCHEDULED,
        departureUtc: { $gt: expect.any(Date) },
        'cabins.cabinClass': { $ne: CabinClass.ECONOMY },
      });
      expect(update.$push.cabins).toMatchObject({
        cabinClass: CabinClass.ECONOMY,
        capacity: 180,
        seatsAvailable: 180,
        heldCount: 0,
        confirmedCount: 0,
        fares: { adultMinor: 25005, childMinor: 25005, infantMinor: 2500 },
        freeBagCount: 1,
        maxWeightKgPerBag: 23,
      });
      expect(options).toMatchObject({
        returnDocument: 'after',
        runValidators: true,
      });
      expect(flight.cabins).toEqual([
        expect.objectContaining({
          cabinClass: CabinClass.ECONOMY,
          capacity: 180,
          seatsAvailable: 180,
          priceMinor: 25005,
        }),
      ]);
    });

    it('rejects a class the flight already has with 409 CABIN_CLASS_TAKEN on cabinClass', async () => {
      current = flightOf({ cabins: [cabinOf()] });

      const response = await responseOf(
        service.addCabin(current._id.toString(), dto, moderatorId),
      );
      expect(response).toMatchObject({
        code: 'CABIN_CLASS_TAKEN',
        details: { cabinClass: [expect.any(String)] },
      });
      expect(writeCall()).toBeUndefined();
    });

    it('reports CABIN_CLASS_TAKEN when a parallel request added the class first', async () => {
      written = null;
      flightModel.findById
        .mockReturnValueOnce(query(current))
        .mockReturnValueOnce(
          query(flightOf({ _id: current._id, cabins: [cabinOf()] })),
        );

      const response = await responseOf(
        service.addCabin(current._id.toString(), dto, moderatorId),
      );
      expect(response).toMatchObject({ code: 'CABIN_CLASS_TAKEN' });
    });

    it('reports INVALID_STATE_TRANSITION when the flight was cancelled while adding', async () => {
      written = null;
      flightModel.findById
        .mockReturnValueOnce(query(current))
        .mockReturnValueOnce(
          query(flightOf({ _id: current._id, status: FlightStatus.CANCELLED })),
        );

      const response = await responseOf(
        service.addCabin(current._id.toString(), dto, moderatorId),
      );
      expect(response).toMatchObject({ code: 'INVALID_STATE_TRANSITION' });
    });

    it('rejects a Cancelled flight with 409 INVALID_STATE_TRANSITION', async () => {
      current = flightOf({ status: FlightStatus.CANCELLED });

      const response = await responseOf(
        service.addCabin(current._id.toString(), dto, moderatorId),
      );
      expect(response).toMatchObject({
        code: 'INVALID_STATE_TRANSITION',
        message: expect.stringContaining('CANCELLED'),
      });
      expect(writeCall()).toBeUndefined();
    });

    it('rejects a Scheduled flight whose departure has passed and records it as DEPARTED', async () => {
      current = flightOf({ departureUtc: new Date(Date.now() - 60_000) });
      // The record-Departed update in findFlightById lost the race to this read.
      const response = await responseOf(
        service.addCabin(current._id.toString(), dto, moderatorId),
      );
      expect(response).toMatchObject({
        code: 'INVALID_STATE_TRANSITION',
        message: expect.stringContaining('departed'),
      });
      expect(flightModel.updateOne).toHaveBeenCalledWith(
        expect.objectContaining({
          _id: current._id,
          status: FlightStatus.SCHEDULED,
        }),
        { $set: { status: FlightStatus.DEPARTED } },
      );
    });

    it("rejects another airline's flight with 403", async () => {
      current = flightOf({ airlineId: new Types.ObjectId() });

      await expect(
        service.addCabin(current._id.toString(), dto, moderatorId),
      ).rejects.toThrow(ForbiddenException);
      expect(writeCall()).toBeUndefined();
    });
  });

  describe('updateCabin (FLT-05)', () => {
    let cabin: any;

    beforeEach(() => {
      arrangeFlights();
      cabin = cabinOf({
        heldCount: 10,
        confirmedCount: 10,
        seatsAvailable: 130,
      });
      current = flightOf({ cabins: [cabin] });
    });

    it('rejects a change with neither capacity nor priceMinor with 400 before reading the flight', async () => {
      await expect(
        service.updateCabin(
          current._id.toString(),
          cabin._id.toString(),
          {},
          moderatorId,
        ),
      ).rejects.toThrow(BadRequestException);
      expect(flightModel.findById).not.toHaveBeenCalled();
    });

    it('rejects a malformed cabin id with 404', async () => {
      await expect(
        service.updateCabin(
          current._id.toString(),
          'nope',
          { capacity: 10 },
          moderatorId,
        ),
      ).rejects.toThrow(NotFoundException);
    });

    it('rejects a cabin the flight does not have with 404', async () => {
      await expect(
        service.updateCabin(
          current._id.toString(),
          new Types.ObjectId().toString(),
          { capacity: 10 },
          moderatorId,
        ),
      ).rejects.toThrow(NotFoundException);
      expect(writeCall()).toBeUndefined();
    });

    it('guards the new seat count against the booked and held seats at write time', async () => {
      await service.updateCabin(
        current._id.toString(),
        cabin._id.toString(),
        { capacity: 20 },
        moderatorId,
      );

      const [filter, pipeline, options] = writeCall()!;
      expect(filter.status).toBe(FlightStatus.SCHEDULED);
      expect(JSON.stringify(filter.$expr)).toContain(
        '"$gte":[20,{"$add":["$$cabin.heldCount","$$cabin.confirmedCount"]}]',
      );
      expect(JSON.stringify(pipeline)).toContain(
        '"seatsAvailable":{"$subtract":[20,{"$add":["$$cabin.heldCount","$$cabin.confirmedCount"]}]}',
      );
      expect(options).toMatchObject({
        updatePipeline: true,
        returnDocument: 'after',
      });
    });

    it('sets the price and all three fares, leaving bookings untouched', async () => {
      await service.updateCabin(
        current._id.toString(),
        cabin._id.toString(),
        { priceMinor: 30009 },
        moderatorId,
      );

      const [filter, pipeline] = writeCall()!;
      expect(filter.$expr).toBeUndefined();
      const set = JSON.stringify(pipeline);
      expect(set).toContain('"priceMinor":30009');
      expect(set).toContain(
        '"fares":{"adultMinor":30009,"childMinor":30009,"infantMinor":3000}',
      );
      expect(set).not.toContain('heldCount":');
    });

    it('reports 409 INSUFFICIENT_INVENTORY on capacity when holds grew before the write', async () => {
      written = null;
      flightModel.findById
        .mockReturnValueOnce(query(current))
        .mockReturnValueOnce(
          query({ ...current, cabins: [{ ...cabin, heldCount: 15 }] }),
        );

      const response = await responseOf(
        service.updateCabin(
          current._id.toString(),
          cabin._id.toString(),
          { capacity: 22 },
          moderatorId,
        ),
      );
      expect(response).toMatchObject({
        statusCode: 409,
        code: 'INSUFFICIENT_INVENTORY',
        details: { capacity: [expect.stringContaining('25 seats')] },
      });
    });

    it('reports 409 INSUFFICIENT_INVENTORY when the seat count is below the seats taken now', async () => {
      written = null;
      const response = await responseOf(
        service.updateCabin(
          current._id.toString(),
          cabin._id.toString(),
          { capacity: 19 },
          moderatorId,
        ),
      );
      expect(response).toMatchObject({ code: 'INSUFFICIENT_INVENTORY' });
    });

    it('reports a 409 conflict when the write missed but the flight looks fine now', async () => {
      written = null;
      const response = await responseOf(
        service.updateCabin(
          current._id.toString(),
          cabin._id.toString(),
          { capacity: 40 },
          moderatorId,
        ),
      );
      expect(response).toMatchObject({ statusCode: 409, code: 'CONFLICT' });
    });
  });

  describe('updateFlight (FLT-05, FLT-30)', () => {
    beforeEach(arrangeFlights);

    const update = (dto: UpdateFlightDto) =>
      service.updateFlight(current._id.toString(), dto, moderatorId);

    it('rejects an empty change with 400', async () => {
      await expect(update({})).rejects.toThrow(BadRequestException);
      expect(flightModel.findById).not.toHaveBeenCalled();
    });

    it('rejects the same cabin listed twice on cabins', async () => {
      const id = new Types.ObjectId().toString();
      const response = await responseOf(
        update({
          cabins: [
            { cabinId: id, capacity: 10 },
            { cabinId: id, priceMinor: 10 },
          ],
        }),
      );
      expect(response.details).toHaveProperty('cabins');
    });

    it('rejects a cabin entry with nothing to change on cabins', async () => {
      const response = await responseOf(
        update({ cabins: [{ cabinId: new Types.ObjectId().toString() }] }),
      );
      expect(response.details).toHaveProperty('cabins');
    });

    it('moves the times, records lastScheduleChangeAt and notifies only after the write', async () => {
      const order: string[] = [];
      written = flightOf({
        _id: current._id,
        departureLocal: '2030-11-20T12:00',
        departureUtc: new Date('2030-11-20T10:00:00.000Z'),
        arrivalLocal: '2030-11-20T16:30',
        arrivalUtc: new Date('2030-11-20T16:30:00.000Z'),
        lastScheduleChangeAt: new Date(),
      });
      const write = flightModel.findOneAndUpdate.getMockImplementation()!;
      flightModel.findOneAndUpdate.mockImplementation((...args: any[]) => {
        if (Array.isArray(args[1])) order.push('write');
        return write(...args);
      });
      notifyMock.mockImplementation(() => {
        order.push('notify');
      });

      const flight = await update({
        departureLocal: '2030-11-20T12:00',
        arrivalLocal: '2030-11-20T16:30',
      });

      const [filter, pipeline] = writeCall()!;
      expect(filter).toEqual({
        _id: current._id,
        status: FlightStatus.SCHEDULED,
        departureUtc: { $gt: expect.any(Date) },
      });
      expect(pipeline[0].$set).toMatchObject({
        departureLocal: { $literal: '2030-11-20T12:00' },
        departureUtc: { $literal: new Date('2030-11-20T10:00:00.000Z') },
        arrivalUtc: { $literal: new Date('2030-11-20T16:30:00.000Z') },
        departureLocalDate: { $literal: '2030-11-20' },
        lastScheduleChangeAt: '$$NOW',
      });
      expect(order).toEqual(['write', 'notify']);
      expect(notifyMock).toHaveBeenCalledWith({
        flightId: current._id.toString(),
        flightNumber: 'MS777',
        previousDepartureUtc: new Date('2030-11-20T08:00:00.000Z'),
        newDepartureUtc: new Date('2030-11-20T10:00:00.000Z'),
        previousArrivalUtc: new Date('2030-11-20T14:30:00.000Z'),
        newArrivalUtc: new Date('2030-11-20T16:30:00.000Z'),
      });
      expect(flight.departureLocal).toBe('2030-11-20T12:00');
    });

    it('does not stamp lastScheduleChangeAt or notify when the times sent are the current ones', async () => {
      await update({ departureLocal: '2030-11-20T10:00' });

      const [, pipeline] = writeCall()!;
      expect(pipeline[0].$set).not.toHaveProperty('lastScheduleChangeAt');
      expect(notifyMock).not.toHaveBeenCalled();
    });

    it('does not notify on a price-only change', async () => {
      const cabin = cabinOf();
      current = flightOf({ cabins: [cabin] });

      await update({
        cabins: [{ cabinId: cabin._id.toString(), priceMinor: 100 }],
      });

      const [, pipeline] = writeCall()!;
      expect(pipeline).toHaveLength(1);
      expect(pipeline[0].$set).toHaveProperty('cabins');
      expect(notifyMock).not.toHaveBeenCalled();
    });

    it('keeps the saved change when notifying fails', async () => {
      written = flightOf({
        _id: current._id,
        departureUtc: new Date('2030-11-20T09:00:00.000Z'),
      });
      notifyMock.mockRejectedValue(new Error('inbox down'));

      await expect(
        update({ departureLocal: '2030-11-20T11:00' }),
      ).resolves.toMatchObject({
        departureUtc: new Date('2030-11-20T09:00:00.000Z'),
      });
    });

    it('does not notify when the write is rejected', async () => {
      written = null;
      flightModel.findById
        .mockReturnValueOnce(query(current))
        .mockReturnValueOnce(
          query({ ...current, status: FlightStatus.CANCELLED }),
        );

      await expect(
        update({ departureLocal: '2030-11-20T11:00' }),
      ).rejects.toThrow(ConflictException);
      expect(notifyMock).not.toHaveBeenCalled();
    });

    it('validates the merged schedule: an arrival before the new departure is rejected on arrivalLocal', async () => {
      const response = await responseOf(
        update({ departureLocal: '2030-11-20T18:00' }),
      );
      expect(response.details).toHaveProperty('arrivalLocal');
      expect(writeCall()).toBeUndefined();
    });

    it('rejects an airport change on a flight with any booking with 409 FLIGHT_HAS_BOOKINGS', async () => {
      current = flightOf({
        cabins: [cabinOf({ heldCount: 1, seatsAvailable: 149 })],
      });

      const response = await responseOf(
        update({ destinationAirportId: 'DXB' }),
      );
      expect(response).toMatchObject({ code: 'FLIGHT_HAS_BOOKINGS' });
      expect(writeCall()).toBeUndefined();
    });

    it('changes the airports of a flight without bookings only if it still has none at write time', async () => {
      current = flightOf({ cabins: [cabinOf()] });

      await update({
        destinationAirportId: 'DXB',
        arrivalLocal: '2030-11-20T18:30',
      });

      const [filter, pipeline] = writeCall()!;
      expect(filter.cabins).toEqual({
        $not: {
          $elemMatch: {
            $or: [{ heldCount: { $gt: 0 } }, { confirmedCount: { $gt: 0 } }],
          },
        },
      });
      expect(pipeline[0].$set.destinationAirportId).toEqual({
        $literal: 'DXB',
      });
    });

    it('reports FLIGHT_HAS_BOOKINGS when a booking arrived before the airport change was written', async () => {
      written = null;
      flightModel.findById
        .mockReturnValueOnce(query(current))
        .mockReturnValueOnce(
          query({ ...current, cabins: [cabinOf({ confirmedCount: 1 })] }),
        );

      const response = await responseOf(
        update({
          destinationAirportId: 'DXB',
          arrivalLocal: '2030-11-20T18:30',
        }),
      );
      expect(response).toMatchObject({ code: 'FLIGHT_HAS_BOOKINGS' });
    });

    it('allows resending the current airports on a booked flight', async () => {
      current = flightOf({
        cabins: [cabinOf({ confirmedCount: 2, seatsAvailable: 148 })],
      });

      await update({
        originAirportId: 'CAI',
        departureLocal: '2030-11-20T11:00',
      });

      const [filter] = writeCall()!;
      expect(filter).not.toHaveProperty('cabins');
    });

    it('rejects a new departure date on which the flight number is taken with 409', async () => {
      flightModel.exists.mockReturnValue(query({ _id: new Types.ObjectId() }));

      const response = await responseOf(
        update({
          departureLocal: '2030-11-21T10:00',
          arrivalLocal: '2030-11-21T14:30',
        }),
      );
      expect(response).toMatchObject({
        code: 'FLIGHT_NUMBER_TAKEN',
        details: { flightNumber: [expect.stringContaining('2030-11-21')] },
      });
      expect(flightModel.exists).toHaveBeenCalledWith(
        expect.objectContaining({
          _id: { $ne: current._id },
          departureLocalDate: '2030-11-21',
        }),
      );
    });

    it('turns a duplicate-key race on the new date into 409 FLIGHT_NUMBER_TAKEN', async () => {
      flightModel.findOneAndUpdate.mockImplementation((_f: unknown, u: any) =>
        Array.isArray(u)
          ? { exec: jest.fn().mockRejectedValue(duplicateKey()) }
          : query(null),
      );

      const response = await responseOf(
        update({
          departureLocal: '2030-11-21T10:00',
          arrivalLocal: '2030-11-21T14:30',
        }),
      );
      expect(response).toMatchObject({ code: 'FLIGHT_NUMBER_TAKEN' });
    });

    it.each([FlightStatus.DEPARTED, FlightStatus.CANCELLED])(
      'rejects editing a %s flight with 409 INVALID_STATE_TRANSITION',
      async (status) => {
        current = flightOf({ status });

        const response = await responseOf(
          update({ departureLocal: '2030-11-20T11:00' }),
        );
        expect(response).toMatchObject({ code: 'INVALID_STATE_TRANSITION' });
        expect(writeCall()).toBeUndefined();
      },
    );

    it("rejects another airline's flight with 403", async () => {
      current = flightOf({ airlineId: new Types.ObjectId() });

      await expect(
        update({ departureLocal: '2030-11-20T11:00' }),
      ).rejects.toThrow(ForbiddenException);
    });
  });

  // ==========================================
  // FLT-30: Batch Departed Status Sync
  // ==========================================

  describe('syncDepartedStatus (FLT-30)', () => {
    it('updates past SCHEDULED flights to DEPARTED', async () => {
      flightModel.updateMany.mockReturnValue({
        exec: jest.fn().mockResolvedValue({ modifiedCount: 4 }),
      });

      const result = await service.syncDepartedStatus();
      expect(result.modifiedCount).toBe(4);
      expect(flightModel.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          status: FlightStatus.SCHEDULED,
        }),
        expect.objectContaining({
          $set: { status: FlightStatus.DEPARTED },
        }),
      );
    });
  });

  // ==========================================
  // FLT-08: Airline Baggage Policy
  // ==========================================
  describe('updateBaggagePolicy (FLT-08)', () => {
    const validDto: UpdateBaggagePolicyDto = {
      priceMinor: 5000,
      maxExtraBagsPerPassenger: 3,
    };
    const execResolving = (value: unknown) => ({
      lean: jest.fn().mockReturnThis(),
      exec: jest.fn().mockResolvedValue(value),
    });

    it('sets baggage policy with version 1 on initial creation, sets updatedAt, and logs POLICY_UPDATED', async () => {
      arrangeUpdate();
      airlineModel.findOneAndUpdate.mockReturnValue(
        execResolving({
          _id: airlineId,
          baggagePolicy: {
            priceMinor: 5000,
            maxExtraBagsPerPassenger: 3,
            version: 1,
            updatedAt: at,
          },
        }),
      );

      const result = await service.updateBaggagePolicy(
        airlineId.toString(),
        moderatorId,
        validDto,
      );

      expect(result).toEqual({
        priceMinor: 5000,
        maxExtraBagsPerPassenger: 3,
        version: 1,
        updatedAt: at,
      });

      expect(airlineModel.findOneAndUpdate).toHaveBeenCalledWith(
        { _id: airlineId.toString(), isActive: true },
        [
          {
            $set: {
              baggagePolicy: {
                $mergeObjects: [
                  {
                    $literal: {
                      priceMinor: 5000,
                      maxExtraBagsPerPassenger: 3,
                    },
                  },
                  {
                    version: {
                      $add: [{ $ifNull: ['$baggagePolicy.version', 0] }, 1],
                    },
                    updatedAt: '$$NOW',
                  },
                ],
              },
            },
          },
        ],
        { new: true, updatePipeline: true },
      );

      expect(auditService.record).toHaveBeenCalledWith({
        actorUserId: moderatorId,
        actorRole: AuditActorRole.AIRLINE_MODERATOR,
        action: AuditAction.POLICY_UPDATED,
        targetType: 'AIRLINE',
        targetId: airlineId.toString(),
        metadata: {
          policyType: 'BAGGAGE',
          version: 1,
          priceMinor: 5000,
          maxExtraBagsPerPassenger: 3,
        },
      });
    });

    it('increments version from 1 to 2 on subsequent update', async () => {
      arrangeUpdate();
      airlineModel.findOneAndUpdate.mockReturnValue(
        execResolving({
          _id: airlineId,
          baggagePolicy: {
            priceMinor: 6000,
            maxExtraBagsPerPassenger: 4,
            version: 2,
            updatedAt: at,
          },
        }),
      );

      const result = await service.updateBaggagePolicy(
        airlineId.toString(),
        moderatorId,
        { priceMinor: 6000, maxExtraBagsPerPassenger: 4 },
      );

      expect(result.version).toBe(2);
      expect(result.priceMinor).toBe(6000);
      expect(result.maxExtraBagsPerPassenger).toBe(4);
    });

    it('rejects unassigned airline moderator with 403 FORBIDDEN', async () => {
      usersService.findAssignedProviderId.mockResolvedValue(
        new Types.ObjectId().toString(),
      );

      await expect(
        service.updateBaggagePolicy(
          airlineId.toString(),
          moderatorId,
          validDto,
        ),
      ).rejects.toThrow(ForbiddenException);

      expect(airlineModel.findOneAndUpdate).not.toHaveBeenCalled();
      expect(auditService.record).not.toHaveBeenCalled();
    });

    it('rejects malformed airline ID with 404 NOT_FOUND', async () => {
      await expect(
        service.updateBaggagePolicy('malformed-id', moderatorId, validDto),
      ).rejects.toThrow(NotFoundException);

      expect(usersService.findAssignedProviderId).not.toHaveBeenCalled();
    });

    it('rejects non-existent airline ID with 404 NOT_FOUND', async () => {
      usersService.findAssignedProviderId.mockResolvedValue(
        airlineId.toString(),
      );
      airlineModel.findOne.mockReturnValue(query(null));

      await expect(
        service.updateBaggagePolicy(
          airlineId.toString(),
          moderatorId,
          validDto,
        ),
      ).rejects.toThrow(NotFoundException);

      expect(airlineModel.findOneAndUpdate).not.toHaveBeenCalled();
    });
  });

  // ==========================================
  // FLT-09: Airline Cancellation Policy
  // ==========================================
  describe('updateCancellationPolicy (FLT-09)', () => {
    const validDto: UpdateCancellationPolicyDto = {
      cancellationTiers: [
        { daysBeforeDeparture: 1, refundPercent: 50 },
        { daysBeforeDeparture: 7, refundPercent: 100 },
      ],
    };
    const execResolving = (value: unknown) => ({
      lean: jest.fn().mockReturnThis(),
      exec: jest.fn().mockResolvedValue(value),
    });

    it('stores tiers sorted descending by daysBeforeDeparture, converts to hours, increments version, and logs POLICY_UPDATED', async () => {
      arrangeUpdate();
      airlineModel.findOneAndUpdate.mockReturnValue(
        execResolving({
          _id: airlineId,
          cancellationPolicy: {
            version: 1,
            updatedAt: at,
            refundable: true,
            tiers: [
              { minHoursBefore: 168, refundPercent: 100, flatFeeMinor: 0 },
              { minHoursBefore: 24, refundPercent: 50, flatFeeMinor: 0 },
            ],
          },
        }),
      );

      const result = await service.updateCancellationPolicy(
        airlineId.toString(),
        moderatorId,
        validDto,
      );

      expect(result).toEqual({
        cancellationTiers: [
          { daysBeforeDeparture: 7, refundPercent: 100 },
          { daysBeforeDeparture: 1, refundPercent: 50 },
        ],
        cancellationPolicyVersion: 1,
        updatedAt: at,
      });

      const [, pipeline] = airlineModel.findOneAndUpdate.mock.calls[0] as [
        unknown,
        [{ $set: { cancellationPolicy: any } }],
      ];
      expect(pipeline[0].$set.cancellationPolicy).toEqual({
        $mergeObjects: [
          {
            $literal: {
              refundable: true,
              tiers: [
                { minHoursBefore: 168, refundPercent: 100, flatFeeMinor: 0 },
                { minHoursBefore: 24, refundPercent: 50, flatFeeMinor: 0 },
              ],
            },
          },
          {
            version: {
              $add: [{ $ifNull: ['$cancellationPolicy.version', 0] }, 1],
            },
            updatedAt: '$$NOW',
          },
        ],
      });

      expect(auditService.record).toHaveBeenCalledWith({
        actorUserId: moderatorId,
        actorRole: AuditActorRole.AIRLINE_MODERATOR,
        action: AuditAction.POLICY_UPDATED,
        targetType: 'AIRLINE',
        targetId: airlineId.toString(),
        metadata: {
          policyType: 'CANCELLATION',
          version: 1,
          refundable: true,
          tierCount: 2,
        },
      });
    });

    it('supports tiers property alias on DTO', async () => {
      arrangeUpdate();
      airlineModel.findOneAndUpdate.mockReturnValue(
        execResolving({
          _id: airlineId,
          cancellationPolicy: {
            version: 1,
            updatedAt: at,
            refundable: true,
            tiers: [{ minHoursBefore: 72, refundPercent: 80, flatFeeMinor: 0 }],
          },
        }),
      );

      const result = await service.updateCancellationPolicy(
        airlineId.toString(),
        moderatorId,
        {
          tiers: [{ daysBeforeDeparture: 3, refundPercent: 80 }],
        },
      );

      expect(result.cancellationTiers).toEqual([
        { daysBeforeDeparture: 3, refundPercent: 80 },
      ]);
      expect(result.cancellationPolicyVersion).toBe(1);
    });

    it('stores an empty tier list as a non-refundable policy', async () => {
      arrangeUpdate();
      airlineModel.findOneAndUpdate.mockReturnValue(
        execResolving({
          _id: airlineId,
          cancellationPolicy: {
            version: 2,
            updatedAt: at,
            refundable: false,
            tiers: [],
          },
        }),
      );

      await service.updateCancellationPolicy(
        airlineId.toString(),
        moderatorId,
        { cancellationTiers: [] },
      );

      const [, pipeline] = airlineModel.findOneAndUpdate.mock.calls[0] as [
        unknown,
        [{ $set: { cancellationPolicy: any } }],
      ];
      const [storedObj] = pipeline[0].$set.cancellationPolicy.$mergeObjects;
      expect(storedObj.$literal).toEqual({ refundable: false, tiers: [] });
    });

    it('rejects duplicate tier thresholds with 400 VALIDATION_FAILED', async () => {
      arrangeUpdate();

      await expect(
        service.updateCancellationPolicy(airlineId.toString(), moderatorId, {
          cancellationTiers: [
            { daysBeforeDeparture: 3, refundPercent: 50 },
            { daysBeforeDeparture: 3, refundPercent: 70 },
          ],
        }),
      ).rejects.toMatchObject({
        response: {
          code: 'VALIDATION_FAILED',
          details: {
            cancellationTiers: [
              'Each cancellation tier needs a different daysBeforeDeparture',
            ],
          },
        },
      });

      expect(airlineModel.findOneAndUpdate).not.toHaveBeenCalled();
      expect(auditService.record).not.toHaveBeenCalled();
    });

    it('does not mutate the tiers array passed to it', async () => {
      arrangeUpdate();
      airlineModel.findOneAndUpdate.mockReturnValue(
        execResolving({
          _id: airlineId,
          cancellationPolicy: {
            version: 1,
            updatedAt: at,
            refundable: true,
            tiers: [],
          },
        }),
      );

      const inputTiers = [
        { daysBeforeDeparture: 1, refundPercent: 50 },
        { daysBeforeDeparture: 7, refundPercent: 100 },
      ];

      await service.updateCancellationPolicy(
        airlineId.toString(),
        moderatorId,
        { cancellationTiers: inputTiers },
      );

      expect(inputTiers.map((t) => t.daysBeforeDeparture)).toEqual([1, 7]);
    });

    it('rejects unassigned airline moderator with 403 FORBIDDEN', async () => {
      usersService.findAssignedProviderId.mockResolvedValue(
        new Types.ObjectId().toString(),
      );

      await expect(
        service.updateCancellationPolicy(
          airlineId.toString(),
          moderatorId,
          validDto,
        ),
      ).rejects.toThrow(ForbiddenException);

      expect(airlineModel.findOneAndUpdate).not.toHaveBeenCalled();
      expect(auditService.record).not.toHaveBeenCalled();
    });

    it('rejects malformed airline ID with 404 NOT_FOUND', async () => {
      await expect(
        service.updateCancellationPolicy('invalid-id', moderatorId, validDto),
      ).rejects.toThrow(NotFoundException);

      expect(usersService.findAssignedProviderId).not.toHaveBeenCalled();
    });

    it('rejects non-existent airline ID with 404 NOT_FOUND', async () => {
      usersService.findAssignedProviderId.mockResolvedValue(
        airlineId.toString(),
      );
      airlineModel.findOne.mockReturnValue(query(null));

      await expect(
        service.updateCancellationPolicy(
          airlineId.toString(),
          moderatorId,
          validDto,
        ),
      ).rejects.toThrow(NotFoundException);

      expect(airlineModel.findOneAndUpdate).not.toHaveBeenCalled();
    });
  });

  // ==========================================
  // FLT-09: Refund Calculation Helper
  // ==========================================
  describe('calculateCancellationRefund (FLT-09)', () => {
    const policy: CancellationPolicy = {
      version: 1,
      updatedAt: at,
      refundable: true,
      tiers: [
        { minHoursBefore: 168, refundPercent: 100, flatFeeMinor: 0 }, // 7 days
        { minHoursBefore: 72, refundPercent: 50, flatFeeMinor: 0 }, // 3 days
        { minHoursBefore: 24, refundPercent: 25, flatFeeMinor: 0 }, // 1 day
      ],
    };

    it('returns exact threshold match for highest tier', () => {
      const result = service.calculateCancellationRefund(10000, 7, policy);
      expect(result).toEqual({ refundMinor: 10000, refundPercent: 100 });
    });

    it('returns exact threshold match for middle tier', () => {
      const result = service.calculateCancellationRefund(10000, 3, policy);
      expect(result).toEqual({ refundMinor: 5000, refundPercent: 50 });
    });

    it('returns exact threshold match for lowest tier', () => {
      const result = service.calculateCancellationRefund(10000, 1, policy);
      expect(result).toEqual({ refundMinor: 2500, refundPercent: 25 });
    });

    it('returns between-tiers match (e.g. 5 days selects 3-day tier)', () => {
      const result = service.calculateCancellationRefund(10000, 5, policy);
      expect(result).toEqual({ refundMinor: 5000, refundPercent: 50 });
    });

    it('returns above-highest-tier match (e.g. 14 days selects 7-day tier)', () => {
      const result = service.calculateCancellationRefund(10000, 14, policy);
      expect(result).toEqual({ refundMinor: 10000, refundPercent: 100 });
    });

    it('returns 0% for below-lowest-tier match (e.g. 0 days remaining)', () => {
      const result = service.calculateCancellationRefund(10000, 0, policy);
      expect(result).toEqual({ refundMinor: 0, refundPercent: 0 });
    });

    it('returns 0% for empty tiers', () => {
      const emptyPolicy: CancellationPolicy = {
        version: 1,
        updatedAt: at,
        refundable: true,
        tiers: [],
      };
      const result = service.calculateCancellationRefund(
        10000,
        10,
        emptyPolicy,
      );
      expect(result).toEqual({ refundMinor: 0, refundPercent: 0 });
    });

    it('returns 0% when policy refundable is false', () => {
      const nonRefundable: CancellationPolicy = {
        version: 1,
        updatedAt: at,
        refundable: false,
        tiers: policy.tiers,
      };
      const result = service.calculateCancellationRefund(
        10000,
        10,
        nonRefundable,
      );
      expect(result).toEqual({ refundMinor: 0, refundPercent: 0 });
    });

    it('returns 0% when policy is null or undefined', () => {
      expect(service.calculateCancellationRefund(10000, 10, null)).toEqual({
        refundMinor: 0,
        refundPercent: 0,
      });
      expect(service.calculateCancellationRefund(10000, 10, undefined)).toEqual({
        refundMinor: 0,
        refundPercent: 0,
      });
    });

    it('returns 0% when daysRemaining is negative or paidMinor <= 0', () => {
      expect(service.calculateCancellationRefund(10000, -1, policy)).toEqual({
        refundMinor: 0,
        refundPercent: 0,
      });
      expect(service.calculateCancellationRefund(0, 10, policy)).toEqual({
        refundMinor: 0,
        refundPercent: 0,
      });
    });

    it('works as standalone exported calculateCancellationRefund function', () => {
      expect(calculateCancellationRefund(10000, 7, policy)).toEqual({
        refundMinor: 10000,
        refundPercent: 100,
      });
    });
  });
});
