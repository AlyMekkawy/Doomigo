import {
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { getModelToken } from '@nestjs/mongoose';
import { Test, TestingModule } from '@nestjs/testing';
import { Types } from 'mongoose';

import { Role } from '../../common/enums/shared.enums';
import { ImageUploadService } from '../../common/media/image-upload.service';
import { StorageService } from '../../common/media/storage.service';
import { ProviderType } from '../users/users.enums';
import { UsersService } from '../users/users.service';
import { CreateAirlineDto } from './dto/create-airline.dto';
import { UpdateAirlineDto } from './dto/update-airline.dto';
import { FlightsService } from './flights.service';
import { Airline } from './schemas/airline.schema';

describe('FlightsService (FLT-01)', () => {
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

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        FlightsService,
        {
          provide: getModelToken(Airline.name),
          useValue: airlineModel,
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
      ],
    }).compile();

    service = module.get<FlightsService>(FlightsService);
  });

  describe('createAirline', () => {
    const dto: CreateAirlineDto = {
      name: 'EgyptAir',
      code: 'ms',
      description: 'Flag carrier',
    };

    it('succeeds for ADMIN and normalizes code to uppercase', async () => {
      airlineModel.findOne.mockReturnValue({
        exec: jest.fn().mockResolvedValue(null),
      });

      const result = await service.createAirline(dto, undefined, Role.ADMIN);

      expect(airlineModel.findOne).toHaveBeenCalledWith({ code: 'MS' });
      expect(result.name).toBe('EgyptAir');
      expect(result.code).toBe('MS');
      expect(result.description).toBe('Flag carrier');
      expect(result.isActive).toBe(true);
    });

    it('uploads logo if provided', async () => {
      airlineModel.findOne.mockReturnValue({
        exec: jest.fn().mockResolvedValue(null),
      });

      const logoFile = { buffer: Buffer.from('fake-logo') };
      imageUploadService.processUpload.mockResolvedValue({
        url: '/uploads/logo.png',
        storageKey: 'logo.png',
        mimeType: 'image/png',
        sizeBytes: 100,
        uploadedAt: new Date(),
      });

      const result = await service.createAirline(
        dto,
        logoFile as any,
        Role.ADMIN,
      );

      expect(imageUploadService.processUpload).toHaveBeenCalledWith(
        logoFile,
        0,
        1,
      );
      expect(result.logo?.storageKey).toBe('logo.png');
    });

    it('rejects non-admin callers with 403 FORBIDDEN', async () => {
      await expect(
        service.createAirline(dto, undefined, Role.TRAVELER),
      ).rejects.toThrow(ForbiddenException);

      await expect(
        service.createAirline(dto, undefined, Role.AIRLINE_MODERATOR),
      ).rejects.toThrow(ForbiddenException);
    });

    it('rejects duplicate airline codes with 409 ConflictException', async () => {
      airlineModel.findOne.mockReturnValue({
        exec: jest.fn().mockResolvedValue(mockExistingAirline),
      });

      await expect(
        service.createAirline(dto, undefined, Role.ADMIN),
      ).rejects.toThrow(ConflictException);
    });
  });

  describe('findAirlineById', () => {
    it('returns the airline profile for a valid ID', async () => {
      airlineModel.findOne.mockReturnValue({
        exec: jest.fn().mockResolvedValue(mockExistingAirline),
      });

      const result = await service.findAirlineById(mockAirlineId);

      expect(airlineModel.findOne).toHaveBeenCalledWith({
        _id: mockAirlineId,
        isActive: true,
      });
      expect(result).toEqual(mockExistingAirline);
    });

    it('throws 404 NOT_FOUND for invalid ObjectId', async () => {
      await expect(service.findAirlineById('invalid-id')).rejects.toThrow(
        NotFoundException,
      );
    });

    it('throws 404 NOT_FOUND if airline is not found', async () => {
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
      name: 'EgyptAir Express',
      code: 'ms',
    };

    it('succeeds for the assigned AIRLINE_MODERATOR updating fields', async () => {
      usersService.findAssignedProviderId.mockResolvedValue(mockAirlineId);
      airlineModel.findOne.mockImplementation((filter: any) => {
        if (filter._id === mockAirlineId) {
          return { exec: jest.fn().mockResolvedValue(mockExistingAirline) };
        }
        return { exec: jest.fn().mockResolvedValue(null) };
      });

      const updatedDoc = {
        ...mockExistingAirline,
        name: 'EgyptAir Express',
        code: 'MS',
      };
      airlineModel.findOneAndUpdate.mockReturnValue({
        exec: jest.fn().mockResolvedValue(updatedDoc),
      });

      const result = await service.updateAirline(
        mockAirlineId,
        mockModeratorId,
        updateDto,
        undefined,
        Role.AIRLINE_MODERATOR,
      );

      expect(usersService.findAssignedProviderId).toHaveBeenCalledWith(
        mockModeratorId,
        ProviderType.AIRLINE,
      );
      expect(result.name).toBe('EgyptAir Express');
    });

    it('replaces logo and deletes previous logo file', async () => {
      usersService.findAssignedProviderId.mockResolvedValue(mockAirlineId);
      airlineModel.findOne.mockImplementation((filter: any) => {
        if (filter._id === mockAirlineId) {
          return { exec: jest.fn().mockResolvedValue(mockExistingAirline) };
        }
        return { exec: jest.fn().mockResolvedValue(null) };
      });

      const newLogoFile = { buffer: Buffer.from('new-logo-bytes') };
      imageUploadService.processUpload.mockResolvedValue({
        url: '/uploads/new-logo.png',
        storageKey: 'new-logo.png',
        mimeType: 'image/png',
        sizeBytes: 200,
        uploadedAt: new Date(),
      });

      airlineModel.findOneAndUpdate.mockReturnValue({
        exec: jest.fn().mockResolvedValue({
          ...mockExistingAirline,
          logo: { storageKey: 'new-logo.png' },
        }),
      });

      await service.updateAirline(
        mockAirlineId,
        mockModeratorId,
        {},
        newLogoFile as any,
        Role.AIRLINE_MODERATOR,
      );

      expect(storageService.delete).toHaveBeenCalledWith('old-logo.png');
      expect(airlineModel.findOneAndUpdate).toHaveBeenCalledWith(
        { _id: mockAirlineId, isActive: true },
        expect.objectContaining({
          $set: expect.objectContaining({
            logo: expect.objectContaining({ storageKey: 'new-logo.png' }),
          }),
        }),
        expect.any(Object),
      );
    });

    it('rejects caller if not AIRLINE_MODERATOR', async () => {
      await expect(
        service.updateAirline(
          mockAirlineId,
          mockModeratorId,
          updateDto,
          undefined,
          Role.TRAVELER,
        ),
      ).rejects.toThrow(ForbiddenException);
    });

    it('rejects an unassigned moderator with 403 FORBIDDEN', async () => {
      const differentAirlineId = new Types.ObjectId().toString();
      usersService.findAssignedProviderId.mockResolvedValue(differentAirlineId);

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

    it('rejects duplicate code if another airline uses it', async () => {
      usersService.findAssignedProviderId.mockResolvedValue(mockAirlineId);
      airlineModel.findOne.mockImplementation((filter: any) => {
        if (filter._id === mockAirlineId) {
          return { exec: jest.fn().mockResolvedValue(mockExistingAirline) };
        }
        if (filter.code === 'EK') {
          return {
            exec: jest.fn().mockResolvedValue({
              _id: new Types.ObjectId(),
              code: 'EK',
            }),
          };
        }
        return { exec: jest.fn().mockResolvedValue(null) };
      });

      await expect(
        service.updateAirline(
          mockAirlineId,
          mockModeratorId,
          { code: 'ek' },
          undefined,
          Role.AIRLINE_MODERATOR,
        ),
      ).rejects.toThrow(ConflictException);
    });
  });
});
