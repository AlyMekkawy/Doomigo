import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiCookieAuth,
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
import type { MyPostListItem } from './blog.service';
import { BlogService } from './blog.service';

@ApiTags('posts')
@Controller('posts')
export class BlogController {
  constructor(private readonly blogService: BlogService) {}

  // Declared before any parameterized `posts/:x` route so `mine` is not read as an id.
  @Get('mine')
  @UseGuards(JwtAuthGuard)
  @ApiCookieAuth(ACCESS_COOKIE_NAME)
  @ApiOperation({
    summary:
      'List your own posts including drafts, newest first (title, status, date, like and comment counts)',
  })
  @ApiOkResponse({
    description:
      'Returns { items: [{ id, slug, title, status, publishedAt, createdAt, likeCount, commentCount }], page, limit, total }. publishedAt is null for drafts.',
  })
  @ApiBadRequestResponse({
    description: 'VALIDATION_FAILED: invalid page or limit.',
  })
  @ApiUnauthorizedResponse({
    description: 'UNAUTHENTICATED or SESSION_EXPIRED: no valid active session.',
  })
  mine(
    @Query() query: PaginationQueryDto,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<Paginated<MyPostListItem>> {
    return this.blogService.listMine(user.id, query);
  }
}
