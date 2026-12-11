import {
  Controller,
  Get,
  Header,
  Param,
  Query,
  StreamableFile,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiCookieAuth,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiProduces,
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
import { ListFlightBookingsForAirlineQueryDto } from './dto/list-flight-bookings-for-airline-query.dto';
import { FlightManifestService } from './flight-manifest.service';
import type { AirlineFlightBookingsView } from './flight-manifest.service';

const FORBIDDEN =
  'FORBIDDEN: not an airline moderator, not assigned to an airline, or the flight belongs to another airline (ACC-11).';

// FLT-29: an airline moderator's bookings and passenger list of one of their flights. Served by
// flight-bookings (under /flights, as the FLT-06 cancel route) because the bookings and seats
// belong to it; the flight and its ownership check come from FlightsService.
@ApiTags('flights')
@ApiCookieAuth(ACCESS_COOKIE_NAME)
@Controller('flights')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.AIRLINE_MODERATOR)
export class FlightManifestController {
  constructor(private readonly manifest: FlightManifestService) {}

  @Get(':id/bookings')
  @ApiOperation({
    summary: "Your flight's bookings and seats remaining per cabin (FLT-29)",
    description:
      'Bookings with this flight as one of their legs: Confirmed, Completed (flown) and Cancelled; Pending Payment and Expired holds never. Oldest first, paginated (GEN-05), optionally one status. Each shows the reference, status, the leg on this flight (direction and cabin) and its passengers with their seat on this flight (null: none chosen, an infant, or released by a cancellation). Any flight status, so a cancelled or departed flight can still be reviewed.',
  })
  @ApiParam({ name: 'id', description: 'Flight id' })
  @ApiOkResponse({
    description:
      'Returns { flight (the FlightResponse, as POST /api/flights returns it; not the details of GET /api/flights/:id), seatsRemaining: [{ cabinId, cabinClass, capacity, seatsRemaining }], items: [{ id, bookingReference, status, direction, cabin: { id, cabinClass }, passengers: [{ id, fullName, passengerType, seat, ticketNumber }], confirmedAt, cancelledAt, cancelledBy }], page, limit, total }.',
  })
  @ApiBadRequestResponse({
    description:
      'VALIDATION_FAILED: a status other than CONFIRMED, COMPLETED or CANCELLED, a page or limit out of range, or an unknown field.',
  })
  @ApiUnauthorizedResponse({
    description: 'UNAUTHENTICATED or SESSION_EXPIRED: no valid active session.',
  })
  @ApiForbiddenResponse({ description: FORBIDDEN })
  @ApiNotFoundResponse({ description: 'NOT_FOUND: unknown or malformed id.' })
  listBookings(
    @Param('id') id: string,
    @Query() query: ListFlightBookingsForAirlineQueryDto,
    @CurrentUser() moderator: AuthenticatedUser,
  ): Promise<AirlineFlightBookingsView> {
    return this.manifest.listForFlight(id, moderator.id, query);
  }

  @Get(':id/passengers/export')
  @Header('Cache-Control', 'no-store')
  @ApiProduces('text/csv')
  @ApiOperation({
    summary: "Export your flight's passenger list as CSV (FLT-29)",
    description:
      'Every passenger of the Confirmed (and Completed) bookings on this flight, in seat order (passengers without a seat last), then by booking reference and name. Columns: Booking reference, Passenger name, Passenger type, Cabin, Seat, Ticket number. UTF-8 with a BOM, comma-separated, CRLF lines (RFC 4180); a cell starting with =, +, -, @ is prefixed with an apostrophe so spreadsheets never run it as a formula. Documents and dates of birth are not included.',
  })
  @ApiParam({ name: 'id', description: 'Flight id' })
  @ApiOkResponse({
    description:
      'The CSV (text/csv), as an attachment named passengers-<flightNumber>-<departure date>.csv.',
    schema: { type: 'string', format: 'binary' },
  })
  @ApiUnauthorizedResponse({
    description: 'UNAUTHENTICATED or SESSION_EXPIRED: no valid active session.',
  })
  @ApiForbiddenResponse({ description: FORBIDDEN })
  @ApiNotFoundResponse({ description: 'NOT_FOUND: unknown or malformed id.' })
  async exportPassengers(
    @Param('id') id: string,
    @CurrentUser() moderator: AuthenticatedUser,
  ): Promise<StreamableFile> {
    const { fileName, csv } = await this.manifest.exportPassengers(
      id,
      moderator.id,
    );
    return new StreamableFile(csv, {
      type: 'text/csv; charset=utf-8',
      disposition: `attachment; filename="${fileName}"`,
      length: csv.length,
    });
  }
}
