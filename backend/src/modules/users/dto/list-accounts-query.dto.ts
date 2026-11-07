import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsEnum, IsOptional, IsString, MaxLength } from 'class-validator';

import { PaginationQueryDto } from '../../../common/dto/pagination-query.dto';
import { Role } from '../../../common/enums/shared.enums';
import { mustBeOneOf } from '../../../common/validation/validation-errors';
import { MAX_ACCOUNT_SEARCH_LENGTH } from '../../../config/business.constants';
import { AccountStatus } from '../users.enums';

// ACC-14: query for the admin account list (GEN-02: display-ready messages).
export class ListAccountsQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({
    description:
      'Case-insensitive partial match on name or email. Blank is ignored.',
    maxLength: MAX_ACCOUNT_SEARCH_LENGTH,
  })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() || undefined : value,
  )
  @IsString({ message: 'Search must be text' })
  @MaxLength(MAX_ACCOUNT_SEARCH_LENGTH, {
    message: `Search must be at most ${MAX_ACCOUNT_SEARCH_LENGTH} characters`,
  })
  search?: string;

  @ApiPropertyOptional({ enum: Role })
  @IsOptional()
  @IsEnum(Role, { message: mustBeOneOf('Role', Role) })
  role?: Role;

  @ApiPropertyOptional({ enum: AccountStatus })
  @IsOptional()
  @IsEnum(AccountStatus, { message: mustBeOneOf('Status', AccountStatus) })
  status?: AccountStatus;
}
