import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiCookieAuth,
  ApiCreatedResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';

import { PaginationQueryDto } from '../../common/dto/pagination-query.dto';
import type { Paginated } from '../../common/dto/pagination-query.dto';
import {
  ACCESS_COOKIE_NAME,
  MAX_BLOG_BODY_LENGTH,
  MAX_BLOG_TITLE_LENGTH,
  MAX_TAG_LENGTH,
  MAX_TAGS_PER_POST,
} from '../../config/business.constants';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import type { AuthenticatedUser } from '../auth/guards/jwt-auth.guard';
import type { BlogPostView, MyPostListItem } from './blog.service';
import { BlogService } from './blog.service';
import { CreatePostDto } from './dto/create-post.dto';

@ApiTags('posts')
@Controller('posts')
export class BlogController {
  constructor(private readonly blogService: BlogService) {}

  @Post()
  @UseGuards(JwtAuthGuard)
  @HttpCode(HttpStatus.CREATED)
  @ApiCookieAuth(ACCESS_COOKIE_NAME)
  @ApiOperation({ summary: 'Create a blog post as draft or published (BLG-01)' })
  @ApiCreatedResponse({
    description:
      'Returns { id, authorUserId, title, slug, body, status, publishedAt, tags, likeCount, commentCount, createdAt, updatedAt }. status defaults to DRAFT; publishedAt is set only when published. Tags are stored trimmed, lowercased and de-duplicated.',
  })
  @ApiBadRequestResponse({
    description: `VALIDATION_FAILED: title or body missing or too long (title ${MAX_BLOG_TITLE_LENGTH}, body ${MAX_BLOG_BODY_LENGTH} characters), more than ${MAX_TAGS_PER_POST} distinct tags or a tag over ${MAX_TAG_LENGTH} characters, status not DRAFT or PUBLISHED, or an unknown field (images are added with BLG-10).`,
  })
  @ApiUnauthorizedResponse({
    description: 'UNAUTHENTICATED or SESSION_EXPIRED: no valid active session.',
  })
  create(
    @Body() dto: CreatePostDto,
    @CurrentUser() current: AuthenticatedUser,
  ): Promise<BlogPostView> {
    return this.blogService.create(current.id, dto);
  }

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
