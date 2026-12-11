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
  ApiParam,
  ApiPayloadTooLargeResponse,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import type { Request } from 'express';

import { Role } from '../../common/enums/shared.enums';
import { ImageFilesInterceptor } from '../../common/media/image-file.interceptor';
import { ACCESS_COOKIE_NAME } from '../../config/business.constants';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { Roles } from '../auth/decorators/roles.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import type { AuthenticatedUser } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { AirlineResponseDto } from './dto/airline-response.dto';
import {
  CreateAirlineDto,
  CreateAirlineRequestBody,
} from './dto/create-airline.dto';
import {
  UpdateAirlineDto,
  UpdateAirlineRequestBody,
} from './dto/update-airline.dto';
import { FlightPageDto } from './dto/flight-response.dto';
import { ListAirlineFlightsQueryDto } from './dto/list-airline-flights-query.dto';
import { UpdateBaggagePolicyDto } from './dto/update-baggage-policy.dto';
import { UpdateCancellationPolicyDto } from './dto/update-cancellation-policy.dto';
import { FlightsService, LOGO_FIELD } from './flights.service';
import type {
  AirlineResponse,
  BaggagePolicyResponse,
  CancellationPolicyResponse,
  FlightResponse,
} from './flights.service';
import type { Paginated } from '../../common/dto/pagination-query.dto';

const LOGO_ERRORS = `VALIDATION_FAILED: invalid field, unknown field, or a logo that is not a JPG/PNG image (details.${LOGO_FIELD}).`;

@ApiTags('airlines')
@Controller('airlines')
export class AirlinesController {
  constructor(private readonly flightsService: FlightsService) {}

  @Get(':id/flights')
  @ApiCookieAuth(ACCESS_COOKIE_NAME)
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.AIRLINE_MODERATOR, Role.ADMIN)
  @ApiOperation({
    summary:
      "An airline's own flights for its console, optionally one status (FLT-03, FLT-30)",
    description:
      'Every flight of the airline (any status unless status is given), with times in each airport’s local time zone (GEN-06). A Scheduled flight past its departure time is listed and shown as DEPARTED. With status=SCHEDULED: soonest departure first; otherwise (no status, CANCELLED or DEPARTED): latest departure first. Airline moderators may list only their assigned airline; admins any (a deactivated airline included).',
  })
  @ApiParam({ name: 'id', description: 'Airline ObjectId' })
  @ApiOkResponse({
    description:
      'One page (page from 1, limit 10 by default and at most 100, GEN-05): { items: FlightResponse[], page, limit, total }.',
    type: FlightPageDto,
  })
  @ApiBadRequestResponse({
    description:
      'VALIDATION_FAILED: unknown status, invalid page or limit, or an unknown parameter.',
  })
  @ApiUnauthorizedResponse({
    description: 'UNAUTHENTICATED or SESSION_EXPIRED: no valid active session.',
  })
  @ApiForbiddenResponse({
    description:
      'FORBIDDEN: not an airline moderator or admin, a moderator not assigned to an airline, or another airline’s moderator.',
  })
  @ApiNotFoundResponse({ description: 'NOT_FOUND: Airline not found' })
  listFlights(
    @Param('id') id: string,
    @Query() query: ListAirlineFlightsQueryDto,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<Paginated<FlightResponse>> {
    return this.flightsService.listAirlineFlights(id, query, user);
  }

  @Post()
  @ApiCookieAuth(ACCESS_COOKIE_NAME)
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.ADMIN)
  @UseInterceptors(ImageFilesInterceptor(LOGO_FIELD, 1))
  @ApiConsumes('multipart/form-data', 'application/json')
  @ApiBody({ type: CreateAirlineRequestBody })
  @ApiOperation({ summary: 'Create an airline profile (FLT-01)' })
  @ApiCreatedResponse({
    description:
      'Returns { id, name, code, description, logo: { id, url, mimeType, sizeBytes, uploadedAt } | null, createdAt, updatedAt }. The code is stored uppercase.',
    type: AirlineResponseDto,
  })
  @ApiBadRequestResponse({ description: LOGO_ERRORS })
  @ApiUnauthorizedResponse({
    description: 'UNAUTHENTICATED or SESSION_EXPIRED: no valid active session.',
  })
  @ApiForbiddenResponse({ description: 'FORBIDDEN: caller is not an admin.' })
  @ApiConflictResponse({
    description: 'AIRLINE_CODE_TAKEN: another airline already uses the code.',
  })
  @ApiPayloadTooLargeResponse({
    description: 'FILE_TOO_LARGE: the logo is over 5 MB.',
  })
  create(
    @Body() dto: CreateAirlineDto,
    @CurrentUser() admin: AuthenticatedUser,
    @Req() req: Request,
    @UploadedFiles() logos?: Express.Multer.File[],
  ): Promise<AirlineResponse> {
    // GEN-07: the admin and the request IP go into the PROVIDER_CREATED audit entry.
    return this.flightsService.createAirline(dto, logos?.[0], {
      id: admin.id,
      ip: req.ip ?? null,
    });
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get an airline profile (FLT-01)' })
  @ApiParam({ name: 'id', description: 'Airline id' })
  @ApiOkResponse({
    type: AirlineResponseDto,
    description:
      'Returns the airline profile (FLT-01): the AirlineResponseDto schema below.',
  })
  @ApiNotFoundResponse({
    description: 'NOT_FOUND: unknown, malformed or inactive airline.',
  })
  findOne(@Param('id') id: string): Promise<AirlineResponse> {
    return this.flightsService.findAirlineById(id);
  }

  @Patch(':id')
  @ApiCookieAuth(ACCESS_COOKIE_NAME)
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.AIRLINE_MODERATOR)
  @UseInterceptors(ImageFilesInterceptor(LOGO_FIELD, 1))
  @ApiConsumes('multipart/form-data', 'application/json')
  @ApiBody({ type: UpdateAirlineRequestBody })
  @ApiOperation({
    summary:
      "Edit your airline's profile: name, code, description, logo (FLT-01)",
  })
  @ApiParam({ name: 'id', description: 'Airline id' })
  @ApiOkResponse({
    description:
      'Returns the updated profile (same shape as create). A new logo replaces the old one.',
    type: AirlineResponseDto,
  })
  @ApiBadRequestResponse({
    description: `${LOGO_ERRORS} Also when nothing to change is sent.`,
  })
  @ApiUnauthorizedResponse({
    description: 'UNAUTHENTICATED or SESSION_EXPIRED: no valid active session.',
  })
  @ApiForbiddenResponse({
    description:
      'FORBIDDEN: caller is not an airline moderator, or not the moderator of this airline.',
  })
  @ApiNotFoundResponse({
    description: 'NOT_FOUND: unknown, malformed or inactive airline.',
  })
  @ApiConflictResponse({
    description:
      "AIRLINE_CODE_TAKEN: another airline already uses the code. AIRLINE_LOGO_CHANGED: the airline's logo was replaced by a parallel request; nothing was saved, try again.",
  })
  @ApiPayloadTooLargeResponse({
    description: 'FILE_TOO_LARGE: the logo is over 5 MB.',
  })
  update(
    @Param('id') id: string,
    @Body() dto: UpdateAirlineDto,
    @CurrentUser() user: AuthenticatedUser,
    @UploadedFiles() logos?: Express.Multer.File[],
  ): Promise<AirlineResponse> {
    return this.flightsService.updateAirline(id, user.id, dto, logos?.[0]);
  }

  @Put(':id/baggage-policy')
  @ApiCookieAuth(ACCESS_COOKIE_NAME)
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.AIRLINE_MODERATOR)
  @ApiOperation({
    summary:
      "Set your airline's extra-bag price and maximum extra bags per passenger (FLT-08)",
    description:
      "Replaces the policy and increments its version. Each extra bag's weight limit is the cabin's free-bag maximum weight (FLT-04).",
  })
  @ApiParam({ name: 'id', description: 'Airline id' })
  @ApiOkResponse({
    description:
      'Returns { version, updatedAt, extraBagPriceMinor, maxExtraBagsPerPassenger }.',
  })
  @ApiBadRequestResponse({
    description:
      'VALIDATION_FAILED: extraBagPriceMinor not a whole number from 1 to MAX_AMOUNT_MINOR (1000000000000), maxExtraBagsPerPassenger not a whole number from 0 to 10, a missing or unknown field.',
  })
  @ApiUnauthorizedResponse({
    description: 'UNAUTHENTICATED or SESSION_EXPIRED: no valid active session.',
  })
  @ApiForbiddenResponse({
    description:
      'FORBIDDEN: caller is not an airline moderator, or not the moderator of this airline.',
  })
  @ApiNotFoundResponse({
    description: 'NOT_FOUND: unknown, malformed or inactive airline.',
  })
  setBaggagePolicy(
    @Param('id') id: string,
    @Body() dto: UpdateBaggagePolicyDto,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<BaggagePolicyResponse> {
    return this.flightsService.setBaggagePolicy(id, user.id, dto);
  }

  @Get(':id/baggage-policy')
  @ApiOperation({
    summary:
      "An airline's extra-bag policy (FLT-08); an empty body when none is set",
  })
  @ApiParam({ name: 'id', description: 'Airline id' })
  @ApiOkResponse({
    description:
      'Returns { version, updatedAt, extraBagPriceMinor, maxExtraBagsPerPassenger }. An empty body (200) means the airline has not set a policy, so it allows no extra bags (FLT-19).',
  })
  @ApiNotFoundResponse({
    description: 'NOT_FOUND: unknown, malformed or inactive airline.',
  })
  getBaggagePolicy(
    @Param('id') id: string,
  ): Promise<BaggagePolicyResponse | null> {
    return this.flightsService.getBaggagePolicy(id);
  }

  @Put(':id/cancellation-policy')
  @ApiCookieAuth(ACCESS_COOKIE_NAME)
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.AIRLINE_MODERATOR)
  @ApiOperation({
    summary: "Set your airline's cancellation tiers (FLT-09)",
    description:
      'Replaces the whole policy and increments its version. At most 20 tiers; each has a unique whole number of days before departure (0-3650) and a whole refund percentage (0-100). A cancellation refunds the percentage of the tier with the highest threshold not above the days remaining; if none applies, nothing is refunded. An empty list means no refunds. New bookings keep the policy they were made under.',
  })
  @ApiParam({ name: 'id', description: 'Airline id' })
  @ApiOkResponse({
    description:
      'Returns { version, updatedAt, cancellationTiers: [{ daysBeforeDeparture, refundPercent }] } sorted by days, highest first.',
  })
  @ApiBadRequestResponse({
    description:
      'VALIDATION_FAILED: cancellationTiers missing or not a list, a daysBeforeDeparture that is not a whole number from 0 to 3650 or repeats, a refundPercent that is not a whole number from 0 to 100, more than 20 tiers, or an unknown field.',
  })
  @ApiUnauthorizedResponse({
    description: 'UNAUTHENTICATED or SESSION_EXPIRED: no valid active session.',
  })
  @ApiForbiddenResponse({
    description:
      'FORBIDDEN: caller is not an airline moderator, or not the moderator of this airline.',
  })
  @ApiNotFoundResponse({
    description: 'NOT_FOUND: unknown, malformed or inactive airline.',
  })
  setCancellationPolicy(
    @Param('id') id: string,
    @Body() dto: UpdateCancellationPolicyDto,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<CancellationPolicyResponse> {
    return this.flightsService.setCancellationPolicy(id, user.id, dto);
  }

  @Get(':id/cancellation-policy')
  @ApiOperation({
    summary:
      "An airline's cancellation tiers (FLT-09); an empty body when none is set",
  })
  @ApiParam({ name: 'id', description: 'Airline id' })
  @ApiOkResponse({
    description:
      'Returns { version, updatedAt, cancellationTiers: [{ daysBeforeDeparture, refundPercent }] }. An empty body (200) means the airline has not set tiers, so its bookings are non-refundable.',
  })
  @ApiNotFoundResponse({
    description: 'NOT_FOUND: unknown, malformed or inactive airline.',
  })
  getCancellationPolicy(
    @Param('id') id: string,
  ): Promise<CancellationPolicyResponse | null> {
    return this.flightsService.getCancellationPolicy(id);
  }
}
