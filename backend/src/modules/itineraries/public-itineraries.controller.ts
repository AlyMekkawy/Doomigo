import { Controller, Get, Query } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';

import { PaginationQueryDto } from '../../common/dto/pagination-query.dto';
import type { Paginated } from '../../common/dto/pagination-query.dto';
import { PublicItinerariesService } from './public-itineraries.service';
import type { PublicItinerarySummary } from './public-itineraries.service';

// Public routes: guests and registered users. Deliberately no JwtAuthGuard (the project
// has no @Public() decorator; public routes such as the blog list simply have no guard).
// ItinerariesController keeps its class-level guard for the owner-only routes.
@ApiTags('itineraries')
@Controller('itineraries/public')
export class PublicItinerariesController {
  constructor(
    private readonly publicItinerariesService: PublicItinerariesService,
  ) {}

  @Get('search')
  @ApiOperation({
    summary:
      'Search public itineraries, most recently published first (ITN-20)',
    description: 'No login required. Private itineraries never appear.',
  })
  @ApiOkResponse({
    description:
      'Returns { items, page, limit, total }. Each item is { id, title, countryIds, startDate, dayCount, publishedAt, author: { id, name } }. Itineraries of deactivated users are left out.',
  })
  @ApiBadRequestResponse({
    description:
      'VALIDATION_FAILED: page must be at least 1; limit between 1 and 100.',
  })
  search(
    @Query() query: PaginationQueryDto,
  ): Promise<Paginated<PublicItinerarySummary>> {
    return this.publicItinerariesService.search(query);
  }
}
