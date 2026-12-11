import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Put,
  Query,
  Req,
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
import type { Request } from 'express';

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
import { CreateRoomDto, CreateRoomRequestBody } from './dto/create-room.dto';
import { GetAvailableRoomsQueryDto } from './dto/get-available-rooms-query.dto';
import { UpdateRoomAvailabilityDto } from './dto/update-room-availability.dto';
import { UpdateRoomDto } from './dto/update-room.dto';
import { UpdateHotelPoliciesDto } from './dto/update-hotel-policies.dto';
import { UpdateHotelDto, UpdateHotelRequestBody } from './dto/update-hotel.dto';
import { HotelsService } from './hotels.service';
import type {
  AvailableRoomsPage,
  CreatedRoomResponse,
  HotelPhotoFile,
  HotelPoliciesResponse,
  HotelResponse,
  ManagedRoomResponse,
  RoomAvailabilityRangeResponse,
  RoomAvailabilityStatusResponse,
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
      'VALIDATION_FAILED: invalid field, unknown cityId, no resolvable time zone, unsupported photo content (JPG or PNG only), more than 5 photos (details.photos) or an unreadable multipart body.',
  })
  @ApiUnauthorizedResponse({
    description:
      'UNAUTHENTICATED: no session, a malformed or forged token, or an account that is no longer active. SESSION_EXPIRED: the session ended, was revoked (logout) or was idle too long.',
  })
  @ApiForbiddenResponse({ description: 'FORBIDDEN: caller is not an admin.' })
  @ApiPayloadTooLargeResponse({ description: 'FILE_TOO_LARGE: a photo exceeds 5 MB.' })
  create(
    @Body() dto: CreateHotelDto,
    @CurrentUser() admin: AuthenticatedUser,
    @Req() req: Request,
    @UploadedFiles() photos?: HotelPhotoFile[],
  ): Promise<HotelResponse> {
    // GEN-07: the admin and the request IP go into the PROVIDER_CREATED audit entry.
    return this.hotelsService.create(dto, photos ?? [], {
      id: admin.id,
      ip: req.ip ?? null,
    });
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
    description:
      'Only the fields sent change. Photos: removePhotoIds deletes photos and their files; photoOrder (optional) lists every remaining photo (the current photos minus removePhotoIds) exactly once, in display order, the first being the cover shown in search; new files sent in "photos" go after them. In multipart/form-data, repeat removePhotoIds / photoOrder once per id.',
  })
  @ApiOkResponse({
    description:
      'Returns the hotel, as for creation, with images in their new order: the kept photos (in photoOrder order when sent), then the new ones.',
  })
  @ApiBadRequestResponse({
    description:
      'VALIDATION_FAILED: no change sent, invalid field, unknown cityId, no resolvable time zone, timeZone without cityId, a removePhotoIds id not on this hotel, a photoOrder that does not list each remaining photo exactly once (details.photoOrder), unsupported photo content (JPG or PNG only), more than 5 photos in one request (details.photos) or an unreadable multipart body. IMAGE_LIMIT_REACHED: the hotel would end up with more than 5 photos.',
  })
  @ApiUnauthorizedResponse({
    description:
      'UNAUTHENTICATED: no session, a malformed or forged token, or an account that is no longer active. SESSION_EXPIRED: the session ended, was revoked (logout) or was idle too long.',
  })
  @ApiForbiddenResponse({
    description:
      'FORBIDDEN: caller is not a hotel moderator, or the hotel is not the one assigned to them.',
  })
  @ApiNotFoundResponse({
    description: "NOT_FOUND: the moderator's assigned hotel is inactive.",
  })
  @ApiConflictResponse({
    description:
      "HOTEL_PHOTOS_CHANGED: photos were added, removed or reordered and the hotel's photos changed during this request; nothing was applied and it can be retried.",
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
      'Returns { hotelId, checkInTime, checkOutTime, cancellationTiers: [{ daysBeforeCheckIn, refundPercent }] (largest daysBeforeCheckIn first) | null (no policy ever set), cancellationPolicyVersion, updatedAt }. Send the two times together, cancellationTiers, or both; only what is sent changes. Tiers replace the whole policy and bump its version; an empty list means no refunds. Each tier needs a whole daysBeforeCheckIn of 0 or more (no upper limit), unique within the list, and a whole refundPercent from 0 to 100; the number of tiers is not limited. The tier with the largest daysBeforeCheckIn not above the days remaining applies, none means no refund. Existing bookings keep the policy they were made with.',
  })
  @ApiBadRequestResponse({
    description:
      'VALIDATION_FAILED: nothing to change, only one of checkInTime and checkOutTime, a time not in HH:mm, cancellationTiers not a list, or a tier with a duplicate, negative or fractional daysBeforeCheckIn or a refundPercent that is not a whole number from 0 to 100; nothing is changed.',
  })
  @ApiUnauthorizedResponse({
    description:
      'UNAUTHENTICATED: no session, a malformed or forged token, or an account that is no longer active. SESSION_EXPIRED: the session ended, was revoked (logout) or was idle too long.',
  })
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
  @UseInterceptors(ImageFilesInterceptor(PHOTOS_FIELD, MAX_IMAGES_PER_ENTITY))
  @ApiConsumes('multipart/form-data', 'application/json')
  @ApiBody({ type: CreateRoomRequestBody })
  @ApiOperation({ summary: 'Add a room to the moderator-assigned hotel (HTL-03)' })
  @ApiCreatedResponse({
    description:
      'Returns the room: { id, hotelId, roomNumber, roomType, bedCount, maxOccupancy, basePriceMinor, currency, images, status, createdAt, updatedAt }. The currency is always the booking currency; the room starts ACTIVE. Photos are optional (multipart "photos" field, GEN-08).',
  })
  @ApiBadRequestResponse({
    description:
      'VALIDATION_FAILED: missing or invalid field; bedCount and maxOccupancy must be integers of at least 1, basePriceMinor an integer greater than 0; unsupported photo content (JPG or PNG only) or more than 5 photos (details.photos).',
  })
  @ApiPayloadTooLargeResponse({ description: 'FILE_TOO_LARGE: a photo exceeds 5 MB.' })
  @ApiUnauthorizedResponse({
    description:
      'UNAUTHENTICATED: no session, a malformed or forged token, or an account that is no longer active. SESSION_EXPIRED: the session ended, was revoked (logout) or was idle too long.',
  })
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
    @UploadedFiles() photos?: HotelPhotoFile[],
  ): Promise<CreatedRoomResponse> {
    return this.hotelsService.createRoom(id, moderator.id, dto, photos ?? []);
  }

  // HTL-15 (Project Description §8.5). Public: guests and registered users. A static "available"
  // segment, declared before GET :id/rooms/:roomId so it is never read as a room id.
  @Get(':id/rooms/available')
  @ApiOperation({
    summary: "A hotel's rooms free for the whole stay (HTL-15)",
    description:
      'Every room that is free on each night from checkInDate up to checkOutDate (not blocked, booked or held by an unexpired hold; active and not deleted), with type, beds, maximum occupancy, price per night and total stay price, ordered by roomNumber compared as text ("10" before "2"), paged (GEN-05; page from 1, limit 1-100, default 10). The same rooms GET /api/hotels/:id?checkInDate&checkOutDate lists as availableRooms. Select one or more to book with POST /api/hotel-bookings (HTL-16).',
  })
  @ApiOkResponse({
    description:
      'Returns { hotelId, checkInDate, checkOutDate, nightCount, items: [{ id, roomNumber, roomType, bedCount, maxOccupancy, bedConfiguration, amenities, images, currency, pricePerNightMinor, nightCount, totalMinor, nights: [{ localDate, priceMinor }] }], page, limit, total }. No free room: items [] and total 0.',
  })
  @ApiBadRequestResponse({
    description:
      "VALIDATION_FAILED: checkInDate or checkOutDate missing or not a real YYYY-MM-DD date, check-out not after check-in, check-in before today in the hotel's time zone, invalid page or limit, or an unknown parameter.",
  })
  @ApiNotFoundResponse({
    description:
      'NOT_FOUND: malformed or unknown id, or a deactivated hotel (ACC-15).',
  })
  listAvailableRooms(
    @Param('id') id: string,
    @Query() query: GetAvailableRoomsQueryDto,
  ): Promise<AvailableRoomsPage> {
    return this.hotelsService.listAvailableRooms(
      id,
      { checkInDate: query.checkInDate, checkOutDate: query.checkOutDate },
      query.page,
      query.limit,
    );
  }

  // Declared after GET :id/rooms/available (see above).
  @Get(':id/rooms/:roomId')
  @ApiCookieAuth(ACCESS_COOKIE_NAME)
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.HOTEL_MODERATOR)
  @ApiOperation({
    summary:
      'One room of the moderator-assigned hotel, for editing it (HTL-05, HTL-06)',
  })
  @ApiOkResponse({
    description:
      "Returns the room { id, hotelId, roomNumber, roomType, bedCount, maxOccupancy, basePriceMinor, currency, images, status, createdAt, updatedAt } with today (YYYY-MM-DD in the hotel's time zone) and dateRanges: [{ startDate, endDate, nightCount, status, blockedReason }], its nights from today onward as runs of consecutive dates sharing a status (AVAILABLE, BLOCKED, HELD or BOOKED) and blocked reason, both ends included. Deactivated rooms (status INACTIVE) are returned too.",
  })
  @ApiUnauthorizedResponse({
    description:
      'UNAUTHENTICATED: no session, a malformed or forged token, or an account that is no longer active. SESSION_EXPIRED: the session ended, was revoked (logout) or was idle too long.',
  })
  @ApiForbiddenResponse({
    description:
      'FORBIDDEN: caller is not a hotel moderator, or the hotel is not the one assigned to them.',
  })
  @ApiNotFoundResponse({
    description:
      "NOT_FOUND: the moderator's assigned hotel is inactive, or the room is unknown, in another hotel or deleted.",
  })
  getRoom(
    @Param('id') id: string,
    @Param('roomId') roomId: string,
    @CurrentUser() moderator: AuthenticatedUser,
  ): Promise<ManagedRoomResponse> {
    return this.hotelsService.getManagedRoom(id, roomId, moderator.id);
  }

  @Patch(':id/rooms/:roomId')
  @ApiCookieAuth(ACCESS_COOKIE_NAME)
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.HOTEL_MODERATOR)
  @ApiOperation({
    summary:
      "Edit a room's beds, occupancy, price (HTL-05) or photo order, or deactivate it (HTL-06)",
    description:
      "JSON only. Send any of bedCount, maxOccupancy, basePriceMinor and photoOrder, or status: INACTIVE alone. photoOrder reorders the room's existing photos (it cannot add or remove any; photos are only uploaded when the room is created): list every photo id exactly once, the first being the cover.",
  })
  @ApiOkResponse({
    description:
      'Returns the room with repricedNights. A price change applies to nights from today onward that are not held or booked; existing reservations keep their price. status: INACTIVE (sent alone) deactivates the room: it is excluded from search and can no longer be edited.',
  })
  @ApiBadRequestResponse({
    description:
      "VALIDATION_FAILED: no field sent, an invalid value, a field that cannot be edited, status sent together with other fields (photoOrder included), or a photoOrder that does not list each of the room's photos exactly once (details.photoOrder).",
  })
  @ApiUnauthorizedResponse({
    description:
      'UNAUTHENTICATED: no session, a malformed or forged token, or an account that is no longer active. SESSION_EXPIRED: the session ended, was revoked (logout) or was idle too long.',
  })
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
      'ROOM_HAS_FUTURE_BOOKINGS: a room being deactivated has held or booked nights from today onward; nothing is changed.',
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
  @ApiOperation({
    summary:
      "Remove, reprice (HTL-05), block or unblock (HTL-06) a room's availability for a date range",
  })
  @ApiOkResponse({
    description:
      'Send exactly one of remove: true, priceMinor, or status. remove/priceMinor return { hotelId, roomId, startDate, endDate, removedNights, repricedNights }; status BLOCKED (optional blockedReason) or AVAILABLE (unblock) returns { hotelId, roomId, startDate, endDate, status, updatedNights }. Both end dates are included; dates with no availability are ignored; held and booked nights are never repriced, blocked or unblocked; blocking already BLOCKED nights replaces their reason. Removing or blocking a range that contains a held or booked night returns 409 ROOM_HAS_FUTURE_BOOKINGS and changes nothing.',
  })
  @ApiBadRequestResponse({
    description:
      'VALIDATION_FAILED: invalid dates, endDate before startDate, startDate in the past, more than 366 nights, not exactly one of remove, priceMinor and status, remove other than true, priceMinor not a whole number of at least 1, status other than BLOCKED or AVAILABLE, a blank blockedReason or one over 500 characters, or a reason when not blocking.',
  })
  @ApiUnauthorizedResponse({
    description:
      'UNAUTHENTICATED: no session, a malformed or forged token, or an account that is no longer active. SESSION_EXPIRED: the session ended, was revoked (logout) or was idle too long.',
  })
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
      'ROOM_HAS_FUTURE_BOOKINGS: the range to remove or block contains held or booked nights; nothing is changed.',
  })
  updateRoomAvailability(
    @Param('id') id: string,
    @Param('roomId') roomId: string,
    @CurrentUser() moderator: AuthenticatedUser,
    @Body() dto: UpdateRoomAvailabilityDto,
  ): Promise<RoomAvailabilityUpdateResponse | RoomAvailabilityStatusResponse> {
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
  @ApiUnauthorizedResponse({
    description:
      'UNAUTHENTICATED: no session, a malformed or forged token, or an account that is no longer active. SESSION_EXPIRED: the session ended, was revoked (logout) or was idle too long.',
  })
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
