import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Query,
  StreamableFile,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiCookieAuth,
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiProduces,
  ApiTags,
  ApiUnauthorizedResponse,
  ApiForbiddenResponse,
} from '@nestjs/swagger';

import { PaginationQueryDto } from '../../common/dto/pagination-query.dto';
import type { Paginated } from '../../common/dto/pagination-query.dto';
import { ACCESS_COOKIE_NAME } from '../../config/business.constants';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { Role } from '../../common/enums/shared.enums';
import { Roles } from '../auth/decorators/roles.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import type { AuthenticatedUser } from '../auth/guards/jwt-auth.guard';
import { AddItineraryDayDto } from './dto/add-itinerary-day.dto';
import { CreateActivityDto } from './dto/create-activity.dto';
import { CreateBudgetEntryDto } from './dto/create-budget-entry.dto';
import { CreateItineraryDto } from './dto/create-itinerary.dto';
import { CreateTransportCostDto } from './dto/create-transport-cost.dto';
import { LinkItineraryBookingDto } from './dto/link-itinerary-booking.dto';
import { SearchItineraryFlightsQueryDto } from './dto/search-itinerary-flights-query.dto';
import { SearchItineraryHotelsQueryDto } from './dto/search-itinerary-hotels-query.dto';
import { ReorderItineraryDaysDto } from './dto/reorder-itinerary-days.dto';
import { UpdateItineraryDayDto } from './dto/update-itinerary-day.dto';
import { UpdateItineraryDto } from './dto/update-itinerary.dto';
import { ItinerariesService } from './itineraries.service';
import type {
  ItineraryDetail,
  ItineraryFlightSearch,
  ItineraryGroupHotels,
  ItineraryResponse,
  OwnerItineraryDetail,
  ItinerarySummary,
} from './itineraries.service';

const ITINERARY_SHAPE =
  '{ id, title, countryIds, startDate, visibility, createdAt, updatedAt }';
const NOT_FOUND =
  "NOT_FOUND: unknown or malformed id, or the itinerary belongs to another user.";

@ApiTags('itineraries')
@ApiCookieAuth(ACCESS_COOKIE_NAME)
@ApiUnauthorizedResponse({ description: 'UNAUTHENTICATED or SESSION_EXPIRED: no valid session.' })
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.TRAVELER)
@ApiForbiddenResponse({ description: 'FORBIDDEN: not a traveler account (only travelers plan itineraries; ACC-04).' })
@Controller('itineraries')
export class ItinerariesController {
  constructor(private readonly itinerariesService: ItinerariesService) {}

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Create an itinerary (ITN-01)' })
  @ApiCreatedResponse({
    description: `Returns ${ITINERARY_SHAPE}. A new itinerary is PRIVATE.`,
  })
  @ApiBadRequestResponse({
    description:
      'VALIDATION_FAILED: details names the invalid field: title (required, not blank, at most 100 characters), countryIds (1 to 20 codes, all from the reference list) or startDate (a real date, YYYY-MM-DD). Other fields are rejected.',
  })
  create(
    @Body() dto: CreateItineraryDto,
    @CurrentUser() current: AuthenticatedUser,
  ): Promise<ItineraryResponse> {
    return this.itinerariesService.create(current.id, dto);
  }

  @Get()
  @ApiOperation({ summary: 'List your itineraries, most recently updated first (ITN-03)' })
  @ApiOkResponse({
    description:
      'Returns { items, page, limit, total }. Each item is { id, title, countryIds, startDate, dayCount, visibility, updatedAt }.',
  })
  @ApiBadRequestResponse({
    description: 'VALIDATION_FAILED: page must be at least 1; limit between 1 and 100; or an unknown parameter.',
  })
  list(
    @Query() query: PaginationQueryDto,
    @CurrentUser() current: AuthenticatedUser,
  ): Promise<Paginated<ItinerarySummary>> {
    return this.itinerariesService.listMine(current.id, query);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Open one of your itineraries (ITN-03)' })
  @ApiOkResponse({
    description:
      'Returns the full itinerary: { id, title, description, countryIds, startDate, visibility, publishedAt, displayCurrency, days, cityGroups, transportCosts, clonedFrom, linkedBookings, createdAt, updatedAt }. Each day has a computed dayNumber and date plus its activities and budgetEntries; cityGroups lists runs of consecutive days in the same city as { cityId, fromDay, toDay, dayCount, budgetSubtotals } (ITN-09), where budgetSubtotals is one { currency, amountMinor } per currency (alphabetical) used by those days\' budget entries, activity costs and linked bookings (their countedMinor); transport costs are not included. transportCosts are { id, fromCityId, toCityId, dayId, mode, description, amountMinor, currency }; linkedBookings are as in POST /api/itineraries/:id/bookings ([] when none). Every owner route that returns the full itinerary returns this shape.',
  })
  @ApiNotFoundResponse({
    description: `${NOT_FOUND} Other users' public itineraries are opened through the public routes.`,
  })
  getById(
    @Param('id') id: string,
    @CurrentUser() current: AuthenticatedUser,
  ): Promise<ItineraryDetail> {
    return this.itinerariesService.getById(current.id, id);
  }

  @Get(':id/hotels')
  @ApiOperation({
    summary:
      "Search hotels for one of your itinerary's city groups (ITN-25)",
    description:
      "Picks the city group that starts on day `fromDay` and runs the hotel search (HTL-11) in the group's city: check-in is the date of the group's first day, check-out the day after its last day. `guests` (required) and `rooms` (default 1) are entered by the user. Open a result with GET /api/hotels/:id?checkInDate&checkOutDate (HTL-15).",
  })
  @ApiOkResponse({
    description:
      'Returns { cityId, fromDay, toDay, checkInDate, checkOutDate, items, page, limit, total }; items are as in GET /api/hotels/search. An empty items list means no hotel is free.',
  })
  @ApiBadRequestResponse({
    description:
      'VALIDATION_FAILED: details.fromDay (missing, not a whole number from 1, or not the first day of a city group), guests (1 to 36) or rooms (1 to 9, not more than guests) invalid, details.checkInDate (the group starts in the past), invalid page or limit, or an unknown parameter.',
  })
  @ApiNotFoundResponse({ description: NOT_FOUND })
  searchHotels(
    @Param('id') id: string,
    @Query() query: SearchItineraryHotelsQueryDto,
    @CurrentUser() current: AuthenticatedUser,
  ): Promise<ItineraryGroupHotels> {
    return this.itinerariesService.searchGroupHotels(current.id, id, query);
  }

  @Get(':id/flights')
  @ApiOperation({
    summary: "Search flights to your itinerary's first city (ITN-26)",
    description:
      "Runs the flight search (FLT-11, FLT-12) from originAirportId to an airport of the first day's city: destinationAirportId if sent (it must be in that city), otherwise the city's only airport. tripType is ONE_WAY or ROUND_TRIP. departureDate defaults to the itinerary's start date and, for ROUND_TRIP, returnDate to the last day's date; other dates may be sent. Passengers (adults, children, infants), cabinClass and page/limit follow GET /api/flights/search; results are in its default order (departure time).",
  })
  @ApiOkResponse({
    description:
      "Returns { tripType, cityId, originAirportId, destinationAirportId, departureDate, returnDate, results }. results is GET /api/flights/search's own response: a page for ONE_WAY, { outbound, return } for ROUND_TRIP. An empty items list means no flights found.",
  })
  @ApiBadRequestResponse({
    description:
      "VALIDATION_FAILED: details.days (the itinerary has no days), details.tripType, details.destinationAirportId (invalid or missing city airport choice, no city airport, or an explicit match with the origin), details.originAirportId (matches the automatic destination or is unknown), details.departureDate (after the default return date), details.returnDate (sent with ONE_WAY or before departureDate), or another FLT-11/12 validation rule.",
  })
  @ApiNotFoundResponse({ description: NOT_FOUND })
  searchFlights(
    @Param('id') id: string,
    @Query() query: SearchItineraryFlightsQueryDto,
    @CurrentUser() current: AuthenticatedUser,
  ): Promise<ItineraryFlightSearch> {
    return this.itinerariesService.searchFlights(current.id, id, query);
  }

  @Get(':id/pdf')
  @Header('Cache-Control', 'no-store')
  @ApiProduces('application/pdf')
  @ApiOperation({
    summary: 'Export or print one of your itineraries as PDF (ITN-28)',
    description:
      'The PDF lists the countries and dates, every day with its city, notes, activities and budget entries, the transport costs and a budget summary per city group and in total, per currency (amounts are not converted; linked bookings count in the city-group subtotals as in GET /api/itineraries/:id). It is sent inline so the browser can show, print or save it; the file name comes from the title. Sent with Cache-Control: no-store.',
  })
  @ApiOkResponse({
    description:
      'The PDF (application/pdf), with Content-Disposition: inline; filename="<slug>.pdf", where slug is the title in lowercase ASCII letters, digits and hyphens (at most 60 characters), or "itinerary" when nothing is left.',
    schema: { type: 'string', format: 'binary' },
  })
  @ApiNotFoundResponse({
    description: `${NOT_FOUND} Other users' public itineraries cannot be exported.`,
  })
  async exportPdf(
    @Param('id') id: string,
    @CurrentUser() current: AuthenticatedUser,
  ): Promise<StreamableFile> {
    const { fileName, pdf } = await this.itinerariesService.exportPdf(current.id, id);
    return new StreamableFile(pdf, {
      type: 'application/pdf',
      disposition: `inline; filename="${fileName}"`,
      length: pdf.length,
    });
  }

  @Patch(':id')
  @ApiOperation({
    summary:
      'Edit the title, countries, start date or visibility (ITN-01, ITN-20)',
  })
  @ApiOkResponse({
    description: `Returns ${ITINERARY_SHAPE}. Only the fields sent change. A PUBLIC itinerary appears in the public search; setting PRIVATE removes it immediately.`,
  })
  @ApiBadRequestResponse({
    description:
      "VALIDATION_FAILED: no field sent (details.body); a field breaks the same rules as creation; visibility not PUBLIC or PRIVATE; or details.countryIds when the new list leaves out a country that some days' cities are in.",
  })
  @ApiNotFoundResponse({ description: NOT_FOUND })
  update(
    @Param('id') id: string,
    @Body() dto: UpdateItineraryDto,
    @CurrentUser() current: AuthenticatedUser,
  ): Promise<ItineraryResponse> {
    if (
      dto.title === undefined &&
      dto.countryIds === undefined &&
      dto.startDate === undefined &&
      dto.visibility === undefined
    ) {
      throw new BadRequestException({
        statusCode: HttpStatus.BAD_REQUEST,
        code: 'VALIDATION_FAILED',
        message: 'Validation failed',
        details: {
          body: [
            'Provide at least one of title, countryIds, startDate or visibility',
          ],
        },
      });
    }
    return this.itinerariesService.update(current.id, id, dto);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: 'Delete an itinerary (ITN-01)',
    description:
      'Permanent. The frontend asks the user to confirm first. Clones made by other users are not affected.',
  })
  @ApiNoContentResponse({ description: 'Deleted.' })
  @ApiNotFoundResponse({ description: NOT_FOUND })
  remove(
    @Param('id') id: string,
    @CurrentUser() current: AuthenticatedUser,
  ): Promise<void> {
    return this.itinerariesService.remove(current.id, id);
  }

  @Post(':id/days')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Add a day at the end of an itinerary (ITN-05)' })
  @ApiCreatedResponse({
    description:
      'Returns the full itinerary, as GET /api/itineraries/:id does, so the new day comes with its dayNumber and date.',
  })
  @ApiBadRequestResponse({
    description:
      "VALIDATION_FAILED: details.cityId (missing, unknown, or not in one of the itinerary's countries), details.notes (over 2000 characters) or details.days (the itinerary already has 60 days).",
  })
  @ApiNotFoundResponse({ description: NOT_FOUND })
  addDay(
    @Param('id') id: string,
    @Body() dto: AddItineraryDayDto,
    @CurrentUser() current: AuthenticatedUser,
  ): Promise<ItineraryDetail> {
    return this.itinerariesService.addDay(current.id, id, dto);
  }

  @Post(':id/transport-costs')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Add a transport cost to an itinerary (ITN-16)' })
  @ApiCreatedResponse({ description: 'Returns the full itinerary, as GET /api/itineraries/:id does.' })
  @ApiBadRequestResponse({
    description:
      'VALIDATION_FAILED: details names the invalid field: fromCityId/toCityId (missing, unknown, not in the itinerary countries, not in days, or equal), dayId (not a day of this itinerary, or the days changed meanwhile), mode (FLIGHT, TRAIN, BUS, CAR, FERRY or OTHER), description (over 500 characters), amountMinor (whole number from 0 to 1000000000000), currency (not a supported 3-letter code) or transportCosts (the itinerary already has 100).',
  })
  @ApiNotFoundResponse({ description: NOT_FOUND })
  addTransportCost(
    @Param('id') id: string,
    @Body() dto: CreateTransportCostDto,
    @CurrentUser() current: AuthenticatedUser,
  ): Promise<ItineraryDetail> {
    return this.itinerariesService.addTransportCost(current.id, id, dto);
  }

  @Post(':id/bookings')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Link a flight booking or hotel reservation to the itinerary (ITN-27)' })
  @ApiCreatedResponse({
    description:
      'Returns the full itinerary with linkedBookings: [{ id (the link), bookingType, bookingId, bookingReference, status, label, date, dayId, category (TRANSPORT | ACCOMMODATION), totalMinor, refundDueMinor, countedMinor, currency, linkedAt }]. The booking goes on the day whose date is its own (a flight: its outbound departure date at the origin airport; a hotel: its check-in date), and countedMinor is added to that day\'s city-group budgetSubtotals. Links are shown to the owner only, never on the public view or in a clone.',
  })
  @ApiBadRequestResponse({
    description:
      'VALIDATION_FAILED: details.bookingType (not FLIGHT or HOTEL), details.bookingId (not an id, the booking\'s date is not a day of the itinerary, or the days changed meanwhile), or details.linkedBookings (already 30 links).',
  })
  @ApiNotFoundResponse({
    description: `${NOT_FOUND} Also returned when the booking is unknown or belongs to another user.`,
  })
  @ApiConflictResponse({
    description:
      'BOOKING_NOT_LINKABLE: the booking is not Confirmed or Completed. ALREADY_LINKED: it is already linked to this itinerary.',
  })
  linkBooking(
    @Param('id') id: string,
    @Body() dto: LinkItineraryBookingDto,
    @CurrentUser() current: AuthenticatedUser,
  ): Promise<OwnerItineraryDetail> {
    return this.itinerariesService.linkBooking(current.id, id, dto);
  }

  @Delete(':id/bookings/:linkId')
  @ApiOperation({ summary: 'Unlink a booking from the itinerary (ITN-27)' })
  @ApiOkResponse({
    description: 'Returns the full itinerary. The booking itself is not changed.',
  })
  @ApiNotFoundResponse({
    description: `${NOT_FOUND} Also returned for an unknown or malformed link id.`,
  })
  unlinkBooking(
    @Param('id') id: string,
    @Param('linkId') linkId: string,
    @CurrentUser() current: AuthenticatedUser,
  ): Promise<OwnerItineraryDetail> {
    return this.itinerariesService.unlinkBooking(current.id, id, linkId);
  }

  @Post(':id/days/:dayId/activities')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Add an activity to a day (ITN-10)' })
  @ApiCreatedResponse({
    description:
      'Returns the full itinerary. The activity is { id, title (its name), description, attractionId, startTime, cost, images }; its cost also counts in the city group\'s budgetSubtotals.',
  })
  @ApiBadRequestResponse({
    description:
      'VALIDATION_FAILED: details.title (missing, blank or over 100 characters), details.description (over 2000 characters), details.startTime (not HH:mm), cost not { amountMinor: whole number from 0 to 1000000000000, currency: a supported 3-letter code (details["cost.currency"]) }, or details.activities (the day already has 30 activities).',
  })
  @ApiNotFoundResponse({ description: `${NOT_FOUND} Also returned for an unknown or malformed day id.` })
  addActivity(
    @Param('id') id: string,
    @Param('dayId') dayId: string,
    @Body() dto: CreateActivityDto,
    @CurrentUser() current: AuthenticatedUser,
  ): Promise<ItineraryDetail> {
    return this.itinerariesService.addActivity(current.id, id, dayId, dto);
  }

  @Post(':id/days/:dayId/budgets')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({
    summary: 'Add a budget entry to a day (ITN-14)',
    description:
      'Food, accommodation, in-city transport or activities, in a supported currency. The entry counts in the city group\'s budgetSubtotals and in GET /api/itineraries/:id/budget-summary, by category and by day.',
  })
  @ApiCreatedResponse({
    description:
      'Returns the full itinerary. The entry is { id, category, description, amountMinor, currency } in days[].budgetEntries.',
  })
  @ApiBadRequestResponse({
    description:
      'VALIDATION_FAILED: details.category (not FOOD, ACCOMMODATION, LOCAL_TRANSPORT or ACTIVITY), details.amountMinor (not a whole number from 0 to 1000000000000), details.currency (not a supported 3-letter code), details.description (over 500 characters), or details.budgetEntries (the day already has 30 entries).',
  })
  @ApiNotFoundResponse({ description: `${NOT_FOUND} Also returned for an unknown or malformed day id.` })
  addBudgetEntry(
    @Param('id') id: string,
    @Param('dayId') dayId: string,
    @Body() dto: CreateBudgetEntryDto,
    @CurrentUser() current: AuthenticatedUser,
  ): Promise<ItineraryDetail> {
    return this.itinerariesService.addBudgetEntry(current.id, id, dayId, dto);
  }

  // Declared before ':id/days/:dayId' so that "reorder" is not taken as a day id.
  @Patch(':id/days/reorder')
  @ApiOperation({
    summary: 'Move days to new positions (ITN-08)',
    description:
      'Send every day id once, in the new order; to move one day, send the list with that day in its new place. Days are renumbered, re-dated and regrouped.',
  })
  @ApiOkResponse({
    description: 'Returns the full itinerary, as GET /api/itineraries/:id does, in the new order.',
  })
  @ApiBadRequestResponse({
    description:
      "VALIDATION_FAILED: details.dayIds when the list is missing, empty, longer than 60, contains a malformed or repeated id, or is not exactly the itinerary's current days (for example a day was added or deleted in the meantime).",
  })
  @ApiNotFoundResponse({ description: NOT_FOUND })
  reorderDays(
    @Param('id') id: string,
    @Body() dto: ReorderItineraryDaysDto,
    @CurrentUser() current: AuthenticatedUser,
  ): Promise<ItineraryDetail> {
    return this.itinerariesService.reorderDays(current.id, id, dto);
  }

  @Patch(':id/days/:dayId')
  @ApiOperation({
    summary: "Edit a day's city or notes (ITN-05)",
    description:
      'Moving the last day out of a city also removes the transport costs to or from that city.',
  })
  @ApiOkResponse({
    description: 'Returns the full itinerary. Only the fields sent change; empty notes clear them.',
  })
  @ApiBadRequestResponse({
    description:
      "VALIDATION_FAILED: no field sent (details.body), details.cityId (blank, unknown, or not in one of the itinerary's countries) or details.notes (over 2000 characters).",
  })
  @ApiNotFoundResponse({
    description: `${NOT_FOUND} Also returned for an unknown or malformed day id.`,
  })
  updateDay(
    @Param('id') id: string,
    @Param('dayId') dayId: string,
    @Body() dto: UpdateItineraryDayDto,
    @CurrentUser() current: AuthenticatedUser,
  ): Promise<ItineraryDetail> {
    if (dto.cityId === undefined && dto.notes === undefined) {
      throw new BadRequestException({
        statusCode: HttpStatus.BAD_REQUEST,
        code: 'VALIDATION_FAILED',
        message: 'Validation failed',
        details: { body: ['Provide cityId or notes'] },
      });
    }
    return this.itinerariesService.updateDay(current.id, id, dayId, dto);
  }

  @Delete(':id/days/:dayId')
  @ApiOperation({
    summary: 'Delete a day (ITN-07)',
    description:
      'Permanent; the frontend asks the user to confirm first. The remaining days are renumbered and re-dated, and the day\'s activities (with their image files) and budget entries go with it. Transport costs taken on that day, or to or from a city that no longer has any day, are removed too. Linked bookings stay linked and follow the new dates: one whose date no longer falls on a day shows dayId null and stops counting.',
  })
  @ApiOkResponse({
    description: 'Returns the full itinerary, as GET /api/itineraries/:id does, with the remaining days renumbered.',
  })
  @ApiNotFoundResponse({
    description: `${NOT_FOUND} Also returned for an unknown or malformed day id.`,
  })
  removeDay(
    @Param('id') id: string,
    @Param('dayId') dayId: string,
    @CurrentUser() current: AuthenticatedUser,
  ): Promise<ItineraryDetail> {
    return this.itinerariesService.removeDay(current.id, id, dayId);
  }
}
