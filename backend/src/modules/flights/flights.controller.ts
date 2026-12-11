import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBody,
  ApiConflictResponse,
  ApiCookieAuth,
  ApiCreatedResponse,
  ApiExtraModels,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
  ApiUnauthorizedResponse,
  getSchemaPath,
} from '@nestjs/swagger';

import type { Paginated } from '../../common/dto/pagination-query.dto';
import { Role } from '../../common/enums/shared.enums';
import { ACCESS_COOKIE_NAME } from '../../config/business.constants';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { Roles } from '../auth/decorators/roles.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import type { AuthenticatedUser } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { CreateCabinDto } from './dto/create-cabin.dto';
import { CreateFlightDto } from './dto/create-flight.dto';
import {
  FlightDetailsResponseDto,
  FlightResponseDto,
  FlightSearchPageDto,
  RoundTripFlightSearchDto,
} from './dto/flight-response.dto';
import { SearchFlightsQueryDto } from './dto/search-flights-query.dto';
import { UpdateCabinDto } from './dto/update-cabin.dto';
import { UpdateFlightDto } from './dto/update-flight.dto';
import { FlightsService } from './flights.service';
import type {
  FlightDetails,
  FlightResponse,
  FlightSearchResult,
  RoundTripFlightSearchResult,
} from './flights.service';

@ApiTags('flights')
@Controller('flights')
export class FlightsController {
  constructor(private readonly flightsService: FlightsService) {}

  @Post()
  @ApiCookieAuth(ACCESS_COOKIE_NAME)
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.AIRLINE_MODERATOR)
  @ApiOperation({ summary: 'Create a new flight schedule (FLT-03, FLT-30)' })
  @ApiCreatedResponse({
    description: 'Flight created successfully with SCHEDULED status',
    type: FlightResponseDto,
  })
  @ApiConflictResponse({
    description:
      'FLIGHT_NUMBER_TAKEN: the airline already flies this number on that local departure date',
  })
  @ApiForbiddenResponse({
    description:
      'FORBIDDEN: caller is not an airline moderator, or is not assigned to an airline',
  })
  @ApiUnauthorizedResponse({
    description: 'UNAUTHENTICATED or SESSION_EXPIRED: no valid active session.',
  })
  @ApiBadRequestResponse({
    description:
      'VALIDATION_FAILED: a missing or malformed field (flightNumber 2-8 letters or digits, airports 3-letter IATA codes, local times YYYY-MM-DDTHH:mm), an unknown field, an airport not in the list, identical airports, a local time that does not exist in the airport time zone, a past departure, or an arrival not after departure',
  })
  @ApiNotFoundResponse({
    description: "NOT_FOUND: the moderator's airline is deactivated",
  })
  create(
    @Body() dto: CreateFlightDto,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<FlightResponse> {
    return this.flightsService.createFlight(dto, user.id);
  }

  // Declared before GET :id so "search" is never read as a flight id.
  @Get('search')
  @ApiExtraModels(FlightSearchPageDto, RoundTripFlightSearchDto)
  @ApiOperation({
    summary:
      'Search one-way or round-trip flights by route, local dates and passengers; filter by cabin class and price, and sort (FLT-11, FLT-12, FLT-15)',
    description:
      'Public (guests and registered users). Lists Scheduled flights of active airlines from the ' +
      'departure airport to the arrival airport that depart on departureDate, a local date at ' +
      'the departure airport, and still have a cabin whose available seats (total - booked - ' +
      'held) cover the passengers. Adults and children take a seat; infants sit on a lap. Each ' +
      'result lists only the cabins with enough seats; the user selects a flight and a cabin and ' +
      'continues with the passenger details and summary (POST /api/flight-bookings/summary, ' +
      'FLT-19/21) and then POST /api/flight-bookings (FLT-22). FLT-15: minPriceMinor / ' +
      'maxPriceMinor are an optional inclusive range on the per-person cabin fare (priceMinor); ' +
      'with a range, a flight needs a cabin with enough seats inside it, only those cabins are ' +
      'listed, and every other criterion still applies. sortBy is DEPARTURE_TIME (default), ' +
      'DURATION (arrival minus departure, in UTC) or PRICE (lowest listed per-person fare); ' +
      'sortOrder is ASC (default) or DESC. Ties are ordered by departure time. FLT-12(c): ' +
      'cabinClass (ECONOMY, PREMIUM_ECONOMY, BUSINESS or FIRST) is optional; with it, a flight ' +
      'needs a cabin of that class with enough seats (and a fare in the price range, if one is ' +
      'given), and only that cabin is listed. FLT-12(a): returnDate is optional; with it, the ' +
      'search is a round trip and returns { outbound, return }, two pages searched with the same ' +
      'criteria: outbound flights on departureDate, and return flights from the arrival airport ' +
      'back to the departure airport on returnDate (the local date at the arrival airport). ' +
      'Book one of each as one ROUND_TRIP booking (POST /api/flight-bookings), which checks that ' +
      'the return departs after the outbound arrives. Passenger types (FLT-12(b)): adults (12+) ' +
      'and children (2-11) pay the cabin fare and take a seat; infants (under 2) pay 10% of it ' +
      '(fares.infantMinor) and take no seat; at least one adult and no more infants than adults.',
  })
  @ApiOkResponse({
    description:
      'One-way (no returnDate): a page of matching flights. Round trip (returnDate): ' +
      '{ outbound, return }, one page each. An empty items list (total 0) means no flights found.',
    schema: {
      oneOf: [
        { $ref: getSchemaPath(FlightSearchPageDto) },
        { $ref: getSchemaPath(RoundTripFlightSearchDto) },
      ],
    },
  })
  @ApiBadRequestResponse({
    description:
      'VALIDATION_FAILED: a missing or malformed field, an impossible date, an airport not in ' +
      'the list, identical airports, no adult, more infants than adults, too many passengers, ' +
      'a price bound that is not a whole number from 0 to MAX_AMOUNT_MINOR, minPriceMinor ' +
      'greater than maxPriceMinor (reported on maxPriceMinor), an unknown sortBy / sortOrder, ' +
      'an unknown cabinClass, a returnDate that is not a real date or is before departureDate, ' +
      'a page or limit out of range (limit at most 100), or an unknown parameter',
  })
  search(
    @Query() query: SearchFlightsQueryDto,
  ): Promise<Paginated<FlightSearchResult> | RoundTripFlightSearchResult> {
    return this.flightsService.searchFlights(query);
  }

  @Get(':id')
  @ApiOperation({
    summary: 'Flight details page (FLT-17; FLT-03, FLT-04, FLT-30, GEN-06)',
    description:
      "Public. The airline, flight number, both airports with their names, departure and arrival in each airport's local time (with zone and UTC offset), the duration, every cabin category with its price, seats remaining (seatsAvailable) and free baggage, and the airline's current cancellation policy. Any status: a Cancelled or Departed flight still opens and shows its status.",
  })
  @ApiParam({ name: 'id', description: 'Flight ObjectId' })
  @ApiOkResponse({
    type: FlightDetailsResponseDto,
    description:
      'Returns the flight details (FLT-17): airline, flight number, airports, local departure and arrival times, duration, each cabin with price, seats remaining and baggage allowance, and the airline cancellation policy (see the schema below).',
  })
  @ApiNotFoundResponse({
    description:
      'NOT_FOUND: unknown or malformed id, or the airline is deactivated (ACC-15).',
  })
  findOne(@Param('id') id: string): Promise<FlightDetails> {
    return this.flightsService.getFlight(id);
  }

  @Post(':id/cabins')
  @ApiCookieAuth(ACCESS_COOKIE_NAME)
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.AIRLINE_MODERATOR)
  @ApiOperation({
    summary: 'Add a cabin category to an existing flight (FLT-04)',
  })
  @ApiParam({ name: 'id', description: 'Flight ObjectId' })
  @ApiCreatedResponse({
    description: 'Cabin category added to flight inventory',
    type: FlightResponseDto,
  })
  @ApiConflictResponse({
    description:
      'CABIN_CLASS_TAKEN: the flight already has this cabin class; INVALID_STATE_TRANSITION: the flight is not Scheduled or has departed',
  })
  @ApiForbiddenResponse({
    description:
      'FORBIDDEN: caller is not an airline moderator, is not assigned to an airline, or the flight belongs to another airline',
  })
  @ApiUnauthorizedResponse({
    description: 'UNAUTHENTICATED or SESSION_EXPIRED: no valid active session.',
  })
  @ApiNotFoundResponse({ description: 'NOT_FOUND: Flight not found' })
  @ApiBadRequestResponse({
    description:
      'VALIDATION_FAILED: a missing or invalid cabin field (cabinClass, capacity 1-1000, priceMinor 1-MAX_AMOUNT_MINOR, freeBagCount 0-10, maxWeightKgPerBag 0.1-100) or an unknown field',
  })
  addCabin(
    @Param('id') id: string,
    @Body() dto: CreateCabinDto,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<FlightResponse> {
    return this.flightsService.addCabin(id, dto, user.id);
  }

  @Patch(':id/cabins/:cabinId')
  @ApiCookieAuth(ACCESS_COOKIE_NAME)
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.AIRLINE_MODERATOR)
  @ApiOperation({
    summary: 'Edit a cabin price or seat count (FLT-05)',
  })
  @ApiParam({ name: 'id', description: 'Flight ObjectId' })
  @ApiParam({ name: 'cabinId', description: 'Cabin ObjectId' })
  @ApiOkResponse({
    description: 'Cabin inventory updated successfully',
    type: FlightResponseDto,
  })
  @ApiConflictResponse({
    description:
      'INSUFFICIENT_INVENTORY: seat count below seats booked or held; INVALID_STATE_TRANSITION: the flight is not Scheduled or has departed; CONFLICT: the flight changed while the request ran, nothing was saved, try again',
  })
  @ApiForbiddenResponse({
    description:
      'FORBIDDEN: caller is not an airline moderator, is not assigned to an airline, or the flight belongs to another airline',
  })
  @ApiUnauthorizedResponse({
    description: 'UNAUTHENTICATED or SESSION_EXPIRED: no valid active session.',
  })
  @ApiNotFoundResponse({ description: 'NOT_FOUND: Flight or cabin not found' })
  @ApiBadRequestResponse({
    description:
      'VALIDATION_FAILED: neither capacity nor priceMinor sent, capacity not a whole number from 1 to 1000, priceMinor not a whole number from 1 to MAX_AMOUNT_MINOR, or an unknown field',
  })
  updateCabin(
    @Param('id') id: string,
    @Param('cabinId') cabinId: string,
    @Body() dto: UpdateCabinDto,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<FlightResponse> {
    return this.flightsService.updateCabin(id, cabinId, dto, user.id);
  }

  @Patch(':id')
  @ApiCookieAuth(ACCESS_COOKIE_NAME)
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.AIRLINE_MODERATOR)
  @ApiBody({ type: UpdateFlightDto })
  @ApiOperation({
    summary:
      'Edit times, airports (only without bookings), cabin prices and seat counts (FLT-05, FLT-30)',
  })
  @ApiParam({ name: 'id', description: 'Flight ObjectId' })
  @ApiOkResponse({
    description: 'Flight updated successfully',
    type: FlightResponseDto,
  })
  @ApiConflictResponse({
    description:
      'FLIGHT_HAS_BOOKINGS: the airports change while seats are booked or held; FLIGHT_NUMBER_TAKEN: the new local departure date already has this flight number; INSUFFICIENT_INVENTORY: a seat count below the seats booked or held; INVALID_STATE_TRANSITION: the flight is not Scheduled or has departed; CONFLICT: the flight changed while the request ran, nothing was saved, try again',
  })
  @ApiForbiddenResponse({
    description:
      'FORBIDDEN: caller is not an airline moderator, is not assigned to an airline, or the flight belongs to another airline',
  })
  @ApiUnauthorizedResponse({
    description: 'UNAUTHENTICATED or SESSION_EXPIRED: no valid active session.',
  })
  @ApiNotFoundResponse({ description: 'NOT_FOUND: Flight or cabin not found' })
  @ApiBadRequestResponse({
    description:
      'VALIDATION_FAILED: nothing to change, a malformed field, an unknown field, a cabin listed twice or with nothing to change, an invalid capacity or priceMinor, more than 4 cabins, or a new schedule that fails the creation rules (airport not in the list, identical airports, a local time that does not exist, a past departure, an arrival not after departure)',
  })
  updateFlight(
    @Param('id') id: string,
    @Body() dto: UpdateFlightDto,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<FlightResponse> {
    return this.flightsService.updateFlight(id, dto, user.id);
  }
}
