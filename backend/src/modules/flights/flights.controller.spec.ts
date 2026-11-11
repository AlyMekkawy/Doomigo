import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { Types } from 'mongoose';

import { CabinClass, Role } from '../../common/enums/shared.enums';
import { AuthenticatedUser, JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { ROLES_KEY } from '../auth/decorators/roles.decorator';
import { RolesGuard } from '../auth/guards/roles.guard';
import { CreateCabinDto } from './dto/create-cabin.dto';
import { CreateFlightDto } from './dto/create-flight.dto';
import { UpdateCabinDto } from './dto/update-cabin.dto';
import { UpdateFlightDto } from './dto/update-flight.dto';
import { FlightsController } from './flights.controller';
import { FlightStatus } from './flights.enums';
import { FlightsService } from './flights.service';

describe('FlightsController (FLT-03, FLT-04, FLT-05, FLT-30)', () => {
  let controller: FlightsController;

  const mockService = {
    createFlight: jest.fn(),
    getFlight: jest.fn(),
    addCabin: jest.fn(),
    updateCabin: jest.fn(),
    updateFlight: jest.fn(),
  };

  const moderatorUser: AuthenticatedUser = {
    id: new Types.ObjectId().toString(),
    role: Role.AIRLINE_MODERATOR,
    sessionId: new Types.ObjectId().toString(),
  };

  const mockFlight = {
    _id: new Types.ObjectId(),
    airlineId: new Types.ObjectId(),
    flightNumber: 'MS777',
    originAirportId: 'CAI',
    destinationAirportId: 'LHR',
    departureLocal: '2026-11-20T10:00',
    arrivalLocal: '2026-11-20T14:30',
    departureLocalDate: '2026-11-20',
    departureUtc: new Date('2026-11-20T08:00:00Z'),
    arrivalUtc: new Date('2026-11-20T14:30:00Z'),
    status: FlightStatus.SCHEDULED,
    cabins: [],
    lastScheduleChangeAt: null,
    cancelledAt: null,
    cancellationReason: null,
  };

  beforeEach(async () => {
    jest.clearAllMocks();

    const module: TestingModule = await Test.createTestingModule({
      controllers: [FlightsController],
      providers: [
        {
          provide: FlightsService,
          useValue: mockService,
        },
      ],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({ canActivate: () => true })
      .overrideGuard(RolesGuard)
      .useValue({ canActivate: () => true })
      .compile();

    controller = module.get<FlightsController>(FlightsController);
  });

  describe('POST /api/flights (create)', () => {
    const dto: CreateFlightDto = {
      flightNumber: 'MS777',
      originAirportId: 'CAI',
      destinationAirportId: 'LHR',
      departureLocal: '2026-11-20T10:00',
      arrivalLocal: '2026-11-20T14:30',
    };

    it('delegates to flightsService.createFlight and returns created flight', async () => {
      mockService.createFlight.mockResolvedValue(mockFlight);

      const result = await controller.create(dto, moderatorUser);

      expect(mockService.createFlight).toHaveBeenCalledWith(
        dto,
        moderatorUser.id,
      );
      expect(result).toEqual(mockFlight);
    });

    it('propagates BadRequestException if flight times or airports are invalid', async () => {
      mockService.createFlight.mockRejectedValue(
        new BadRequestException('Departure time must be in the future'),
      );

      await expect(controller.create(dto, moderatorUser)).rejects.toThrow(
        BadRequestException,
      );
    });

    it('propagates ConflictException on duplicate flight number on same departure date', async () => {
      mockService.createFlight.mockRejectedValue(
        new ConflictException('Flight already exists on this date'),
      );

      await expect(controller.create(dto, moderatorUser)).rejects.toThrow(
        ConflictException,
      );
    });
  });

  describe('GET /api/flights/:id (findOne)', () => {
    it('returns flight by ID', async () => {
      mockService.getFlight.mockResolvedValue(mockFlight);

      const id = mockFlight._id.toString();
      const result = await controller.findOne(id);

      expect(mockService.getFlight).toHaveBeenCalledWith(id);
      expect(result).toEqual(mockFlight);
    });

    it('propagates NotFoundException if flight does not exist', async () => {
      mockService.getFlight.mockRejectedValue(new NotFoundException());

      await expect(controller.findOne('non-existent-id')).rejects.toThrow(
        NotFoundException,
      );
    });
  });

  describe('POST /api/flights/:id/cabins (addCabin)', () => {
    const dto: CreateCabinDto = {
      cabinClass: CabinClass.ECONOMY,
      capacity: 180,
      priceMinor: 25000,
      freeBagCount: 1,
      maxWeightKgPerBag: 23,
    };

    it('delegates to flightsService.addCabin', async () => {
      mockService.addCabin.mockResolvedValue(mockFlight);

      const flightId = mockFlight._id.toString();
      const result = await controller.addCabin(flightId, dto, moderatorUser);

      expect(mockService.addCabin).toHaveBeenCalledWith(
        flightId,
        dto,
        moderatorUser.id,
      );
      expect(result).toEqual(mockFlight);
    });

    it('propagates ConflictException if cabinClass already exists or flight is departed', async () => {
      mockService.addCabin.mockRejectedValue(
        new ConflictException('Cabin class already exists on this flight'),
      );

      const flightId = mockFlight._id.toString();
      await expect(
        controller.addCabin(flightId, dto, moderatorUser),
      ).rejects.toThrow(ConflictException);
    });
  });

  describe('PATCH /api/flights/:id/cabins/:cabinId (updateCabin)', () => {
    const dto: UpdateCabinDto = {
      capacity: 190,
      priceMinor: 28000,
    };

    it('delegates to flightsService.updateCabin', async () => {
      mockService.updateCabin.mockResolvedValue(mockFlight);

      const flightId = mockFlight._id.toString();
      const cabinId = new Types.ObjectId().toString();
      const result = await controller.updateCabin(
        flightId,
        cabinId,
        dto,
        moderatorUser,
      );

      expect(mockService.updateCabin).toHaveBeenCalledWith(
        flightId,
        cabinId,
        dto,
        moderatorUser.id,
      );
      expect(result).toEqual(mockFlight);
    });

    it('propagates ConflictException if capacity cannot be reduced below active bookings', async () => {
      mockService.updateCabin.mockRejectedValue(
        new ConflictException('INSUFFICIENT_INVENTORY'),
      );

      const flightId = mockFlight._id.toString();
      const cabinId = new Types.ObjectId().toString();
      await expect(
        controller.updateCabin(flightId, cabinId, dto, moderatorUser),
      ).rejects.toThrow(ConflictException);
    });
  });

  describe('PATCH /api/flights/:id (updateFlight)', () => {
    const dto: UpdateFlightDto = {
      departureLocal: '2026-11-20T11:00',
    };

    it('delegates to flightsService.updateFlight', async () => {
      mockService.updateFlight.mockResolvedValue(mockFlight);

      const flightId = mockFlight._id.toString();
      const result = await controller.updateFlight(
        flightId,
        dto,
        moderatorUser,
        { ip: '10.0.0.1' } as never,
      );

      expect(mockService.updateFlight).toHaveBeenCalledWith(
        flightId,
        dto,
        moderatorUser.id,
        '10.0.0.1',
      );
      expect(result).toEqual(mockFlight);
    });

    it('propagates ForbiddenException if moderator is not assigned to this flight', async () => {
      mockService.updateFlight.mockRejectedValue(new ForbiddenException());

      const flightId = mockFlight._id.toString();
      await expect(
        controller.updateFlight(flightId, dto, moderatorUser, {} as never),
      ).rejects.toThrow(ForbiddenException);
    });

    it('propagates ConflictException if airports change while bookings exist', async () => {
      mockService.updateFlight.mockRejectedValue(
        new ConflictException(
          'Airports cannot be changed once the flight has existing holds or bookings',
        ),
      );

      const flightId = mockFlight._id.toString();
      await expect(
        controller.updateFlight(flightId, dto, moderatorUser, {} as never),
      ).rejects.toThrow(ConflictException);
    });
  });

  // FLT-03 / FLT-04 / FLT-05: only airline moderators create and edit flights; anyone can read one.
  describe('route access', () => {
    const handlerOf = (name: keyof FlightsController) =>
      Object.getOwnPropertyDescriptor(FlightsController.prototype, name)!
        .value as object;

    it.each(['create', 'addCabin', 'updateCabin', 'updateFlight'] as const)(
      '%s is for airline moderators only',
      (handler) => {
        expect(Reflect.getMetadata(ROLES_KEY, handlerOf(handler))).toEqual([
          Role.AIRLINE_MODERATOR,
        ]);
      },
    );

    it('GET /flights/:id is public', () => {
      expect(
        Reflect.getMetadata(ROLES_KEY, handlerOf('findOne')),
      ).toBeUndefined();
      expect(
        Reflect.getMetadata('__guards__', handlerOf('findOne')),
      ).toBeUndefined();
    });
  });
});
