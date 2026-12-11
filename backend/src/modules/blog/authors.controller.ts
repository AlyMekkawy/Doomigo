import { Controller, Get, Param, Query } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';

import { PaginationQueryDto } from '../../common/dto/pagination-query.dto';
import { AuthorsService } from './authors.service';
import type { AuthorPage } from './authors.service';

// Public (BLG-12): guests and registered users, so no guard.
@ApiTags('authors')
@Controller('authors')
export class AuthorsController {
  constructor(private readonly authorsService: AuthorsService) {}

  @Get(':id')
  @ApiOperation({
    summary:
      'Public author page: name, join date, published posts and public itineraries (BLG-12)',
  })
  @ApiOkResponse({
    description:
      'Returns { id, name, joinedAt, posts: { items, page, limit, total }, itineraries: { items, page, limit, total } }. posts items are as in GET /api/posts; itineraries items are as in GET /api/itineraries/public/search. page and limit apply to both lists. Both lists are newest first. Drafts, hidden posts, and private or hidden itineraries are left out. The email is never returned.',
  })
  @ApiBadRequestResponse({
    description:
      'VALIDATION_FAILED: invalid page or limit (1-100), or an unknown query parameter.',
  })
  @ApiNotFoundResponse({
    description: 'NOT_FOUND: unknown or malformed id, or a deactivated author.',
  })
  getOne(
    @Param('id') id: string,
    @Query() query: PaginationQueryDto,
  ): Promise<AuthorPage> {
    return this.authorsService.getAuthorPage(id, query.page, query.limit);
  }
}
