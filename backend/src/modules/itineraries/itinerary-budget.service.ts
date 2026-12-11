import {
  BadRequestException,
  HttpStatus,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';

import type { CurrencyAmount } from './itineraries.service';
import { getBookingCurrency } from '../../config/business.constants';
import { FxService } from '../fx/fx.service';
import { ReferenceDataService } from '../reference-data/reference-data.service';
import { UsersService } from '../users/users.service';
import {
  buildBudgetSummary,
  collectBudgetLines,
  totalsByCurrency,
} from './budget-summary';
import type { BudgetSummary } from './budget-summary';
import { ItinerariesService, type OwnerItineraryDetail } from './itineraries.service';

const invalidCurrency = (currency: string) =>
  new BadRequestException({
    statusCode: HttpStatus.BAD_REQUEST,
    code: 'INVALID_CURRENCY',
    message: `${currency} is not a supported currency`,
    details: { currency: [`${currency} is not a supported currency`] },
  });

// ITN-18: no usable rates (never fetched and the API is down, or a currency missing from them).
// The unconverted totals per currency come along, so the page can still show the budget.
const fxUnavailable = (
  totals: CurrencyAmount[],
  missingCurrencies: string[] = [],
) =>
  new ServiceUnavailableException({
    statusCode: HttpStatus.SERVICE_UNAVAILABLE,
    code: 'FX_UNAVAILABLE',
    message:
      'Exchange rates are unavailable right now; the budget is shown per currency.',
    details: { totalsByCurrency: totals, missingCurrencies },
  });

// ITN-18 (with ITN-14): the itinerary's budget in the user's preferred currency.
@Injectable()
export class ItineraryBudgetService {
  constructor(
    private readonly itinerariesService: ItinerariesService,
    private readonly fxService: FxService,
    private readonly usersService: UsersService,
    private readonly referenceDataService: ReferenceDataService,
  ) {}

  /**
   * Owner only, with the same not-found rules as GET /api/itineraries/:id (ACC-11): the summary
   * is built from that owner view, so the linked bookings (ITN-27) count with their live status.
   * The currency: `requested` if sent (supported, else 400 INVALID_CURRENCY), otherwise the
   * user's preferred currency (ACC-09), otherwise the itinerary's displayCurrency.
   */
  async getBudgetSummary(
    ownerUserId: string,
    id: string,
    requested?: string,
    now = new Date(),
  ): Promise<BudgetSummary> {
    const detail = await this.itinerariesService.getById(ownerUserId, id);
    const currency = await this.targetCurrency(
      ownerUserId,
      detail.displayCurrency,
      requested,
    );

    const fx = await this.fxService.getRates(now);
    if (!fx) throw fxUnavailable(totalsByCurrency(collectBudgetLines(detail)));
    const summary = buildBudgetSummary(detail, currency, fx);
    if ('missingCurrencies' in summary) {
      throw fxUnavailable(
        totalsByCurrency(collectBudgetLines(detail)),
        summary.missingCurrencies,
      );
    }
    return summary;
  }

  /**
   * The same converted budget for a public itinerary, which the caller already read (so its
   * visibility rules applied). The currency: `requested`, else the viewer's preferred currency,
   * else the platform currency (guests). Linked bookings are the owner's own and never count.
   */
  async summarizePublic(
    detail: Omit<OwnerItineraryDetail, 'linkedBookings'>,
    viewerId: string | undefined,
    requested?: string,
    now = new Date(),
  ): Promise<BudgetSummary> {
    const currency = await this.targetCurrency(viewerId, getBookingCurrency(), requested);
    const full = { ...detail, linkedBookings: [] };
    const fx = await this.fxService.getRates(now);
    if (!fx) throw fxUnavailable(totalsByCurrency(collectBudgetLines(full)));
    const summary = buildBudgetSummary(full, currency, fx);
    if ('missingCurrencies' in summary) {
      throw fxUnavailable(totalsByCurrency(collectBudgetLines(full)), summary.missingCurrencies);
    }
    return summary;
  }

  private async targetCurrency(
    userId: string | undefined,
    itineraryCurrency: string,
    requested: string | undefined,
  ): Promise<string> {
    if (requested !== undefined) {
      if (!(await this.referenceDataService.isSupportedCurrency(requested))) {
        throw invalidCurrency(requested);
      }
      return requested;
    }
    const preferred = userId ? await this.usersService.findDisplayCurrency(userId) : null;
    if (
      preferred &&
      (await this.referenceDataService.isSupportedCurrency(preferred))
    ) {
      return preferred;
    }
    return itineraryCurrency;
  }
}
