import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  HttpStatus,
  Param,
  Patch,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiCookieAuth,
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
import { UpdateActivityDto } from './dto/update-activity.dto';
import { ItinerariesService } from './itineraries.service';
import type { ItineraryDetail } from './itineraries.service';

const NOT_FOUND =
  'NOT_FOUND: unknown or malformed activity id, or the activity is in another user\'s itinerary.';

// ITN-10: activities are addressed by their own id (/api/activities/:id), as in the
// API catalog; they stay inside their itinerary, owned by ItinerariesService.
@ApiTags('itineraries')
@ApiCookieAuth(ACCESS_COOKIE_NAME)
@ApiUnauthorizedResponse({ description: 'UNAUTHENTICATED or SESSION_EXPIRED: no valid session.' })
@UseGuards(JwtAuthGuard)
@Controller('activities')
export class ActivitiesController {
  constructor(private readonly itinerariesService: ItinerariesService) {}

  @Patch(':id')
  @ApiOperation({ summary: 'Edit an activity (ITN-10)' })
  @ApiOkResponse({
    description:
      'Returns the full itinerary. Only the fields sent change; null clears description, startTime or cost (an empty description also clears it).',
  })
  @ApiBadRequestResponse({
    description:
      'VALIDATION_FAILED: no field sent (details.body), a blank title, startTime not HH:mm, or an invalid cost.',
  })
  @ApiNotFoundResponse({ description: NOT_FOUND })
  update(
    @Param('id') id: string,
    @Body() dto: UpdateActivityDto,
    @CurrentUser() current: AuthenticatedUser,
  ): Promise<ItineraryDetail> {
    if (
      dto.title === undefined &&
      dto.description === undefined &&
      dto.startTime === undefined &&
      dto.cost === undefined
    ) {
      throw new BadRequestException({
        statusCode: HttpStatus.BAD_REQUEST,
        code: 'VALIDATION_FAILED',
        message: 'Validation failed',
        details: { body: ['Provide at least one of title, description, startTime or cost'] },
      });
    }
    return this.itinerariesService.updateActivity(current.id, id, dto);
  }

  @Delete(':id')
  @ApiOperation({
    summary: 'Delete an activity (ITN-10)',
    description: 'Permanent; the frontend asks the user to confirm first.',
  })
  @ApiOkResponse({ description: 'Returns the full itinerary without the activity.' })
  @ApiNotFoundResponse({ description: NOT_FOUND })
  remove(
    @Param('id') id: string,
    @CurrentUser() current: AuthenticatedUser,
  ): Promise<ItineraryDetail> {
    return this.itinerariesService.removeActivity(current.id, id);
  }
}
