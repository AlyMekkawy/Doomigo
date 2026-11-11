import { ApiProperty, PickType } from '@nestjs/swagger';
import { IsIn, IsMongoId } from 'class-validator';

import { Role } from '../../../common/enums/shared.enums';
import { IsNewPassword, RegisterDto } from '../../auth/dto/register.dto';

export const MODERATOR_ROLES = [
  Role.AIRLINE_MODERATOR,
  Role.HOTEL_MODERATOR,
] as const;
export type ModeratorRole = (typeof MODERATOR_ROLES)[number];

// ACC-13: an admin creates a moderator account. name and email follow the registration
// rules (ACC-01: trimmed, email lowercased); the temporary password follows the same
// password rule as any password a user chooses.
export class CreateModeratorDto extends PickType(RegisterDto, [
  'name',
  'email',
] as const) {
  @ApiProperty({ enum: MODERATOR_ROLES, example: Role.HOTEL_MODERATOR })
  @IsIn(MODERATOR_ROLES, {
    message: 'Role must be AIRLINE_MODERATOR or HOTEL_MODERATOR',
  })
  role: ModeratorRole;

  @ApiProperty({
    example: '665f1c2e8b3a4d5e6f708192',
    description:
      'The airline (for AIRLINE_MODERATOR) or hotel (for HOTEL_MODERATOR) the moderator manages; it must exist and be active.',
  })
  @IsMongoId({ message: 'providerId must be a valid id' })
  providerId: string;

  @ApiProperty({
    example: 'Temp1234',
    minLength: 8,
    description:
      'Set by the admin; the moderator must replace it at the first login. At least 8 characters, with at least one letter and one digit; at most 72 bytes. Never returned or logged.',
  })
  @IsNewPassword('Temporary password is required')
  temporaryPassword: string;
}
