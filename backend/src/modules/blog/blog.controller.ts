import { Controller, Get, Param, Query } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';

import type { Paginated } from '../../common/dto/pagination-query.dto';
import type { PostDetail, PostListItem } from './blog.service';
import { BlogService } from './blog.service';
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
  @ApiOkResponse({ description: 'The post with its visible comments, oldest first' })
  @ApiNotFoundResponse({
    description:
      'NOT_FOUND: unknown or malformed id, draft, hidden post, or deactivated author.',
  })
  getOne(@Param('id') id: string): Promise<PostDetail> {
    return this.blogService.getPublished(id);
  }
}
