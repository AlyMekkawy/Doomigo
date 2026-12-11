import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiCookieAuth,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
  ApiForbiddenResponse,
} from '@nestjs/swagger';

import { ACCESS_COOKIE_NAME } from '../../config/business.constants';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { Role } from '../../common/enums/shared.enums';
import { Roles } from '../auth/decorators/roles.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import type { AuthenticatedUser } from '../auth/guards/jwt-auth.guard';
import { UpdateTransportCostDto } from './dto/update-transport-cost.dto';
import { ItinerariesService } from './itineraries.service';
import type { ItineraryDetail } from './itineraries.service';

const NOT_FOUND =
  'NOT_FOUND: unknown or malformed id, or the transport cost belongs to another user.';

// ITN-16: transport costs are addressed by their own id; the owner is checked in the query.
@ApiTags('itineraries')
@ApiCookieAuth(ACCESS_COOKIE_NAME)
@ApiUnauthorizedResponse({ description: 'UNAUTHENTICATED or SESSION_EXPIRED: no valid session.' })
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.TRAVELER)
@ApiForbiddenResponse({ description: 'FORBIDDEN: not a traveler account (only travelers plan itineraries; ACC-04).' })
@Controller('transport-costs')
export class TransportCostsController {
  constructor(private readonly itinerariesService: ItinerariesService) {}

  @Patch(':id')
  @ApiOperation({ summary: 'Edit a transport cost (ITN-16)' })
  @ApiOkResponse({
    description: 'Returns the full itinerary. Only the fields sent change; an empty description clears it.',
  })
  @ApiBadRequestResponse({
    description:
      'VALIDATION_FAILED: no field sent (details.body), or the merged cost breaks the same rules as creation (fields cannot be null; mode cannot be cleared), or details.dayId when the days changed meanwhile.',
  })
  @ApiNotFoundResponse({ description: NOT_FOUND })
  update(
    @Param('id') id: string,
    @Body() dto: UpdateTransportCostDto,
    @CurrentUser() current: AuthenticatedUser,
  ): Promise<ItineraryDetail> {
    if (Object.values(dto).every((value) => value === undefined)) {
      throw new BadRequestException({
        statusCode: HttpStatus.BAD_REQUEST,
        code: 'VALIDATION_FAILED',
        message: 'Validation failed',
        details: { body: ['Provide at least one field to change'] },
      });
    }
    return this.itinerariesService.updateTransportCost(current.id, id, dto);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Delete a transport cost (ITN-16)' })
  @ApiNoContentResponse({ description: 'Deleted.' })
  @ApiNotFoundResponse({ description: NOT_FOUND })
  remove(
    @Param('id') id: string,
    @CurrentUser() current: AuthenticatedUser,
  ): Promise<void> {
    return this.itinerariesService.removeTransportCost(current.id, id);
  }
}
