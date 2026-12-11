import { Controller, Get, Param, Query, UseGuards } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiCookieAuth,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiServiceUnavailableResponse,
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
import type { BudgetSummary } from './budget-summary';
import { BudgetSummaryQueryDto } from './dto/budget-summary-query.dto';
import { ItineraryBudgetService } from './itinerary-budget.service';

// ITN-18 (with ITN-14). Its own controller, so the itinerary routes stay free of exchange rates.
@ApiTags('itineraries')
@ApiCookieAuth(ACCESS_COOKIE_NAME)
@ApiUnauthorizedResponse({
  description: 'UNAUTHENTICATED or SESSION_EXPIRED: no valid session.',
})
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.TRAVELER)
@ApiForbiddenResponse({ description: 'FORBIDDEN: not a traveler account (only travelers plan itineraries; ACC-04).' })
@Controller('itineraries')
export class ItineraryBudgetController {
  constructor(private readonly budgetService: ItineraryBudgetService) {}

  @Get(':id/budget-summary')
  @ApiOperation({
    summary:
      "Your itinerary's budget in your preferred currency (ITN-14, ITN-18)",
    description:
      "Every amount that counts: budget entries by category, activity costs (ACTIVITY), transport costs (TRANSPORT) and linked bookings (ITN-27: hotels as ACCOMMODATION, flights as TRANSPORT, net of refunds; a booking whose date is no longer a day is left out), converted to ?currency, else your preferred currency (ACC-09) if it is supported, else the itinerary's displayCurrency. Exchange rates are fetched once a day from a public API and cached; when the API is down the last cached rates are used (stale: true once they are over 36 hours old). Each line is converted and rounded once, and every total is a sum of lines, so the totals add up. Unlike cityGroups[].budgetSubtotals in GET /api/itineraries/:id, byDay and byCityGroup include the transport costs taken on those days. The bookings themselves keep their platform-currency price (PAY-04); only their share of this budget is converted.",
  })
  @ApiParam({ name: 'id', description: 'Itinerary id' })
  @ApiOkResponse({
    description:
      'Returns { itineraryId, currency, rateDate, ratesFetchedAt, stale, totalMinor, byCategory: [{ category: FOOD | ACCOMMODATION | LOCAL_TRANSPORT | ACTIVITY | TRANSPORT, amountMinor }] (always all five, in that order, 0 when unused), byDay: [{ dayId, dayNumber, date, cityId, totalMinor, byCategory }], byCityGroup: [{ cityId, fromDay, toDay, dayCount, totalMinor }], unassignedMinor (transport costs on no day or an unknown day), lines: [{ source: BUDGET_ENTRY | ACTIVITY | TRANSPORT_COST | BOOKING, id, dayId, category, amountMinor, currency, convertedMinor }], rates: [{ currency, rate }] } where 1 unit of each currency used = rate units of currency. Amounts are in minor units of currency; amountMinor on a line is in that line\'s own currency.',
  })
  @ApiBadRequestResponse({
    description:
      'VALIDATION_FAILED: currency is not a 3-letter code, or an unknown parameter. INVALID_CURRENCY: not a supported currency.',
  })
  @ApiNotFoundResponse({
    description:
      'NOT_FOUND: unknown or malformed id, or the itinerary belongs to another user.',
  })
  @ApiServiceUnavailableResponse({
    description:
      'FX_UNAVAILABLE: no exchange rates are cached yet and the API is down, or the target currency or a currency used has no rate; details is { totalsByCurrency: [{ currency, amountMinor }] (unconverted), missingCurrencies: [codes without a rate] (empty when there are no rates at all) }.',
  })
  getBudgetSummary(
    @Param('id') id: string,
    @Query() query: BudgetSummaryQueryDto,
    @CurrentUser() current: AuthenticatedUser,
  ): Promise<BudgetSummary> {
    return this.budgetService.getBudgetSummary(current.id, id, query.currency);
  }
}
