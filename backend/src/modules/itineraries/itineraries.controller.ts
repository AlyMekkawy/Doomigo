import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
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

import { ACCESS_COOKIE_NAME } from '../../config/business.constants';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import type { AuthenticatedUser } from '../auth/guards/jwt-auth.guard';
import { CreateItineraryDto } from './dto/create-itinerary.dto';
import { UpdateItineraryDto } from './dto/update-itinerary.dto';
import { ItinerariesService } from './itineraries.service';
import type { ItineraryResponse } from './itineraries.service';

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
