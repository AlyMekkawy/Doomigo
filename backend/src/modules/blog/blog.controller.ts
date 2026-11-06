import { Controller, Get, Query } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';

import type { Paginated } from '../../common/dto/pagination-query.dto';
import type { PostListItem } from './blog.service';
import { BlogService } from './blog.service';
import { ListPostsQueryDto } from './dto/list-posts-query.dto';

@ApiTags('posts')
@Controller('posts')
export class BlogController {
  constructor(private readonly blogService: BlogService) {}

  // Public: guests and registered users can browse published posts.
  @Get()
  @ApiOperation({
    summary: 'List published posts, newest first, optionally filtered by tag',
  })
  @ApiOkResponse({ description: 'Paginated list: { items, page, limit, total }' })
  @ApiBadRequestResponse({ description: 'VALIDATION_FAILED' })
  list(@Query() query: ListPostsQueryDto): Promise<Paginated<PostListItem>> {
    return this.blogService.listPublished(query);
  }
}
