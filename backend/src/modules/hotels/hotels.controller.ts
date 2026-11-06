import {
  Body,
  Controller,
  Post,
  UploadedFiles,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FilesInterceptor } from '@nestjs/platform-express';
import {
  ApiBadRequestResponse,
  ApiBody,
  ApiConsumes,
  ApiCookieAuth,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiOperation,
  ApiPayloadTooLargeResponse,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';

import { Role } from '../../common/enums/shared.enums';
import {
  ACCESS_COOKIE_NAME,
  MAX_IMAGES_PER_ENTITY,
  MAX_IMAGE_BYTES,
} from '../../config/business.constants';
import { Roles } from '../auth/decorators/roles.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { CreateHotelDto, CreateHotelRequestBody } from './dto/create-hotel.dto';
import { HotelsService } from './hotels.service';
import type { HotelPhotoFile, HotelResponse } from './hotels.service';

const PHOTOS_FIELD = 'photos';
const PHOTOS_ACCEPTED_BY_PARSER = MAX_IMAGES_PER_ENTITY + 1;

@ApiTags('hotels')
@Controller('hotels')
export class HotelsController {
  constructor(private readonly hotelsService: HotelsService) {}

  @Post()
  @ApiCookieAuth(ACCESS_COOKIE_NAME)
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.ADMIN)
  @UseInterceptors(
    FilesInterceptor(PHOTOS_FIELD, PHOTOS_ACCEPTED_BY_PARSER, {
      limits: { fileSize: MAX_IMAGE_BYTES },
    }),
  )
  @ApiConsumes('multipart/form-data', 'application/json')
  @ApiBody({ type: CreateHotelRequestBody })
  @ApiOperation({ summary: 'Create a hotel profile (HTL-01)' })
  @ApiCreatedResponse({
    description:
      'Returns the hotel: { id, name, address, cityId, countryCode, description, starRating, amenities, images, timeZone, checkInTime, checkOutTime, avgRating, reviewCount, isActive, createdAt, updatedAt }.',
  })
  @ApiBadRequestResponse({
    description:
      'VALIDATION_FAILED: invalid field, unknown cityId, no resolvable time zone, unsupported photo content or too many photos.',
  })
  @ApiUnauthorizedResponse({ description: 'No valid session.' })
  @ApiForbiddenResponse({ description: 'FORBIDDEN: caller is not an admin.' })
  @ApiPayloadTooLargeResponse({ description: 'A photo exceeds the size limit.' })
  create(
    @Body() dto: CreateHotelDto,
    @UploadedFiles() photos?: HotelPhotoFile[],
  ): Promise<HotelResponse> {
    return this.hotelsService.create(dto, photos ?? []);
  }
}
