import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpStatus,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types, isValidObjectId } from 'mongoose';

import { detectImageType } from '../../common/media/detect-image-type';
import {
  imageTooLarge,
  unsupportedImageType,
} from '../../common/media/media.errors';
import { StorageService } from '../../common/media/storage.service';
import { Image, ImageMimeType } from '../../common/schemas/image.schema';
import { MAX_IMAGE_BYTES } from '../../config/business.constants';
import { ProviderType } from '../users/users.enums';
import { UsersService } from '../users/users.service';
import { CreateAirlineDto } from './dto/create-airline.dto';
import { UpdateAirlineDto } from './dto/update-airline.dto';
import { Airline, AirlineDocument } from './schemas/airline.schema';

// The only part of an uploaded file this service reads; a Multer file is assignable to it.
export interface AirlineLogoFile {
  buffer: Buffer;
}

export interface AirlineLogoResponse {
  id: string;
  url: string;
  mimeType: ImageMimeType;
  sizeBytes: number;
  uploadedAt: Date;
}

// FLT-01: the airline profile (name, code, logo). Policies belong to FLT-04/08/09.
export interface AirlineResponse {
  id: string;
  name: string;
  code: string;
  description: string | null;
  logo: AirlineLogoResponse | null;
  createdAt: Date;
  updatedAt: Date;
}

// GEN-08: the logo arrives in the "logo" form field; errors name that field.
export const LOGO_FIELD = 'logo';
const MONGO_DUPLICATE_KEY = 11000;

const airlineNotFound = () =>
  new NotFoundException({
    statusCode: HttpStatus.NOT_FOUND,
    code: 'NOT_FOUND',
    message: 'Airline not found',
  });

const airlineCodeTaken = (code: string) => {
  const message = `The airline code "${code}" is already used by another airline`;
  return new ConflictException({
    statusCode: HttpStatus.CONFLICT,
    code: 'AIRLINE_CODE_TAKEN',
    message,
    details: { code: [message] },
  });
};

const airlineLogoChanged = () =>
  new ConflictException({
    statusCode: HttpStatus.CONFLICT,
    code: 'AIRLINE_LOGO_CHANGED',
    message: "The airline's logo changed during this request; please try again",
  });

const notAssignedAirline = () =>
  new ForbiddenException({
    statusCode: HttpStatus.FORBIDDEN,
    code: 'FORBIDDEN',
    message: 'You can only manage the airline assigned to you',
  });

const nothingToChange = () =>
  new BadRequestException({
    statusCode: HttpStatus.BAD_REQUEST,
    code: 'VALIDATION_FAILED',
    message: 'Validation failed',
    details: { body: ['At least one field to change is required'] },
  });

const isDuplicateKey = (error: unknown): boolean =>
  (error as { code?: number })?.code === MONGO_DUPLICATE_KEY;

const toLogoResponse = (logo: Image): AirlineLogoResponse => ({
  id: logo._id.toString(),
  url: logo.url,
  mimeType: logo.mimeType,
  sizeBytes: logo.sizeBytes,
  uploadedAt: logo.uploadedAt,
});

const toAirlineResponse = (airline: AirlineDocument): AirlineResponse => {
  const { createdAt, updatedAt } = airline as AirlineDocument & {
    createdAt: Date;
    updatedAt: Date;
  };
  return {
    id: airline._id.toString(),
    name: airline.name,
    code: airline.code,
    description: airline.description ?? null,
    logo: airline.logo ? toLogoResponse(airline.logo) : null,
    createdAt,
    updatedAt,
  };
};

@Injectable()
export class FlightsService {
  constructor(
    @InjectModel(Airline.name)
    private readonly airlineModel: Model<AirlineDocument>,
    private readonly usersService: UsersService,
    private readonly storageService: StorageService,
  ) {}

  // FLT-01: an admin creates an airline profile (the route guard admits admins only).
  // The code is unique; the unique index settles two simultaneous requests.
  async createAirline(
    dto: CreateAirlineDto,
    logoFile?: AirlineLogoFile,
  ): Promise<AirlineResponse> {
    await this.assertCodeFree(dto.code);
    const logo = logoFile ? await this.storeLogo(logoFile) : null;

    try {
      const airline = await this.airlineModel.create({
        name: dto.name,
        code: dto.code,
        description: dto.description,
        logo,
      });
      return toAirlineResponse(airline);
    } catch (error) {
      if (logo) await this.deleteStoredFile(logo.storageKey);
      if (isDuplicateKey(error)) throw airlineCodeTaken(dto.code);
      throw error;
    }
  }

  // FLT-01: the public airline profile; inactive or unknown airlines are 404.
  async findAirlineById(id: string): Promise<AirlineResponse> {
    if (!isValidObjectId(id)) throw airlineNotFound();

    const airline = await this.airlineModel
      .findOne({ _id: id, isActive: true })
      .exec();
    if (!airline) throw airlineNotFound();
    return toAirlineResponse(airline);
  }

  // FLT-01: the moderator assigned to this airline edits its name, code, description or logo.
  // A new logo is stored first; the old file is deleted only once the update has succeeded,
  // and the new file is deleted if the update fails.
  async updateAirline(
    id: string,
    moderatorUserId: string,
    dto: UpdateAirlineDto,
    logoFile?: AirlineLogoFile,
  ): Promise<AirlineResponse> {
    const changes: Partial<Pick<Airline, 'name' | 'code' | 'description'>> = {};
    if (dto.name !== undefined) changes.name = dto.name;
    if (dto.code !== undefined) changes.code = dto.code;
    if (dto.description !== undefined) changes.description = dto.description;
    if (Object.keys(changes).length === 0 && !logoFile) throw nothingToChange();

    if (!isValidObjectId(id)) throw airlineNotFound();
    const assignedAirlineId = await this.usersService.findAssignedProviderId(
      moderatorUserId,
      ProviderType.AIRLINE,
    );
    if (assignedAirlineId !== id) throw notAssignedAirline();

    const airline = await this.airlineModel
      .findOne({ _id: id, isActive: true })
      .select({ logo: 1 })
      .exec();
    if (!airline) throw airlineNotFound();
    if (changes.code !== undefined) {
      await this.assertCodeFree(changes.code, airline._id);
    }

    const logo = logoFile ? await this.storeLogo(logoFile) : null;
    // A logo replacement only applies if the logo is still the one read above. Otherwise two
    // parallel replacements would both delete the same old file and leave one new file behind.
    const sameLogo = logo ? { 'logo._id': airline.logo?._id ?? null } : {};
    let updated: AirlineDocument | null;
    try {
      updated = await this.airlineModel
        .findOneAndUpdate(
          { _id: id, isActive: true, ...sameLogo },
          { $set: { ...changes, ...(logo && { logo }) } },
          { returnDocument: 'after', runValidators: true },
        )
        .exec();
    } catch (error) {
      if (logo) await this.deleteStoredFile(logo.storageKey);
      if (isDuplicateKey(error)) throw airlineCodeTaken(changes.code ?? '');
      throw error;
    }
    if (!updated) {
      if (logo) await this.deleteStoredFile(logo.storageKey);
      const stillActive = logo
        ? await this.airlineModel.exists({ _id: id, isActive: true }).exec()
        : null;
      throw stillActive ? airlineLogoChanged() : airlineNotFound();
    }

    if (logo && airline.logo) {
      await this.deleteStoredFile(airline.logo.storageKey);
    }
    return toAirlineResponse(updated);
  }

  private async assertCodeFree(
    code: string,
    exceptAirlineId?: Types.ObjectId,
  ): Promise<void> {
    const taken = await this.airlineModel
      .exists({
        code,
        ...(exceptAirlineId && { _id: { $ne: exceptAirlineId } }),
      })
      .exec();
    if (taken) throw airlineCodeTaken(code);
  }

  // GEN-08: JPG or PNG decided by the bytes, at most MAX_IMAGE_BYTES. Multer already limits
  // the size; it is checked again so the service is safe on its own.
  private async storeLogo(file: AirlineLogoFile): Promise<Image> {
    if (file.buffer.length > MAX_IMAGE_BYTES) throw imageTooLarge();
    const mimeType = detectImageType(file.buffer);
    if (!mimeType) throw unsupportedImageType(LOGO_FIELD);

    const { url, storageKey } = await this.storageService.save(
      file.buffer,
      mimeType,
    );
    return {
      _id: new Types.ObjectId(),
      url,
      storageKey,
      mimeType,
      sizeBytes: file.buffer.length,
      uploadedAt: new Date(),
    };
  }

  private async deleteStoredFile(storageKey: string): Promise<void> {
    await Promise.allSettled([this.storageService.delete(storageKey)]);
  }

  // ACC-15: an admin deactivates (active = false) or reactivates the airline. One
  // conditional update on the expected current state, so of two requests at once only one
  // changes it; the other gets INVALID_STATE. `session`: the caller's transaction (GEN-07:
  // with its audit entry).
  async setAirlineActive(
    id: string,
    active: boolean,
    session?: import('mongoose').ClientSession,
  ): Promise<
    | { outcome: 'CHANGED'; name: string }
    | { outcome: 'NOT_FOUND' }
    | { outcome: 'INVALID_STATE' }
  > {
    if (!isValidObjectId(id)) return { outcome: 'NOT_FOUND' };
    const current = await this.airlineModel
      .findById(id)
      .select({ name: 1, isActive: 1 })
      .session(session ?? null)
      .lean<{ name: string; isActive: boolean }>()
      .exec();
    if (!current) return { outcome: 'NOT_FOUND' };
    if (current.isActive === active) return { outcome: 'INVALID_STATE' };

    const result = await this.airlineModel
      .updateOne(
        { _id: id, isActive: !active },
        { $set: { isActive: active } },
        { session },
      )
      .exec();
    return result.matchedCount === 1
      ? { outcome: 'CHANGED', name: current.name }
      : { outcome: 'INVALID_STATE' };
  }

  // ACC-13: inside the moderator-creation transaction, claims an active airline with a real
  // write (updatedAt changes), so a concurrent deactivation (ACC-15, also a write) conflicts
  // with it and one of the two transactions is retried, seeing the other's result. A read,
  // or an update that changes nothing, would not conflict. Returns whether it matched.
  async claimActiveAirline(
    id: string,
    session: import('mongoose').ClientSession,
  ): Promise<boolean> {
    if (!isValidObjectId(id)) return false;
    const result = await this.airlineModel
      .updateOne(
        { _id: id, isActive: true },
        { $set: { updatedAt: new Date() } },
        { session },
      )
      .exec();
    return result.matchedCount === 1;
  }
}
