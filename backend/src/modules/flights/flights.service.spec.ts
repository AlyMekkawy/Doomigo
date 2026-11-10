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

import { CabinClass, Role } from '../../common/enums/shared.enums';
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
} from './flights.service';
import { Airline } from './schemas/airline.schema';
import { Flight } from './schemas/flight.schema';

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
    findById: jest.fn(),
    findOne: jest.fn(),
    findOneAndUpdate: jest.fn(),
    updateOne: jest.fn(),
    updateMany: jest.fn(),
  };

  const usersService = { findAssignedProviderId: jest.fn() };
  const storageService = { save: jest.fn(), delete: jest.fn() };
  const referenceDataService = { findAirportById: jest.fn() };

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
      await expect(
        service.createAirline(dto, { buffer: gif }),
      ).rejects.toThrow(BadRequestException);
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

      await expect(
        service.createAirline(dto, { buffer: PNG }),
      ).rejects.toThrow('db down');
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
  // FLT-03, FLT-30: Flight Creation Tests
  // ==========================================

  describe('createFlight (FLT-03, FLT-30)', () => {
    const createFlightPayload = {
      flightNumber: 'MS777',
      originAirportId: 'CAI',
      destinationAirportId: 'LHR',
      departureLocal: '2026-11-20T10:00',
      arrivalLocal: '2026-11-20T14:30',
    };

    const mockOriginAirport = {
      id: 'CAI',
      iataCode: 'CAI',
      name: 'Cairo International',
      timeZone: 'Africa/Cairo',
    };

    const mockDestAirport = {
      id: 'LHR',
      iataCode: 'LHR',
      name: 'Heathrow Airport',
      timeZone: 'Europe/London',
    };

    beforeEach(() => {
      usersService.findAssignedProviderId.mockResolvedValue(
        airlineId.toString(),
      );
      airlineModel.findOne.mockReturnValue({
        exec: jest.fn().mockResolvedValue(stored()),
      });
      referenceDataService.findAirportById.mockImplementation(
        (code: string) => {
          if (code === 'CAI') return Promise.resolve(mockOriginAirport);
          if (code === 'LHR') return Promise.resolve(mockDestAirport);
          return Promise.reject(new NotFoundException('Airport not found'));
        },
      );
      flightModel.findOne.mockReturnValue({
        exec: jest.fn().mockResolvedValue(null),
      });
    });

    it('creates a flight with correct UTC conversion and SCHEDULED status', async () => {
      const flight = await service.createFlight(
        createFlightPayload,
        moderatorId,
        Role.AIRLINE_MODERATOR,
      );

      expect(flightModel.create).toHaveBeenCalledWith(
        expect.objectContaining({
          flightNumber: 'MS777',
          originAirportId: 'CAI',
          destinationAirportId: 'LHR',
          departureLocal: '2026-11-20T10:00',
          arrivalLocal: '2026-11-20T14:30',
          departureLocalDate: '2026-11-20',
          departureUtc: new Date('2026-11-20T08:00:00.000Z'),
          arrivalUtc: new Date('2026-11-20T14:30:00.000Z'),
          status: FlightStatus.SCHEDULED,
          cabins: [],
        }),
      );
      expect(flight).toBeDefined();
    });

    it('rejects if origin and destination airports are identical', async () => {
      await expect(
        service.createFlight(
          { ...createFlightPayload, destinationAirportId: 'CAI' },
          moderatorId,
          Role.AIRLINE_MODERATOR,
        ),
      ).rejects.toThrow(BadRequestException);
    });

    it('rejects if departure time is in the past', async () => {
      await expect(
        service.createFlight(
          {
            ...createFlightPayload,
            departureLocal: '2020-01-01T10:00',
            arrivalLocal: '2020-01-01T14:00',
          },
          moderatorId,
          Role.AIRLINE_MODERATOR,
        ),
      ).rejects.toThrow(BadRequestException);
    });

    it('rejects if arrival time is before or equal to departure time in UTC', async () => {
      await expect(
        service.createFlight(
          {
            ...createFlightPayload,
            departureLocal: '2026-11-20T14:00',
            arrivalLocal: '2026-11-20T10:00',
          },
          moderatorId,
          Role.AIRLINE_MODERATOR,
        ),
      ).rejects.toThrow(BadRequestException);
    });

    it('rejects duplicate flight number on same departure date for same airline', async () => {
      flightModel.findOne.mockReturnValue({
        exec: jest.fn().mockResolvedValue({ _id: new Types.ObjectId() }),
      });

      await expect(
        service.createFlight(
          createFlightPayload,
          moderatorId,
          Role.AIRLINE_MODERATOR,
        ),
      ).rejects.toThrow(ConflictException);
    });

    it('rejects if moderator has no assigned airline', async () => {
      usersService.findAssignedProviderId.mockResolvedValue(null);

      await expect(
        service.createFlight(
          createFlightPayload,
          moderatorId,
          Role.AIRLINE_MODERATOR,
        ),
      ).rejects.toThrow(ForbiddenException);
    });
  });

  // ==========================================
  // FLT-03, FLT-30: Flight Lookup Tests
  // ==========================================

  describe('findFlightById (FLT-03, FLT-30)', () => {
    it('records DEPARTED with one conditional update once departureUtc has passed (FLT-30)', async () => {
      const id = new Types.ObjectId().toString();
      const departed = { _id: id, status: FlightStatus.DEPARTED };
      flightModel.findOneAndUpdate.mockReturnValue({
        exec: jest.fn().mockResolvedValue(departed),
      });

      const result = await service.findFlightById(id);

      expect(result).toBe(departed);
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
      const id = new Types.ObjectId().toString();
      const scheduled = { _id: id, status: FlightStatus.SCHEDULED };
      flightModel.findOneAndUpdate.mockReturnValue({
        exec: jest.fn().mockResolvedValue(null),
      });
      flightModel.findById.mockReturnValue({
        exec: jest.fn().mockResolvedValue(scheduled),
      });

      await expect(service.findFlightById(id)).resolves.toBe(scheduled);
    });

    it('throws NotFoundException for non-existent flight', async () => {
      flightModel.findOneAndUpdate.mockReturnValue({
        exec: jest.fn().mockResolvedValue(null),
      });
      flightModel.findById.mockReturnValue({
        exec: jest.fn().mockResolvedValue(null),
      });

      await expect(
        service.findFlightById(new Types.ObjectId().toString()),
      ).rejects.toThrow(NotFoundException);
    });
  });

  // ==========================================
  // FLT-04: Cabin Management Tests
  // ==========================================

  describe('addCabin (FLT-04)', () => {
    const createCabinDto: CreateCabinDto = {
      cabinClass: CabinClass.ECONOMY,
      capacity: 180,
      priceMinor: 25000,
      freeBagCount: 1,
      maxWeightKgPerBag: 23,
    };

    let scheduledFlight: any;

    beforeEach(() => {
      scheduledFlight = {
        _id: new Types.ObjectId(),
        airlineId,
        departureUtc: new Date(Date.now() + 86400000 * 5),
        status: FlightStatus.SCHEDULED,
        cabins: [],
        save: jest.fn().mockImplementation(function (this: any) {
          return Promise.resolve(this);
        }),
      };

      usersService.findAssignedProviderId.mockResolvedValue(
        airlineId.toString(),
      );
      flightModel.findById.mockReturnValue({
        exec: jest.fn().mockResolvedValue(scheduledFlight),
      });
    });

    it('adds cabin to flight with initialized inventory counters', async () => {
      const result = await service.addCabin(
        scheduledFlight._id.toString(),
        createCabinDto,
        moderatorId,
        Role.AIRLINE_MODERATOR,
      );

      expect(result.cabins).toHaveLength(1);
      const cabin = result.cabins[0];
      expect(cabin.cabinClass).toBe(CabinClass.ECONOMY);
      expect(cabin.capacity).toBe(180);
      expect(cabin.seatsAvailable).toBe(180);
      expect(cabin.heldCount).toBe(0);
      expect(cabin.confirmedCount).toBe(0);
      expect(cabin.fares.adultMinor).toBe(25000);
      expect(cabin.fares.infantMinor).toBe(2500);
    });

    it('rejects adding duplicate cabin class to the same flight', async () => {
      scheduledFlight.cabins.push({
        _id: new Types.ObjectId(),
        cabinClass: CabinClass.ECONOMY,
        capacity: 100,
      });

      await expect(
        service.addCabin(
          scheduledFlight._id.toString(),
          createCabinDto,
          moderatorId,
          Role.AIRLINE_MODERATOR,
        ),
      ).rejects.toThrow(ConflictException);
    });

    it('rejects adding cabin if flight is departed or cancelled', async () => {
      scheduledFlight.status = FlightStatus.CANCELLED;

      await expect(
        service.addCabin(
          scheduledFlight._id.toString(),
          createCabinDto,
          moderatorId,
          Role.AIRLINE_MODERATOR,
        ),
      ).rejects.toThrow(ConflictException);
    });
  });

  // ==========================================
  // FLT-04, FLT-05: Update Cabin Tests
  // ==========================================

  describe('updateCabin (FLT-04, FLT-05)', () => {
    let flightWithCabin: any;
    let cabinId: string;

    beforeEach(() => {
      cabinId = new Types.ObjectId().toString();
      flightWithCabin = {
        _id: new Types.ObjectId(),
        airlineId,
        departureUtc: new Date(Date.now() + 86400000 * 5),
        status: FlightStatus.SCHEDULED,
        cabins: [
          {
            _id: new Types.ObjectId(cabinId),
            cabinClass: CabinClass.ECONOMY,
            capacity: 150,
            seatsAvailable: 130,
            heldCount: 10,
            confirmedCount: 10,
            priceMinor: 20000,
            fares: { adultMinor: 20000, childMinor: 20000, infantMinor: 2000 },
            freeBagCount: 1,
            maxWeightKgPerBag: 23,
          },
        ],
        save: jest.fn().mockImplementation(function (this: any) {
          return Promise.resolve(this);
        }),
      };

      usersService.findAssignedProviderId.mockResolvedValue(
        airlineId.toString(),
      );
      flightModel.findById.mockReturnValue({
        exec: jest.fn().mockResolvedValue(flightWithCabin),
      });
    });

    it('updates capacity and recomputes seatsAvailable', async () => {
      const result = await service.updateCabin(
        flightWithCabin._id.toString(),
        cabinId,
        { capacity: 180 },
        moderatorId,
        Role.AIRLINE_MODERATOR,
      );

      const cabin = result.cabins[0];
      expect(cabin.capacity).toBe(180);
      expect(cabin.seatsAvailable).toBe(160);
    });

    it('rejects capacity reduction below heldCount + confirmedCount', async () => {
      await expect(
        service.updateCabin(
          flightWithCabin._id.toString(),
          cabinId,
          { capacity: 15 },
          moderatorId,
          Role.AIRLINE_MODERATOR,
        ),
      ).rejects.toThrow(ConflictException);
    });

    it('updates priceMinor and updates fares', async () => {
      const result = await service.updateCabin(
        flightWithCabin._id.toString(),
        cabinId,
        { priceMinor: 30000 },
        moderatorId,
        Role.AIRLINE_MODERATOR,
      );

      const cabin = result.cabins[0];
      expect(cabin.priceMinor).toBe(30000);
      expect(cabin.fares.adultMinor).toBe(30000);
      expect(cabin.fares.infantMinor).toBe(3000);
    });
  });

  // ==========================================
  // FLT-05, FLT-30: Update Flight Tests
  // ==========================================

  describe('updateFlight (FLT-05, FLT-30)', () => {
    let flight: any;

    beforeEach(() => {
      flight = {
        _id: new Types.ObjectId(),
        airlineId,
        flightNumber: 'MS777',
        originAirportId: 'CAI',
        destinationAirportId: 'LHR',
        departureLocal: '2026-11-20T10:00',
        arrivalLocal: '2026-11-20T14:30',
        departureLocalDate: '2026-11-20',
        departureUtc: new Date('2026-11-20T08:00:00.000Z'),
        arrivalUtc: new Date('2026-11-20T14:30:00.000Z'),
        status: FlightStatus.SCHEDULED,
        cabins: [],
        save: jest.fn().mockImplementation(function (this: any) {
          return Promise.resolve(this);
        }),
      };

      usersService.findAssignedProviderId.mockResolvedValue(
        airlineId.toString(),
      );
      flightModel.findById.mockReturnValue({
        exec: jest.fn().mockResolvedValue(flight),
      });
      flightModel.findOne.mockReturnValue({
        exec: jest.fn().mockResolvedValue(null),
      });

      referenceDataService.findAirportById.mockImplementation(
        (code: string) => {
          if (code === 'CAI') {
            return Promise.resolve({
              id: 'CAI',
              iataCode: 'CAI',
              timeZone: 'Africa/Cairo',
            });
          }
          if (code === 'LHR') {
            return Promise.resolve({
              id: 'LHR',
              iataCode: 'LHR',
              timeZone: 'Europe/London',
            });
          }
          return Promise.reject(new NotFoundException('Airport not found'));
        },
      );
    });

    it('updates departureLocal, recomputes UTC, and triggers notification hook', async () => {
      const updateDto: UpdateFlightDto = {
        departureLocal: '2026-11-20T12:00',
      };

      const result = await service.updateFlight(
        flight._id.toString(),
        updateDto,
        moderatorId,
        Role.AIRLINE_MODERATOR,
      );

      expect(result.departureLocal).toBe('2026-11-20T12:00');
      expect(result.departureUtc).toEqual(
        new Date('2026-11-20T10:00:00.000Z'),
      );
      expect(result.lastScheduleChangeAt).toBeDefined();
      expect(notifyMock).toHaveBeenCalledWith(
        expect.objectContaining({
          flightId: flight._id.toString(),
          flightNumber: 'MS777',
        }),
      );
    });

    it('rejects changing airports if any cabin has bookings', async () => {
      flight.cabins = [
        {
          _id: new Types.ObjectId(),
          cabinClass: CabinClass.ECONOMY,
          capacity: 100,
          heldCount: 1,
          confirmedCount: 0,
        },
      ];

      await expect(
        service.updateFlight(
          flight._id.toString(),
          { destinationAirportId: 'CDG' },
          moderatorId,
          Role.AIRLINE_MODERATOR,
        ),
      ).rejects.toThrow(ConflictException);
    });

    it('rejects update if flight is departed (FLT-30)', async () => {
      flight.status = FlightStatus.DEPARTED;

      await expect(
        service.updateFlight(
          flight._id.toString(),
          { flightNumber: 'MS778' },
          moderatorId,
          Role.AIRLINE_MODERATOR,
        ),
      ).rejects.toThrow(ConflictException);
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
});
