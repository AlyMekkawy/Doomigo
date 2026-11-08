import {
  Body,
  Controller,
  Param,
  Patch,
  Post,
  Query,
  UploadedFiles,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBody,
  ApiConflictResponse,
  ApiConsumes,
  ApiCookieAuth,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiPayloadTooLargeResponse,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';

import {
  ConfirmationQueryDto,
  assertConfirmed,
} from '../../common/confirmation/confirmation-query.dto';
import { Role } from '../../common/enums/shared.enums';
import { ImageFilesInterceptor } from '../../common/media/image-file.interceptor';
import {
  ACCESS_COOKIE_NAME,
  MAX_IMAGES_PER_ENTITY,
} from '../../config/business.constants';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { Roles } from '../auth/decorators/roles.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import type { AuthenticatedUser } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { CreateHotelDto, CreateHotelRequestBody } from './dto/create-hotel.dto';
import { UpdateHotelDto, UpdateHotelRequestBody } from './dto/update-hotel.dto';
import { HotelsService } from './hotels.service';
import type { HotelPhotoFile, HotelResponse } from './hotels.service';

// GEN-08: photos come in the "photos" form field, parsed by the shared media pipeline.
const PHOTOS_FIELD = 'photos';

@ApiTags('hotels')
@Controller('hotels')
export class HotelsController {
  constructor(private readonly hotelsService: HotelsService) {}

  @Post()
  @ApiCookieAuth(ACCESS_COOKIE_NAME)
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.ADMIN)
  @UseInterceptors(ImageFilesInterceptor(PHOTOS_FIELD, MAX_IMAGES_PER_ENTITY))
  @ApiConsumes('multipart/form-data', 'application/json')
  @ApiBody({ type: CreateHotelRequestBody })
  @ApiOperation({ summary: 'Create a hotel profile (HTL-01)' })
  @ApiCreatedResponse({
    description:
      'Returns the hotel: { id, name, address, cityId, countryCode, description, starRating, amenities, images, timeZone, checkInTime, checkOutTime, avgRating, reviewCount, isActive, createdAt, updatedAt }.',
  })
  @ApiBadRequestResponse({
    description:
      'VALIDATION_FAILED: invalid field, unknown cityId, no resolvable time zone, unsupported photo content (JPG or PNG only) or more than 5 photos (details.photos).',
  })
  @ApiUnauthorizedResponse({ description: 'No valid session.' })
  @ApiForbiddenResponse({ description: 'FORBIDDEN: caller is not an admin.' })
  @ApiPayloadTooLargeResponse({ description: 'FILE_TOO_LARGE: a photo exceeds 5 MB.' })
  create(
    @Body() dto: CreateHotelDto,
    @UploadedFiles() photos?: HotelPhotoFile[],
  ): Promise<HotelResponse> {
    return this.hotelsService.create(dto, photos ?? []);
  }

  @Patch(':id')
  @ApiCookieAuth(ACCESS_COOKIE_NAME)
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.HOTEL_MODERATOR)
  @UseInterceptors(ImageFilesInterceptor(PHOTOS_FIELD, MAX_IMAGES_PER_ENTITY))
  @ApiConsumes('multipart/form-data', 'application/json')
  @ApiBody({ type: UpdateHotelRequestBody })
  @ApiOperation({
    summary: "Edit the moderator-assigned hotel's profile (HTL-01)",
  })
  @ApiOkResponse({
    description:
      'Returns the hotel, as for creation. Only the fields sent change. New photos are added after the existing ones; removed photos and their files are deleted.',
  })
  @ApiBadRequestResponse({
    description:
      'VALIDATION_FAILED: no change sent, invalid field, unknown cityId, no resolvable time zone, timeZone without cityId, a photo id not on this hotel, unsupported photo content (JPG or PNG only) or more than 5 photos in one request (details.photos). IMAGE_LIMIT_REACHED: the hotel would end up with more than 5 photos. CONFIRMATION_REQUIRED (GEN-03): removePhotoIds sent without confirm=true; nothing was changed.',
  })
  @ApiUnauthorizedResponse({ description: 'No valid session.' })
  @ApiForbiddenResponse({
    description:
      'FORBIDDEN: caller is not a hotel moderator, or the hotel is not the one assigned to them.',
  })
  @ApiNotFoundResponse({
    description: "NOT_FOUND: the moderator's assigned hotel is inactive.",
  })
  @ApiConflictResponse({
    description:
      "HOTEL_PHOTOS_CHANGED: the hotel's photos changed during this request; nothing was applied and it can be retried.",
  })
  @ApiPayloadTooLargeResponse({ description: 'FILE_TOO_LARGE: a photo exceeds 5 MB.' })
  update(
    @Param('id') id: string,
    @CurrentUser() moderator: AuthenticatedUser,
    @Body() dto: UpdateHotelDto,
    @Query() confirmation: ConfirmationQueryDto,
    @UploadedFiles() photos?: HotelPhotoFile[],
  ): Promise<HotelResponse> {
    // GEN-03: removing photos deletes their files, so it must be confirmed. Checked
    // before the service runs, so an unconfirmed request changes nothing.
    if (dto.removePhotoIds?.length) assertConfirmed(confirmation);
    return this.hotelsService.updateHotel(id, moderator.id, dto, photos ?? []);
  }
}
