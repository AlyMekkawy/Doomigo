import {
  Body,
  Controller,
  Param,
  Patch,
  Post,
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
import { CreateRoomAvailabilityDto } from './dto/create-room-availability.dto';
import { CreateRoomDto } from './dto/create-room.dto';
import { UpdateRoomAvailabilityDto } from './dto/update-room-availability.dto';
import { UpdateRoomDto } from './dto/update-room.dto';
import { UpdateHotelDto, UpdateHotelRequestBody } from './dto/update-hotel.dto';
import { HotelsService } from './hotels.service';
import type {
  CreatedRoomResponse,
  HotelPhotoFile,
  HotelResponse,
  RoomAvailabilityRangeResponse,
  RoomAvailabilityUpdateResponse,
  UpdatedRoomResponse,
} from './hotels.service';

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
      'VALIDATION_FAILED: no change sent, invalid field, unknown cityId, no resolvable time zone, timeZone without cityId, a photo id not on this hotel, unsupported photo content (JPG or PNG only) or more than 5 photos in one request (details.photos). IMAGE_LIMIT_REACHED: the hotel would end up with more than 5 photos.',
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
    @UploadedFiles() photos?: HotelPhotoFile[],
  ): Promise<HotelResponse> {
    return this.hotelsService.updateHotel(id, moderator.id, dto, photos ?? []);
  }

  @Post(':id/rooms')
  @ApiCookieAuth(ACCESS_COOKIE_NAME)
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.HOTEL_MODERATOR)
  @ApiOperation({ summary: 'Add a room to the moderator-assigned hotel (HTL-03)' })
  @ApiCreatedResponse({
    description:
      'Returns the room: { id, hotelId, roomNumber, roomType, bedCount, maxOccupancy, basePriceMinor, currency, status, createdAt, updatedAt }. The currency is always the booking currency; the room starts ACTIVE.',
  })
  @ApiBadRequestResponse({
    description:
      'VALIDATION_FAILED: missing or invalid field; bedCount and maxOccupancy must be integers of at least 1, basePriceMinor an integer greater than 0.',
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
    description: 'ROOM_NUMBER_TAKEN: the room number is already used in this hotel.',
  })
  createRoom(
    @Param('id') id: string,
    @CurrentUser() moderator: AuthenticatedUser,
    @Body() dto: CreateRoomDto,
  ): Promise<CreatedRoomResponse> {
    return this.hotelsService.createRoom(id, moderator.id, dto);
  }

  @Patch(':id/rooms/:roomId')
  @ApiCookieAuth(ACCESS_COOKIE_NAME)
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.HOTEL_MODERATOR)
  @ApiOperation({ summary: "Edit a room's beds, occupancy and price (HTL-05)" })
  @ApiOkResponse({
    description:
      'Returns the room with repricedNights. A price change applies to nights from today onward that are not held or booked; existing reservations keep their price.',
  })
  @ApiBadRequestResponse({
    description:
      'VALIDATION_FAILED: no field sent, an invalid value, or a field that cannot be edited.',
  })
  @ApiUnauthorizedResponse({ description: 'No valid session.' })
  @ApiForbiddenResponse({
    description:
      'FORBIDDEN: caller is not a hotel moderator, or the hotel is not the one assigned to them.',
  })
  @ApiNotFoundResponse({
    description:
      "NOT_FOUND: the moderator's assigned hotel is inactive, or the room is unknown, in another hotel, inactive or deleted.",
  })
  updateRoom(
    @Param('id') id: string,
    @Param('roomId') roomId: string,
    @CurrentUser() moderator: AuthenticatedUser,
    @Body() dto: UpdateRoomDto,
  ): Promise<UpdatedRoomResponse> {
    return this.hotelsService.updateRoom(id, roomId, moderator.id, dto);
  }

  @Patch(':id/rooms/:roomId/availability')
  @ApiCookieAuth(ACCESS_COOKIE_NAME)
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.HOTEL_MODERATOR)
  @ApiOperation({ summary: "Remove or reprice a room's availability for a date range (HTL-05)" })
  @ApiOkResponse({
    description:
      'Returns { hotelId, roomId, startDate, endDate, removedNights, repricedNights }. Both end dates are included; dates with no availability are ignored. Send remove: true to remove the available and blocked nights, or priceMinor to reprice them; held and booked nights are never repriced.',
  })
  @ApiBadRequestResponse({
    description:
      'VALIDATION_FAILED: invalid dates, startDate in the past, more than 366 nights, or not exactly one of remove: true and priceMinor.',
  })
  @ApiUnauthorizedResponse({ description: 'No valid session.' })
  @ApiForbiddenResponse({
    description:
      'FORBIDDEN: caller is not a hotel moderator, or the hotel is not the one assigned to them.',
  })
  @ApiNotFoundResponse({
    description:
      "NOT_FOUND: the moderator's assigned hotel is inactive, or the room is unknown, in another hotel, inactive or deleted.",
  })
  @ApiConflictResponse({
    description:
      'ROOM_HAS_FUTURE_BOOKINGS: the range to remove contains held or booked nights; nothing is changed.',
  })
  updateRoomAvailability(
    @Param('id') id: string,
    @Param('roomId') roomId: string,
    @CurrentUser() moderator: AuthenticatedUser,
    @Body() dto: UpdateRoomAvailabilityDto,
  ): Promise<RoomAvailabilityUpdateResponse> {
    return this.hotelsService.updateRoomAvailability(id, roomId, moderator.id, dto);
  }

  @Post(':id/rooms/:roomId/availability')
  @ApiCookieAuth(ACCESS_COOKIE_NAME)
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.HOTEL_MODERATOR)
  @ApiOperation({
    summary: 'Define a non-overlapping date range when a room is bookable (HTL-04)',
  })
  @ApiCreatedResponse({
    description:
      "Returns { hotelId, roomId, startDate, endDate, nightCount, priceMinor, currency }. Every night, endDate included, becomes bookable at the room's base price.",
  })
  @ApiBadRequestResponse({
    description:
      'VALIDATION_FAILED: invalid dates, endDate before startDate, startDate in the past, or more than 366 nights.',
  })
  @ApiUnauthorizedResponse({ description: 'No valid session.' })
  @ApiForbiddenResponse({
    description:
      'FORBIDDEN: caller is not a hotel moderator, or the hotel is not the one assigned to them.',
  })
  @ApiNotFoundResponse({
    description:
      "NOT_FOUND: the moderator's assigned hotel is inactive, or the room is unknown, in another hotel, inactive or deleted.",
  })
  @ApiConflictResponse({
    description:
      'AVAILABILITY_OVERLAP: a night in the range is already defined for this room; nothing is changed.',
  })
  createRoomAvailability(
    @Param('id') id: string,
    @Param('roomId') roomId: string,
    @CurrentUser() moderator: AuthenticatedUser,
    @Body() dto: CreateRoomAvailabilityDto,
  ): Promise<RoomAvailabilityRangeResponse> {
    return this.hotelsService.createRoomAvailability(id, roomId, moderator.id, dto);
  }
}
