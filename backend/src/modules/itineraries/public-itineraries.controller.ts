import {
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiCookieAuth,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';

import type { Paginated } from '../../common/dto/pagination-query.dto';
import { ACCESS_COOKIE_NAME } from '../../config/business.constants';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { Role } from '../../common/enums/shared.enums';
import { Roles } from '../auth/decorators/roles.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { OptionalJwtAuthGuard } from '../auth/guards/optional-jwt-auth.guard';
import type { AuthenticatedUser } from '../auth/guards/jwt-auth.guard';
import { SearchPublicItinerariesQueryDto } from './dto/search-public-itineraries-query.dto';
import type { ItineraryDetail } from './itineraries.service';
import { PublicItinerariesService } from './public-itineraries.service';
import type {
  PublicItineraryDetail,
  PublicItinerarySummary,
} from './public-itineraries.service';

const PUBLIC_NOT_FOUND =
  'NOT_FOUND: unknown or malformed id, a private itinerary, or one by a deactivated user.';
const PUBLIC_VIEW_NOT_FOUND = `${PUBLIC_NOT_FOUND} Also a hidden itinerary, unless you are its owner or an admin.`;
const CLONE_NOT_FOUND = `${PUBLIC_NOT_FOUND} Also a hidden itinerary (never clonable).`;

// Public routes: guests and registered users. Deliberately no class-level JwtAuthGuard
// (the project has no @Public() decorator; public routes such as the blog list simply
// have no guard). Only clone needs a login, so it carries its own guard; the public view
// carries OptionalJwtAuthGuard, which never requires one (GEN-10: it lets the owner and admins
// open a hidden itinerary). ItinerariesController keeps its class-level guard for the
// owner-only routes.
@ApiTags('itineraries')
@Controller('itineraries')
export class PublicItinerariesController {
  constructor(
    private readonly publicItinerariesService: PublicItinerariesService,
  ) {}

  // Declared before public/:id so "search" is not read as an id.
  @Get('public/search')
  @ApiOperation({
    summary:
      'Search public itineraries, most recently published first (ITN-20, ITN-21)',
    description:
      'No login required. Private and hidden itineraries never appear. Filters are optional and combined.',
  })
  @ApiOkResponse({
    description:
      'Returns { items, page, limit, total }. Each item is { id, title, countryIds, startDate, dayCount, publishedAt, author: { id, name } }. Itineraries of deactivated users are left out.',
  })
  @ApiBadRequestResponse({
    description:
      'VALIDATION_FAILED: invalid page (at least 1) or limit (1-100), q or cityId longer than 100 characters, minDays/maxDays not whole numbers from 1 to 60 or maxDays below minDays, a countryId that is not two letters, or an unknown parameter.',
  })
  search(
    @Query() query: SearchPublicItinerariesQueryDto,
  ): Promise<Paginated<PublicItinerarySummary>> {
    return this.publicItinerariesService.search(query);
  }

  @Get('public/:id')
  @UseGuards(OptionalJwtAuthGuard)
  @ApiOperation({
    summary: 'View a public itinerary, read-only (ITN-21)',
    description:
      'No login required. GEN-10: a hidden itinerary opens only for its owner and admins (isHidden: true); it is a 404 for everyone else.',
  })
  @ApiOkResponse({
    description:
      'Returns the itinerary as GET /api/itineraries/:id does (days with dayNumber, date, activities and budgetEntries; cityGroups; transportCosts; clonedFrom) plus author: { id, name } and isHidden.',
  })
  @ApiNotFoundResponse({ description: PUBLIC_VIEW_NOT_FOUND })
  getPublic(
    @Param('id') id: string,
    @CurrentUser() viewer?: AuthenticatedUser,
  ): Promise<PublicItineraryDetail> {
    return this.publicItinerariesService.getPublic(id, viewer);
  }

  @Post(':id/clone')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.TRAVELER)
  @ApiCookieAuth(ACCESS_COOKIE_NAME)
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({
    summary: "Clone someone else's public itinerary (ITN-21)",
    description:
      'The copy has all days, activities, budget entries and transport costs, is PRIVATE, belongs to the caller, credits the original in clonedFrom, and is independent of the original.',
  })
  @ApiCreatedResponse({
    description:
      'Returns the new itinerary as GET /api/itineraries/:id does, with visibility PRIVATE, publishedAt null, linkedBookings [] (links are never copied) and clonedFrom { itineraryId, authorUserId, authorName, title, clonedAt }.',
  })
  @ApiUnauthorizedResponse({
    description: 'UNAUTHENTICATED or SESSION_EXPIRED: no valid session.',
  })
  @ApiForbiddenResponse({
    description:
      'FORBIDDEN: not a traveler account (moderators and admins cannot clone; checked before the itinerary is looked up), or the itinerary is your own.',
  })
  @ApiNotFoundResponse({ description: CLONE_NOT_FOUND })
  clone(
    @Param('id') id: string,
    @CurrentUser() current: AuthenticatedUser,
  ): Promise<ItineraryDetail> {
    return this.publicItinerariesService.clone(current.id, id);
  }
}
