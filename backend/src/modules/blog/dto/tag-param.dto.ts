import { PickType } from '@nestjs/swagger';

import { ListPostsQueryDto } from './list-posts-query.dto';

// BLG-08: the tag in GET /api/tags/:tag/posts. Picked from the GET /api/posts?tag= filter so
// both routes share one transform and one set of rules: trimmed, lowercased, blank ignored,
// at most MAX_TAG_LENGTH characters.
export class TagParamDto extends PickType(ListPostsQueryDto, [
  'tag',
] as const) {}
