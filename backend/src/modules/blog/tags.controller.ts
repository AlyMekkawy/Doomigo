import { Controller, Get, Param, Query } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';

import { PaginationQueryDto } from '../../common/dto/pagination-query.dto';
import type { Paginated } from '../../common/dto/pagination-query.dto';
import { MAX_TAG_LENGTH } from '../../config/business.constants';
import type { PostListItem } from './blog.service';
import { BlogService } from './blog.service';
import { TagParamDto } from './dto/tag-param.dto';

// BLG-08: tags are clickable. A path-style alias of the public BLG-02 list filter
// GET /api/posts?tag=: same rules for the tag, same visibility and response.
@ApiTags('tags')
@Controller('tags')
export class TagsController {
  constructor(private readonly blogService: BlogService) {}

  @Get(':tag/posts')
  @ApiOperation({
    summary: 'List published posts with a tag, newest first (BLG-08)',
    description:
      'Alias of GET /api/posts?tag=: the tag is matched case-insensitively after trimming, and a blank tag lists all published posts. Drafts, hidden posts and posts by deactivated authors are left out.',
  })
  @ApiParam({
    name: 'tag',
    example: 'cairo',
    description: `At most ${MAX_TAG_LENGTH} characters`,
  })
  @ApiOkResponse({
    description:
      'Returns { items: [{ id, slug, title, author: { id, name }, publishedAt, tags, thumbnail, likeCount, commentCount, excerpt }], page, limit, total }, as GET /api/posts does. An unused tag returns an empty page.',
  })
  @ApiBadRequestResponse({
    description: `VALIDATION_FAILED: tag over ${MAX_TAG_LENGTH} characters, invalid page or limit (1-100), or an unknown query parameter (q is not accepted here).`,
  })
  listPosts(
    @Param() { tag }: TagParamDto,
    @Query() query: PaginationQueryDto,
  ): Promise<Paginated<PostListItem>> {
    // The query DTO is per request, so the path tag is added to it directly.
    return this.blogService.listPublished(Object.assign(query, { tag }));
  }
}
