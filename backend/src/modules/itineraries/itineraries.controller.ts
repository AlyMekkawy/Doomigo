import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiCookieAuth,
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';

import { PaginationQueryDto } from '../../common/dto/pagination-query.dto';
import type { Paginated } from '../../common/dto/pagination-query.dto';
import { ACCESS_COOKIE_NAME } from '../../config/business.constants';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import type { AuthenticatedUser } from '../auth/guards/jwt-auth.guard';
import { CreateItineraryDto } from './dto/create-itinerary.dto';
import { UpdateItineraryDto } from './dto/update-itinerary.dto';
import { ItinerariesService } from './itineraries.service';
import type {
  ItineraryDetail,
  ItineraryResponse,
  ItinerarySummary,
} from './itineraries.service';

const ITINERARY_SHAPE =
  '{ id, title, countryIds, startDate, visibility, createdAt, updatedAt }';
const NOT_FOUND =
  "NOT_FOUND: unknown or malformed id, or the itinerary belongs to another user.";

@ApiTags('itineraries')
@ApiCookieAuth(ACCESS_COOKIE_NAME)
@ApiUnauthorizedResponse({ description: 'UNAUTHENTICATED or SESSION_EXPIRED: no valid session.' })
@UseGuards(JwtAuthGuard)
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
      'VALIDATION_FAILED: details names the invalid field: title (required, at most 100 characters), countryIds (at least one code from the reference list) or startDate (YYYY-MM-DD). Other fields are rejected.',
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
    description: 'VALIDATION_FAILED: page must be at least 1; limit between 1 and 100.',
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
      'Returns the full itinerary: { id, title, description, countryIds, startDate, visibility, publishedAt, displayCurrency, days, cityGroups, transportCosts, clonedFrom, createdAt, updatedAt }. Each day has a computed dayNumber and date plus its activities and budgetEntries; cityGroups lists runs of consecutive days in the same city as { cityId, fromDay, toDay }.',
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

  @Patch(':id')
  @ApiOperation({ summary: 'Edit the title, countries or start date (ITN-01)' })
  @ApiOkResponse({ description: `Returns ${ITINERARY_SHAPE}. Only the fields sent change.` })
  @ApiBadRequestResponse({
    description:
      'VALIDATION_FAILED: no field sent (details.body), or a field breaks the same rules as creation.',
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
      dto.startDate === undefined
    ) {
      throw new BadRequestException({
        statusCode: HttpStatus.BAD_REQUEST,
        code: 'VALIDATION_FAILED',
        message: 'Validation failed',
        details: { body: ['Provide at least one of title, countryIds or startDate'] },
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
}
