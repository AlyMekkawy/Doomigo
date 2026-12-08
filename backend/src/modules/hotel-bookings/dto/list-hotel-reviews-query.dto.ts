import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsBoolean, IsOptional } from 'class-validator';

import { PaginationQueryDto } from '../../../common/dto/pagination-query.dto';

// Query strings are text: only the exact words "true" and "false" become booleans,
// anything else stays a string and fails @IsBoolean.
const toBoolean = ({ value }: { value: unknown }) =>
  value === 'true' ? true : value === 'false' ? false : value;

// HTL-24: a hotel's reviews, newest first, one page at a time (GEN-05). HTL-26: `unanswered`
// lets the hotel's moderator find the reviews still waiting for a reply.
export class ListHotelReviewsQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({
    type: Boolean,
    description:
      'true: only reviews the hotel has not replied to yet (HTL-26). Omit (or false) for all.',
  })
  @IsOptional()
  @Transform(toBoolean)
  @IsBoolean({ message: 'unanswered must be true or false' })
  unanswered?: boolean;
}
