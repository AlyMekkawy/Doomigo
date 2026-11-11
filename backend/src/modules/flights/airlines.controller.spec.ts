import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { Types } from 'mongoose';

import { Role } from '../../common/enums/shared.enums';
import { AuthenticatedUser, JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { AirlinesController } from './airlines.controller';
import { CreateAirlineDto } from './dto/create-airline.dto';
import { UpdateAirlineDto } from './dto/update-airline.dto';
import { UpdateBaggagePolicyDto } from './dto/update-baggage-policy.dto';
import { UpdateCancellationPolicyDto } from './dto/update-cancellation-policy.dto';
import { FlightsService } from './flights.service';
import type {
  AirlineResponse,
  BaggagePolicyResponse,
  CancellationPolicyResponse,
} from './flights.service';

describe('AirlinesController (FLT-01, FLT-08, FLT-09)', () => {
  let controller: AirlinesController;

  const mockService = {
    createAirline: jest.fn(),
    findAirlineById: jest.fn(),
    updateAirline: jest.fn(),
    updateBaggagePolicy: jest.fn(),
    updateCancellationPolicy: jest.fn(),
  };

  const moderatorUser: AuthenticatedUser = {
    id: new Types.ObjectId().toString(),
    role: Role.AIRLINE_MODERATOR,
    sessionId: new Types.ObjectId().toString(),
  };

  const mockAirline: AirlineResponse = {
    id: new Types.ObjectId().toString(),
    name: 'EgyptAir',
    code: 'MS',
    description: 'Flag carrier',
    logo: null,
    createdAt: new Date(),
    updatedAt: new Date(),
  };
  const logoFile = { buffer: Buffer.from('logo') } as Express.Multer.File;

  beforeEach(async () => {
    jest.clearAllMocks();

    const module: TestingModule = await Test.createTestingModule({
      controllers: [AirlinesController],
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

    controller = module.get<AirlinesController>(AirlinesController);
  });

  describe('POST /api/airlines (create)', () => {
    const dto: CreateAirlineDto = {
      name: 'EgyptAir',
      code: 'ms',
    };

    it('delegates to flightsService.createAirline and returns the created airline', async () => {
      mockService.createAirline.mockResolvedValue(mockAirline);

      const result = await controller.create(dto, undefined);

      expect(mockService.createAirline).toHaveBeenCalledWith(dto, undefined);
      expect(result).toEqual(mockAirline);
    });

    it('passes the single uploaded logo through', async () => {
      mockService.createAirline.mockResolvedValue(mockAirline);

      await controller.create(dto, [logoFile]);

      expect(mockService.createAirline).toHaveBeenCalledWith(dto, logoFile);
    });

    it('propagates ConflictException on duplicate code', async () => {
      mockService.createAirline.mockRejectedValue(new ConflictException());

      await expect(controller.create(dto, undefined)).rejects.toThrow(
        ConflictException,
      );
    });
  });

  describe('GET /api/airlines/:id (findOne)', () => {
    it('returns the airline profile for a given ID', async () => {
      mockService.findAirlineById.mockResolvedValue(mockAirline);

      const id = mockAirline.id;
      const result = await controller.findOne(id);

      expect(mockService.findAirlineById).toHaveBeenCalledWith(id);
      expect(result).toEqual(mockAirline);
    });

    it('propagates NotFoundException if airline is not found', async () => {
      mockService.findAirlineById.mockRejectedValue(new NotFoundException());

      await expect(controller.findOne('non-existent-id')).rejects.toThrow(
        NotFoundException,
      );
    });
  });

  describe('PATCH /api/airlines/:id (update)', () => {
    const updateDto: UpdateAirlineDto = {
      name: 'EgyptAir Updated',
    };

    it('delegates to flightsService.updateAirline for the assigned moderator', async () => {
      const updated = { ...mockAirline, name: 'EgyptAir Updated' };
      mockService.updateAirline.mockResolvedValue(updated);

      const id = mockAirline.id;
      const result = await controller.update(id, updateDto, moderatorUser, [
        logoFile,
      ]);

      expect(mockService.updateAirline).toHaveBeenCalledWith(
        id,
        moderatorUser.id,
        updateDto,
        logoFile,
      );
      expect(result).toEqual(updated);
    });

    it('propagates ForbiddenException if caller is not assigned to this airline', async () => {
      mockService.updateAirline.mockRejectedValue(new ForbiddenException());

      const id = mockAirline.id;
      await expect(
        controller.update(id, updateDto, moderatorUser, undefined),
      ).rejects.toThrow(ForbiddenException);
    });
  });

  describe('PUT /api/airlines/:id/baggage-policy (updateBaggagePolicy)', () => {
    const baggageDto: UpdateBaggagePolicyDto = {
      priceMinor: 5000,
      maxExtraBagsPerPassenger: 3,
    };
    const baggageResponse: BaggagePolicyResponse = {
      priceMinor: 5000,
      maxExtraBagsPerPassenger: 3,
      version: 1,
      updatedAt: new Date(),
    };

    it('delegates to flightsService.updateBaggagePolicy for the assigned moderator', async () => {
      mockService.updateBaggagePolicy.mockResolvedValue(baggageResponse);

      const id = mockAirline.id;
      const result = await controller.updateBaggagePolicy(
        id,
        baggageDto,
        moderatorUser,
      );

      expect(mockService.updateBaggagePolicy).toHaveBeenCalledWith(
        id,
        moderatorUser.id,
        baggageDto,
      );
      expect(result).toEqual(baggageResponse);
    });

    it('propagates ForbiddenException if caller is not assigned to this airline', async () => {
      mockService.updateBaggagePolicy.mockRejectedValue(
        new ForbiddenException(),
      );

      const id = mockAirline.id;
      await expect(
        controller.updateBaggagePolicy(id, baggageDto, moderatorUser),
      ).rejects.toThrow(ForbiddenException);
    });

    it('propagates NotFoundException if airline is not found', async () => {
      mockService.updateBaggagePolicy.mockRejectedValue(new NotFoundException());

      await expect(
        controller.updateBaggagePolicy(
          'non-existent-id',
          baggageDto,
          moderatorUser,
        ),
      ).rejects.toThrow(NotFoundException);
    });
  });

  describe('PUT /api/airlines/:id/cancellation-policy (updateCancellationPolicy)', () => {
    const cancellationDto: UpdateCancellationPolicyDto = {
      cancellationTiers: [
        { daysBeforeDeparture: 7, refundPercent: 100 },
        { daysBeforeDeparture: 1, refundPercent: 50 },
      ],
    };
    const cancellationResponse: CancellationPolicyResponse = {
      cancellationTiers: [
        { daysBeforeDeparture: 7, refundPercent: 100 },
        { daysBeforeDeparture: 1, refundPercent: 50 },
      ],
      cancellationPolicyVersion: 1,
      updatedAt: new Date(),
    };

    it('delegates to flightsService.updateCancellationPolicy for the assigned moderator', async () => {
      mockService.updateCancellationPolicy.mockResolvedValue(
        cancellationResponse,
      );

      const id = mockAirline.id;
      const result = await controller.updateCancellationPolicy(
        id,
        cancellationDto,
        moderatorUser,
      );

      expect(mockService.updateCancellationPolicy).toHaveBeenCalledWith(
        id,
        moderatorUser.id,
        cancellationDto,
      );
      expect(result).toEqual(cancellationResponse);
    });

    it('propagates BadRequestException on invalid tier payload', async () => {
      mockService.updateCancellationPolicy.mockRejectedValue(
        new BadRequestException(),
      );

      const id = mockAirline.id;
      await expect(
        controller.updateCancellationPolicy(
          id,
          cancellationDto,
          moderatorUser,
        ),
      ).rejects.toThrow(BadRequestException);
    });

    it('propagates ForbiddenException if caller is not assigned to this airline', async () => {
      mockService.updateCancellationPolicy.mockRejectedValue(
        new ForbiddenException(),
      );

      const id = mockAirline.id;
      await expect(
        controller.updateCancellationPolicy(
          id,
          cancellationDto,
          moderatorUser,
        ),
      ).rejects.toThrow(ForbiddenException);
    });

    it('propagates NotFoundException if airline is not found', async () => {
      mockService.updateCancellationPolicy.mockRejectedValue(
        new NotFoundException(),
      );

      await expect(
        controller.updateCancellationPolicy(
          'non-existent-id',
          cancellationDto,
          moderatorUser,
        ),
      ).rejects.toThrow(NotFoundException);
    });
  });
});
