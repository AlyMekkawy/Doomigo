import {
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
import { FlightsService } from './flights.service';
import type { AirlineResponse } from './flights.service';

describe('AirlinesController (FLT-01)', () => {
  let controller: AirlinesController;

  const mockService = {
    createAirline: jest.fn(),
    findAirlineById: jest.fn(),
    updateAirline: jest.fn(),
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
    // GEN-07: the admin and the request IP are passed on for the audit entry.
    const admin: AuthenticatedUser = {
      id: new Types.ObjectId().toString(),
      role: Role.ADMIN,
      sessionId: new Types.ObjectId().toString(),
    };
    const req = { ip: '10.0.0.1' } as never;

    it('delegates to flightsService.createAirline and returns the created airline', async () => {
      mockService.createAirline.mockResolvedValue(mockAirline);

      const result = await controller.create(dto, admin, req, undefined);

      expect(mockService.createAirline).toHaveBeenCalledWith(dto, undefined, {
        id: admin.id,
        ip: '10.0.0.1',
      });
      expect(result).toEqual(mockAirline);
    });

    it('passes the single uploaded logo through', async () => {
      mockService.createAirline.mockResolvedValue(mockAirline);

      await controller.create(dto, admin, req, [logoFile]);

      expect(mockService.createAirline).toHaveBeenCalledWith(dto, logoFile, {
        id: admin.id,
        ip: '10.0.0.1',
      });
    });

    it('propagates ConflictException on duplicate code', async () => {
      mockService.createAirline.mockRejectedValue(new ConflictException());

      await expect(
        controller.create(dto, admin, req, undefined),
      ).rejects.toThrow(ConflictException);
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
});
