import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Query,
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

import type { Paginated } from '../../common/dto/pagination-query.dto';
import { ACCESS_COOKIE_NAME } from '../../config/business.constants';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import type { AuthenticatedUser } from '../auth/guards/jwt-auth.guard';
import type {
  PostDetail,
  PostItineraryView,
  PostListItem,
} from './blog.service';
import { BlogService } from './blog.service';
import { AttachItineraryDto } from './dto/attach-itinerary.dto';
import { ListPostsQueryDto } from './dto/list-posts-query.dto';

@ApiTags('posts')
@Controller('posts')
export class BlogController {
  constructor(private readonly blogService: BlogService) {}

  // Public (BLG-02): guests and registered users can browse published posts.
  @Get()
  @ApiOperation({
    summary: 'List published posts, newest first, optionally filtered by tag (max 10 per page)',
  })
  @ApiOkResponse({ description: 'Paginated list: { items, page, limit, total }' })
  @ApiBadRequestResponse({ description: 'VALIDATION_FAILED' })
  list(@Query() query: ListPostsQueryDto): Promise<Paginated<PostListItem>> {
    return this.blogService.listPublished(query);
  }

  // Public (BLG-02): the post page with body, images, like count and comments.
  @Get(':id')
  @ApiOperation({
    summary: 'Get one published post with its body, images and comments',
  })
  @ApiOkResponse({ description:
      'The post with its visible comments, oldest first, and itinerary { id, title } when a PUBLIC one is attached, else null' })
  @ApiNotFoundResponse({
    description:
      'NOT_FOUND: unknown or malformed id, draft, hidden post, or deactivated author.',
  })
  getOne(@Param('id') id: string): Promise<PostDetail> {
    return this.blogService.getPublished(id);
  }

  // BLG-13: only the post's author can attach an itinerary.
  @Patch(':id/itinerary')
  @UseGuards(JwtAuthGuard)
  @HttpCode(HttpStatus.OK)
  @ApiCookieAuth(ACCESS_COOKIE_NAME)
  @ApiOperation({
    summary:
      'Attach an itinerary to your post, or detach it with null (BLG-13). Public itineraries, or your own private ones.',
  })
  @ApiOkResponse({ description: 'Returns { id, slug, title, status, itineraryId }' })
  @ApiBadRequestResponse({ description: 'VALIDATION_FAILED: itineraryId missing or not an id' })
  @ApiUnauthorizedResponse({ description: 'UNAUTHENTICATED' })
  @ApiNotFoundResponse({
    description:
      'NOT_FOUND: unknown or malformed post id, not your post, or itinerary missing or private to someone else.',
  })
  attachItinerary(
    @Param('id') id: string,
    @Body() dto: AttachItineraryDto,
    @CurrentUser() current: AuthenticatedUser,
  ): Promise<PostItineraryView> {
    return this.blogService.attachItinerary(id, current.id, dto.itineraryId);
  }
}
