import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { getModelToken } from '@nestjs/mongoose';
import { Test, TestingModule } from '@nestjs/testing';
import { Types } from 'mongoose';

import { CabinClass, Role } from '../../common/enums/shared.enums';
import { ImageUploadService } from '../../common/media/image-upload.service';
import { StorageService } from '../../common/media/storage.service';
import { ReferenceDataService } from '../reference-data/reference-data.service';
import { UsersService } from '../users/users.service';
import { CreateAirlineDto } from './dto/create-airline.dto';
import { CreateCabinDto } from './dto/create-cabin.dto';
import { UpdateAirlineDto } from './dto/update-airline.dto';
import { UpdateFlightDto } from './dto/update-flight.dto';
import { FlightStatus } from './flights.enums';
import {
  FLIGHT_BOOKING_NOTIFIER,
  FlightBookingNotifier,
  FlightsService,
} from './flights.service';
import { Airline } from './schemas/airline.schema';
import { Flight } from './schemas/flight.schema';

describe('FlightsService', () => {
  let service: FlightsService;

  const mockAirlineId = new Types.ObjectId().toString();
  const mockModeratorId = new Types.ObjectId().toString();

  const mockExistingAirline = {
    _id: new Types.ObjectId(mockAirlineId),
    name: 'EgyptAir',
    code: 'MS',
    description: 'National carrier',
    logo: {
      _id: new Types.ObjectId(),
      url: '/uploads/old-logo.png',
      storageKey: 'old-logo.png',
      mimeType: 'image/png',
      sizeBytes: 1000,
      uploadedAt: new Date(),
    },
    isActive: true,
  };

  const airlineModel: any = {
    create: jest.fn(),
    findOne: jest.fn(),
    findOneAndUpdate: jest.fn(),
  };

  const flightModel: any = {
    create: jest.fn(),
    findById: jest.fn(),
    findOne: jest.fn(),
    updateMany: jest.fn(),
  };

  const referenceDataService = {
    findAirportById: jest.fn(),
  };

  const usersService = {
    findAssignedProviderId: jest.fn(),
  };

  const storageService = {
    save: jest.fn(),
    delete: jest.fn(),
  };

  const imageUploadService = {
    processUpload: jest.fn(),
  };

  const notifyMock = jest.fn();
  const mockNotifier: FlightBookingNotifier = {
    notifyScheduleChange: notifyMock,
  };

  beforeEach(async () => {
    jest.resetAllMocks();

    airlineModel.create = jest.fn().mockImplementation((dto) =>
      Promise.resolve({
        _id: new Types.ObjectId(mockAirlineId),
        ...dto,
      }),
    );
    airlineModel.findOne = jest.fn();
    airlineModel.findOneAndUpdate = jest.fn();

    flightModel.create = jest.fn().mockImplementation((dto) =>
      Promise.resolve({
        _id: new Types.ObjectId(),
        ...dto,
        save: jest.fn().mockResolvedValue(dto),
      }),
    );
    flightModel.findById = jest.fn();
    flightModel.findOne = jest.fn();
    flightModel.updateMany = jest.fn();

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        FlightsService,
        {
          provide: getModelToken(Airline.name),
          useValue: airlineModel,
        },
        {
          provide: getModelToken(Flight.name),
          useValue: flightModel,
        },
        {
          provide: ReferenceDataService,
          useValue: referenceDataService,
        },
        {
          provide: UsersService,
          useValue: usersService,
        },
        {
          provide: StorageService,
          useValue: storageService,
        },
        {
          provide: ImageUploadService,
          useValue: imageUploadService,
        },
        {
          provide: FLIGHT_BOOKING_NOTIFIER,
          useValue: mockNotifier,
        },
      ],
    }).compile();

    service = module.get<FlightsService>(FlightsService);
  });

  // ==========================================
  // FLT-01: Airline Profile Tests
  // ==========================================

  describe('createAirline', () => {
    const dto: CreateAirlineDto = {
      name: 'EgyptAir',
      code: 'ms',
      description: 'National carrier of Egypt',
    };

    it('creates an airline profile when caller is ADMIN', async () => {
      airlineModel.findOne.mockReturnValue({
        exec: jest.fn().mockResolvedValue(null),
      });

      const result = await service.createAirline(dto, undefined, Role.ADMIN);

      expect(airlineModel.create).toHaveBeenCalledWith({
        name: 'EgyptAir',
        code: 'MS',
        description: 'National carrier of Egypt',
        logo: null,
        isActive: true,
      });
      expect(result.code).toBe('MS');
    });

    it('rejects creation if caller is not an ADMIN', async () => {
      await expect(
        service.createAirline(dto, undefined, Role.TRAVELER),
      ).rejects.toThrow(ForbiddenException);
    });

    it('rejects creation if airline code already exists', async () => {
      airlineModel.findOne.mockReturnValue({
        exec: jest.fn().mockResolvedValue(mockExistingAirline),
      });

      await expect(
        service.createAirline(dto, undefined, Role.ADMIN),
      ).rejects.toThrow(ConflictException);
    });
  });

  describe('findAirlineById', () => {
    it('returns an active airline document', async () => {
      airlineModel.findOne.mockReturnValue({
        exec: jest.fn().mockResolvedValue(mockExistingAirline),
      });

      const result = await service.findAirlineById(mockAirlineId);
      expect(result).toEqual(mockExistingAirline);
    });

    it('throws NotFoundException for invalid ObjectId or missing airline', async () => {
      await expect(service.findAirlineById('invalid-id')).rejects.toThrow(
        NotFoundException,
      );

      airlineModel.findOne.mockReturnValue({
        exec: jest.fn().mockResolvedValue(null),
      });
      await expect(service.findAirlineById(mockAirlineId)).rejects.toThrow(
        NotFoundException,
      );
    });
  });

  describe('updateAirline', () => {
    const updateDto: UpdateAirlineDto = {
      name: 'Updated EgyptAir',
      code: 'eg',
    };

    it('allows assigned airline moderator to update profile and code', async () => {
      usersService.findAssignedProviderId.mockResolvedValue(mockAirlineId);
      airlineModel.findOne
        .mockReturnValueOnce({
          exec: jest.fn().mockResolvedValue(mockExistingAirline),
        })
        .mockReturnValueOnce({
          exec: jest.fn().mockResolvedValue(null),
        });
      airlineModel.findOneAndUpdate.mockReturnValue({
        exec: jest.fn().mockResolvedValue({
          ...mockExistingAirline,
          name: 'Updated EgyptAir',
          code: 'EG',
        }),
      });

      const result = await service.updateAirline(
        mockAirlineId,
        mockModeratorId,
        updateDto,
        undefined,
        Role.AIRLINE_MODERATOR,
      );

      expect(result.name).toBe('Updated EgyptAir');
      expect(result.code).toBe('EG');
    });

    it('rejects if moderator is assigned to a different airline', async () => {
      usersService.findAssignedProviderId.mockResolvedValue(
        new Types.ObjectId().toString(),
      );

      await expect(
        service.updateAirline(
          mockAirlineId,
          mockModeratorId,
          updateDto,
          undefined,
          Role.AIRLINE_MODERATOR,
        ),
      ).rejects.toThrow(ForbiddenException);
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
      usersService.findAssignedProviderId.mockResolvedValue(mockAirlineId);
      airlineModel.findOne.mockReturnValue({
        exec: jest.fn().mockResolvedValue(mockExistingAirline),
      });
      referenceDataService.findAirportById.mockImplementation((code: string) => {
        if (code === 'CAI') return Promise.resolve(mockOriginAirport);
        if (code === 'LHR') return Promise.resolve(mockDestAirport);
        return Promise.reject(new NotFoundException('Airport not found'));
      });
      flightModel.findOne.mockReturnValue({
        exec: jest.fn().mockResolvedValue(null),
      });
    });

    it('creates a flight with correct UTC conversion and SCHEDULED status', async () => {
      const flight = await service.createFlight(
        createFlightPayload,
        mockModeratorId,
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
          mockModeratorId,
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
          mockModeratorId,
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
            arrivalLocal: '2026-11-20T10:00', // In UTC: arr 10:00Z <= dep 12:00Z
          },
          mockModeratorId,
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
          mockModeratorId,
          Role.AIRLINE_MODERATOR,
        ),
      ).rejects.toThrow(ConflictException);
    });

    it('rejects if moderator has no assigned airline', async () => {
      usersService.findAssignedProviderId.mockResolvedValue(null);

      await expect(
        service.createFlight(
          createFlightPayload,
          mockModeratorId,
          Role.AIRLINE_MODERATOR,
        ),
      ).rejects.toThrow(ForbiddenException);
    });
  });

  // ==========================================
  // FLT-03, FLT-30: Flight Lookup Tests
  // ==========================================

  describe('findFlightById (FLT-03, FLT-30)', () => {
    it('returns flight and lazily updates status to DEPARTED if departureUtc <= now', async () => {
      const pastFlight: any = {
        _id: new Types.ObjectId(),
        flightNumber: 'MS777',
        departureUtc: new Date(Date.now() - 3600000), // 1 hour ago
        status: FlightStatus.SCHEDULED,
        save: jest.fn().mockResolvedValue(true),
      };

      flightModel.findById.mockReturnValue({
        exec: jest.fn().mockResolvedValue(pastFlight),
      });

      const result = await service.findFlightById(pastFlight._id.toString());
      expect(result.status).toBe(FlightStatus.DEPARTED);
      expect(pastFlight.save).toHaveBeenCalled();
    });

    it('throws NotFoundException for non-existent flight', async () => {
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
        airlineId: new Types.ObjectId(mockAirlineId),
        departureUtc: new Date(Date.now() + 86400000 * 5), // 5 days in future
        status: FlightStatus.SCHEDULED,
        cabins: [],
        save: jest.fn().mockImplementation(function (this: any) {
          return Promise.resolve(this);
        }),
      };

      usersService.findAssignedProviderId.mockResolvedValue(mockAirlineId);
      flightModel.findById.mockReturnValue({
        exec: jest.fn().mockResolvedValue(scheduledFlight),
      });
    });

    it('adds cabin to flight with initialized inventory counters', async () => {
      const result = await service.addCabin(
        scheduledFlight._id.toString(),
        createCabinDto,
        mockModeratorId,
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
          mockModeratorId,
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
          mockModeratorId,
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
        airlineId: new Types.ObjectId(mockAirlineId),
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

      usersService.findAssignedProviderId.mockResolvedValue(mockAirlineId);
      flightModel.findById.mockReturnValue({
        exec: jest.fn().mockResolvedValue(flightWithCabin),
      });
    });

    it('updates capacity and recomputes seatsAvailable', async () => {
      const result = await service.updateCabin(
        flightWithCabin._id.toString(),
        cabinId,
        { capacity: 180 },
        mockModeratorId,
        Role.AIRLINE_MODERATOR,
      );

      const cabin = result.cabins[0];
      expect(cabin.capacity).toBe(180);
      expect(cabin.seatsAvailable).toBe(160); // 180 - (10 + 10)
    });

    it('rejects capacity reduction below heldCount + confirmedCount', async () => {
      // 10 held + 10 confirmed = 20 minimum
      await expect(
        service.updateCabin(
          flightWithCabin._id.toString(),
          cabinId,
          { capacity: 15 },
          mockModeratorId,
          Role.AIRLINE_MODERATOR,
        ),
      ).rejects.toThrow(ConflictException);
    });

    it('updates priceMinor and updates fares', async () => {
      const result = await service.updateCabin(
        flightWithCabin._id.toString(),
        cabinId,
        { priceMinor: 30000 },
        mockModeratorId,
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
        airlineId: new Types.ObjectId(mockAirlineId),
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

      usersService.findAssignedProviderId.mockResolvedValue(mockAirlineId);
      flightModel.findById.mockReturnValue({
        exec: jest.fn().mockResolvedValue(flight),
      });
      flightModel.findOne.mockReturnValue({
        exec: jest.fn().mockResolvedValue(null),
      });

      referenceDataService.findAirportById.mockImplementation((code: string) => {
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
      });
    });

    it('updates departureLocal, recomputes UTC, and triggers notification hook', async () => {
      const updateDto: UpdateFlightDto = {
        departureLocal: '2026-11-20T12:00',
      };

      const result = await service.updateFlight(
        flight._id.toString(),
        updateDto,
        mockModeratorId,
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
          mockModeratorId,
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
          mockModeratorId,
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
