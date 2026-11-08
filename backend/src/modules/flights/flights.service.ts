import {
  ConflictException,
  ForbiddenException,
  HttpStatus,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, isValidObjectId } from 'mongoose';

import { Role } from '../../common/enums/shared.enums';
import {
  ImageFields,
  ImageUploadService,
  UploadedImageFile,
} from '../../common/media/image-upload.service';
import { StorageService } from '../../common/media/storage.service';
import { ProviderType } from '../users/users.enums';
import { UsersService } from '../users/users.service';
import { CreateAirlineDto } from './dto/create-airline.dto';
import { UpdateAirlineDto } from './dto/update-airline.dto';
import { Airline, AirlineDocument } from './schemas/airline.schema';

const airlineNotFound = () =>
  new NotFoundException({
    statusCode: HttpStatus.NOT_FOUND,
    code: 'NOT_FOUND',
    message: 'Airline not found',
  });

const airlineCodeExists = (code: string) =>
  new ConflictException({
    statusCode: HttpStatus.CONFLICT,
    code: 'AIRLINE_CODE_EXISTS',
    message: `An airline with code "${code}" already exists`,
  });

const onlyAdminCanCreate = () =>
  new ForbiddenException({
    statusCode: HttpStatus.FORBIDDEN,
    code: 'FORBIDDEN',
    message: 'Only administrators can create airline profiles',
  });

const moderatorForbidden = () =>
  new ForbiddenException({
    statusCode: HttpStatus.FORBIDDEN,
    code: 'FORBIDDEN',
    message: 'You can only manage the airline assigned to you',
  });

@Injectable()
export class FlightsService {
  constructor(
    @InjectModel(Airline.name)
    private readonly airlineModel: Model<AirlineDocument>,
    private readonly usersService: UsersService,
    private readonly storageService: StorageService,
    private readonly imageUploadService: ImageUploadService,
  ) {}

  /**
   * FLT-01: Admin creates an airline profile.
   * Checks caller role (ADMIN only), code uniqueness, and handles optional logo upload.
   */
  async createAirline(
    dto: CreateAirlineDto,
    logoFile?: UploadedImageFile,
    callerRole?: Role,
  ): Promise<AirlineDocument> {
    if (callerRole !== undefined && callerRole !== Role.ADMIN) {
      throw onlyAdminCanCreate();
    }

    const normalizedCode = dto.code.trim().toUpperCase();
    const existing = await this.airlineModel
      .findOne({ code: normalizedCode })
      .exec();
    if (existing) {
      throw airlineCodeExists(normalizedCode);
    }

    let logo: ImageFields | null = null;
    if (logoFile) {
      logo = await this.imageUploadService.processUpload(logoFile, 0, 1);
    }

    return this.airlineModel.create({
      name: dto.name.trim(),
      code: normalizedCode,
      description: dto.description?.trim(),
      logo: logo ?? null,
      isActive: true,
    });
  }

  /**
   * FLT-01: Public read-only endpoint returning airline profile by ObjectId.
   */
  async findAirlineById(id: string): Promise<AirlineDocument> {
    if (!isValidObjectId(id)) {
      throw airlineNotFound();
    }

    const airline = await this.airlineModel
      .findOne({ _id: id, isActive: true })
      .exec();

    if (!airline) {
      throw airlineNotFound();
    }

    return airline;
  }

  /**
   * FLT-01: Airline moderator edits their assigned airline's profile.
   * Verifies moderator ownership, uniqueness of updated code, replaces logo if uploaded,
   * and removes the previously stored logo file from disk/storage.
   */
  async updateAirline(
    id: string,
    moderatorUserId: string,
    dto: UpdateAirlineDto,
    logoFile?: UploadedImageFile,
    callerRole?: Role,
  ): Promise<AirlineDocument> {
    if (callerRole !== undefined && callerRole !== Role.AIRLINE_MODERATOR) {
      throw moderatorForbidden();
    }

    if (!isValidObjectId(id)) {
      throw airlineNotFound();
    }

    const assignedAirlineId = await this.usersService.findAssignedProviderId(
      moderatorUserId,
      ProviderType.AIRLINE,
    );

    if (!assignedAirlineId || assignedAirlineId !== id) {
      throw moderatorForbidden();
    }

    const airline = await this.airlineModel
      .findOne({ _id: id, isActive: true })
      .exec();

    if (!airline) {
      throw airlineNotFound();
    }

    const updateSet: Record<string, unknown> = {};

    if (dto.name !== undefined) {
      updateSet.name = dto.name.trim();
    }

    if (dto.code !== undefined) {
      const normalizedCode = dto.code.trim().toUpperCase();
      const conflict = await this.airlineModel
        .findOne({ _id: { $ne: id }, code: normalizedCode })
        .exec();
      if (conflict) {
        throw airlineCodeExists(normalizedCode);
      }
      updateSet.code = normalizedCode;
    }

    if (dto.description !== undefined) {
      updateSet.description = dto.description.trim();
    }

    if (logoFile) {
      const newLogo = await this.imageUploadService.processUpload(
        logoFile,
        0,
        1,
      );
      if (airline.logo?.storageKey) {
        await this.storageService.delete(airline.logo.storageKey);
      }
      updateSet.logo = newLogo;
    }

    if (Object.keys(updateSet).length === 0) {
      return airline;
    }

    const updated = await this.airlineModel
      .findOneAndUpdate(
        { _id: id, isActive: true },
        { $set: updateSet },
        { returnDocument: 'after', runValidators: true },
      )
      .exec();

    if (!updated) {
      throw airlineNotFound();
    }

    return updated;
  }
}
