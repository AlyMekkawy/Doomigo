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
  ApiForbiddenResponse,
} from '@nestjs/swagger';

import { ACCESS_COOKIE_NAME } from '../../config/business.constants';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { Role } from '../../common/enums/shared.enums';
import { Roles } from '../auth/decorators/roles.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import type { AuthenticatedUser } from '../auth/guards/jwt-auth.guard';
import { UpdateBudgetEntryDto } from './dto/update-budget-entry.dto';
import { ItinerariesService } from './itineraries.service';
import type { ItineraryDetail } from './itineraries.service';

const NOT_FOUND =
  "NOT_FOUND: unknown or malformed budget entry id, or the entry is in another user's itinerary.";

// ITN-14: budget entries are addressed by their own id (/api/budgets/:id), as in the API
// catalog; they stay inside their day, owned by ItinerariesService.
@ApiTags('itineraries')
@ApiCookieAuth(ACCESS_COOKIE_NAME)
@ApiUnauthorizedResponse({ description: 'UNAUTHENTICATED or SESSION_EXPIRED: no valid session.' })
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.TRAVELER)
@ApiForbiddenResponse({ description: 'FORBIDDEN: not a traveler account (only travelers plan itineraries; ACC-04).' })
@Controller('budgets')
export class BudgetEntriesController {
  constructor(private readonly itinerariesService: ItinerariesService) {}

  @Patch(':id')
  @ApiOperation({ summary: 'Edit a budget entry (ITN-14)' })
  @ApiOkResponse({
    description:
      'Returns the full itinerary. Only the fields sent change; null or an empty description clears it.',
  })
  @ApiBadRequestResponse({
    description:
      'VALIDATION_FAILED: no field sent (details.body), or a field breaks the same rules as creation (category, amountMinor and currency cannot be null).',
  })
  @ApiNotFoundResponse({ description: NOT_FOUND })
  update(
    @Param('id') id: string,
    @Body() dto: UpdateBudgetEntryDto,
    @CurrentUser() current: AuthenticatedUser,
  ): Promise<ItineraryDetail> {
    if (Object.values(dto).every((value) => value === undefined)) {
      throw new BadRequestException({
        statusCode: HttpStatus.BAD_REQUEST,
        code: 'VALIDATION_FAILED',
        message: 'Validation failed',
        details: {
          body: ['Provide at least one of category, amountMinor, currency or description'],
        },
      });
    }
    return this.itinerariesService.updateBudgetEntry(current.id, id, dto);
  }

  @Delete(':id')
  @ApiOperation({
    summary: 'Delete a budget entry (ITN-14)',
    description: 'Permanent; the frontend asks the user to confirm first.',
  })
  @ApiOkResponse({ description: 'Returns the full itinerary without the entry.' })
  @ApiNotFoundResponse({ description: NOT_FOUND })
  remove(
    @Param('id') id: string,
    @CurrentUser() current: AuthenticatedUser,
  ): Promise<ItineraryDetail> {
    return this.itinerariesService.removeBudgetEntry(current.id, id);
  }
}
