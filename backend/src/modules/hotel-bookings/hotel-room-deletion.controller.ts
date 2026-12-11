import {
  Controller,
  Delete,
  HttpCode,
  HttpStatus,
  Param,
  UseGuards,
} from '@nestjs/common';
import {
  ApiConflictResponse,
  ApiCookieAuth,
  ApiForbiddenResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';

import { Role } from '../../common/enums/shared.enums';
import { ACCESS_COOKIE_NAME } from '../../config/business.constants';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { Roles } from '../auth/decorators/roles.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import type { AuthenticatedUser } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { HotelBookingsService } from './hotel-bookings.service';

// Served here because the booking history that decides deletion is owned by this module.
@ApiTags('hotels')
@ApiCookieAuth(ACCESS_COOKIE_NAME)
@Controller('hotels')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.HOTEL_MODERATOR)
export class HotelRoomDeletionController {
  constructor(private readonly hotelBookingsService: HotelBookingsService) {}

  @Delete(':id/rooms/:roomId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: 'Delete a room that has never been reserved (HTL-06)',
  })
  @ApiNoContentResponse({ description: 'The room was deleted.' })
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
      "NOT_FOUND: the moderator's assigned hotel is inactive, or the room is unknown, in another hotel or already deleted.",
  })
  @ApiConflictResponse({
    description:
      'ROOM_HAS_BEEN_RESERVED: the room has a booking in any status, including past, cancelled or expired ones; deactivate it instead.',
  })
  deleteRoom(
    @Param('id') id: string,
    @Param('roomId') roomId: string,
    @CurrentUser() moderator: AuthenticatedUser,
  ): Promise<void> {
    return this.hotelBookingsService.deleteRoom(id, roomId, moderator.id);
  }
}
