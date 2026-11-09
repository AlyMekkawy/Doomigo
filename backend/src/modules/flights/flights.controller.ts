import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBody,
  ApiConflictResponse,
  ApiCookieAuth,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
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
import { CreateCabinDto } from './dto/create-cabin.dto';
import { CreateFlightDto } from './dto/create-flight.dto';
import { FlightResponseDto } from './dto/flight-response.dto';
import { UpdateCabinDto } from './dto/update-cabin.dto';
import { UpdateFlightDto } from './dto/update-flight.dto';
import { FlightsService } from './flights.service';
import { FlightDocument } from './schemas/flight.schema';

@ApiTags('flights')
@Controller('flights')
export class FlightsController {
  constructor(private readonly flightsService: FlightsService) {}

  @Post()
  @ApiCookieAuth(ACCESS_COOKIE_NAME)
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.AIRLINE_MODERATOR, Role.ADMIN)
  @ApiOperation({ summary: 'Create a new flight schedule (FLT-03, FLT-30)' })
  @ApiCreatedResponse({
    description: 'Flight created successfully with SCHEDULED status',
    type: FlightResponseDto,
  })
  @ApiConflictResponse({
    description: 'FLIGHT_NUMBER_EXISTS: same flight number on departure date',
  })
  @ApiForbiddenResponse({
    description:
      'FORBIDDEN: caller is not authorized or not assigned to the airline',
  })
  @ApiUnauthorizedResponse({ description: 'No valid active session' })
  @ApiBadRequestResponse({
    description: 'VALIDATION_FAILED: invalid times, airports, or past departure',
  })
  create(
    @Body() dto: CreateFlightDto,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<FlightDocument> {
    return this.flightsService.createFlight(dto, user.id, user.role);
  }

  @Get(':id')
  @ApiOperation({
    summary:
      'Get flight details with lazy DEPARTED status synchronization (FLT-03, FLT-30)',
  })
  @ApiParam({ name: 'id', description: 'Flight ObjectId' })
  @ApiOkResponse({
    description: 'Flight details with cabins and fares',
    type: FlightResponseDto,
  })
  @ApiNotFoundResponse({ description: 'NOT_FOUND: Flight not found' })
  findOne(@Param('id') id: string): Promise<FlightDocument> {
    return this.flightsService.findFlightById(id);
  }

  @Post(':id/cabins')
  @ApiCookieAuth(ACCESS_COOKIE_NAME)
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.AIRLINE_MODERATOR, Role.ADMIN)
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
      'CABIN_CLASS_EXISTS: cabin class already configured, or flight is DEPARTED',
  })
  @ApiForbiddenResponse({
    description: 'FORBIDDEN: moderator does not own this flight',
  })
  @ApiNotFoundResponse({ description: 'NOT_FOUND: Flight not found' })
  @ApiBadRequestResponse({
    description: 'VALIDATION_FAILED: invalid cabin values',
  })
  addCabin(
    @Param('id') id: string,
    @Body() dto: CreateCabinDto,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<FlightDocument> {
    return this.flightsService.addCabin(id, dto, user.id, user.role);
  }

  @Patch(':id/cabins/:cabinId')
  @ApiCookieAuth(ACCESS_COOKIE_NAME)
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.AIRLINE_MODERATOR, Role.ADMIN)
  @ApiOperation({
    summary:
      'Edit cabin capacity or pricing with concurrency-safe inventory guards (FLT-04, FLT-05)',
  })
  @ApiParam({ name: 'id', description: 'Flight ObjectId' })
  @ApiParam({ name: 'cabinId', description: 'Cabin ObjectId' })
  @ApiOkResponse({
    description: 'Cabin inventory updated successfully',
    type: FlightResponseDto,
  })
  @ApiConflictResponse({
    description:
      'INSUFFICIENT_INVENTORY: capacity reduced below active bookings, or flight departed',
  })
  @ApiForbiddenResponse({
    description: 'FORBIDDEN: moderator does not own this flight',
  })
  @ApiNotFoundResponse({ description: 'NOT_FOUND: Flight or cabin not found' })
  @ApiBadRequestResponse({ description: 'VALIDATION_FAILED' })
  updateCabin(
    @Param('id') id: string,
    @Param('cabinId') cabinId: string,
    @Body() dto: UpdateCabinDto,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<FlightDocument> {
    return this.flightsService.updateCabin(
      id,
      cabinId,
      dto,
      user.id,
      user.role,
    );
  }

  @Patch(':id')
  @ApiCookieAuth(ACCESS_COOKIE_NAME)
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.AIRLINE_MODERATOR, Role.ADMIN)
  @ApiBody({ type: UpdateFlightDto })
  @ApiOperation({
    summary:
      'Edit flight schedule, flight number, airports, or cabins (FLT-05, FLT-30)',
  })
  @ApiParam({ name: 'id', description: 'Flight ObjectId' })
  @ApiOkResponse({
    description: 'Flight updated successfully',
    type: FlightResponseDto,
  })
  @ApiConflictResponse({
    description:
      'FLIGHT_HAS_BOOKINGS (airport change with bookings), FLIGHT_NUMBER_EXISTS, or departed',
  })
  @ApiForbiddenResponse({
    description: 'FORBIDDEN: moderator does not own this flight',
  })
  @ApiNotFoundResponse({ description: 'NOT_FOUND: Flight not found' })
  @ApiBadRequestResponse({ description: 'VALIDATION_FAILED' })
  updateFlight(
    @Param('id') id: string,
    @Body() dto: UpdateFlightDto,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<FlightDocument> {
    return this.flightsService.updateFlight(id, dto, user.id, user.role);
  }
}
