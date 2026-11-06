import {
  Body,
  Controller,
  Param,
  Patch,
  Post,
  Put,
  UploadedFiles,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FilesInterceptor } from '@nestjs/platform-express';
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
import {
  ACCESS_COOKIE_NAME,
  MAX_IMAGES_PER_ENTITY,
  MAX_IMAGE_BYTES,
} from '../../config/business.constants';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { Roles } from '../auth/decorators/roles.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import type { AuthenticatedUser } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { CreateHotelDto, CreateHotelRequestBody } from './dto/create-hotel.dto';
import { CreateRoomAvailabilityDto } from './dto/create-room-availability.dto';
import { CreateRoomDto } from './dto/create-room.dto';
import { UpdateHotelPoliciesDto } from './dto/update-hotel-policies.dto';
import { UpdateHotelDto, UpdateHotelRequestBody } from './dto/update-hotel.dto';
import { UpdateRoomAvailabilityDto } from './dto/update-room-availability.dto';
import { UpdateRoomDto } from './dto/update-room.dto';
import { HotelsService } from './hotels.service';
import type {
  CreatedRoomResponse,
  HotelPhotoFile,
  HotelPoliciesResponse,
  HotelResponse,
  RoomAvailabilityRangeResponse,
  RoomAvailabilityUpdateResponse,
  UpdatedRoomResponse,
} from './hotels.service';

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

  @Patch(':id')
  @ApiCookieAuth(ACCESS_COOKIE_NAME)
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.HOTEL_MODERATOR)
  @UseInterceptors(
    FilesInterceptor(PHOTOS_FIELD, PHOTOS_ACCEPTED_BY_PARSER, {
      limits: { fileSize: MAX_IMAGE_BYTES },
    }),
  )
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
      'VALIDATION_FAILED: no change sent, invalid field, unknown cityId, no resolvable time zone, timeZone without cityId, a photo id not on this hotel, unsupported photo content or too many photos in total.',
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
  @ApiPayloadTooLargeResponse({ description: 'A photo exceeds the size limit.' })
  update(
    @Param('id') id: string,
    @CurrentUser() moderator: AuthenticatedUser,
    @Body() dto: UpdateHotelDto,
    @UploadedFiles() photos?: HotelPhotoFile[],
  ): Promise<HotelResponse> {
    return this.hotelsService.updateHotel(id, moderator.id, dto, photos ?? []);
  }

  @Put(':id/policies')
  @ApiCookieAuth(ACCESS_COOKIE_NAME)
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.HOTEL_MODERATOR)
  @ApiOperation({
    summary:
      "Set the hotel's check-in and check-out times (HTL-09) and cancellation tiers (HTL-10)",
  })
  @ApiOkResponse({
    description:
      'Returns { hotelId, checkInTime, checkOutTime, cancellationTiers: [{ daysBeforeCheckIn, refundPercent }] | null, cancellationPolicyVersion, updatedAt }. Send the two times together, cancellationTiers, or both; only what is sent changes. Tiers replace the whole policy and bump its version; the tier with the largest daysBeforeCheckIn not above the days remaining applies, none means no refund. Existing bookings keep the policy they were made with.',
  })
  @ApiBadRequestResponse({
    description:
      'VALIDATION_FAILED: nothing to change, only one of checkInTime and checkOutTime, a time not in HH:mm, or tiers with a duplicate or negative or fractional daysBeforeCheckIn or a refundPercent outside 0-100; nothing is changed.',
  })
  @ApiUnauthorizedResponse({ description: 'No valid session.' })
  @ApiForbiddenResponse({
    description:
      'FORBIDDEN: caller is not a hotel moderator, or the hotel is not the one assigned to them.',
  })
  @ApiNotFoundResponse({
    description: "NOT_FOUND: the moderator's assigned hotel is inactive.",
  })
  updatePolicies(
    @Param('id') id: string,
    @CurrentUser() moderator: AuthenticatedUser,
    @Body() dto: UpdateHotelPoliciesDto,
  ): Promise<HotelPoliciesResponse> {
    return this.hotelsService.updateHotelPolicies(id, moderator.id, dto);
  }

  @Post(':id/rooms')
  @ApiCookieAuth(ACCESS_COOKIE_NAME)
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.HOTEL_MODERATOR)
  @ApiOperation({ summary: 'Add a room to the moderator-assigned hotel' })
  @ApiCreatedResponse({
    description:
      'Returns the room: { id, hotelId, roomNumber, roomType, bedCount, maxOccupancy, basePriceMinor, currency, status, createdAt, updatedAt }. The currency is always the booking currency.',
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
  @ApiOperation({
    summary:
      "Edit a room's beds, occupancy, price and availability (HTL-05), or deactivate it (HTL-06)",
  })
  @ApiOkResponse({
    description:
      'Returns the room with repricedNights and removedNights. A price change applies to nights from today onward that are not held or booked; existing reservations keep their price. A deactivated room is excluded from availability results and can no longer be edited.',
  })
  @ApiBadRequestResponse({
    description:
      'VALIDATION_FAILED: no field sent, invalid value, or an availability range that is invalid or starts in the past.',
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
      'ROOM_HAS_FUTURE_BOOKINGS: the range to remove contains held or booked nights, or a room being deactivated has them from today onward; nothing in the request is applied.',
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
  @ApiOperation({ summary: 'Block or unblock a date range for a room (HTL-06)' })
  @ApiOkResponse({
    description:
      'Returns { hotelId, roomId, startDate, endDate, status, updatedNights }. Dates with no availability are ignored.',
  })
  @ApiBadRequestResponse({
    description:
      'VALIDATION_FAILED: invalid dates or status, startDate in the past, or a reason sent when unblocking.',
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
      'ROOM_HAS_FUTURE_BOOKINGS: the range to block contains held or booked nights; nothing is changed.',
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
      'VALIDATION_FAILED: invalid dates, endDate before startDate, startDate in the past, or too many nights.',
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
