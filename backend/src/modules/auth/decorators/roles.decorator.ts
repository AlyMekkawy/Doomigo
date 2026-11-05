import { SetMetadata } from '@nestjs/common';

import { Role } from '../../../common/enums/shared.enums';

export const ROLES_KEY = 'roles';

// Restricts a route to the given roles. Use together with JwtAuthGuard, then RolesGuard.
export const Roles = (...roles: Role[]) => SetMetadata(ROLES_KEY, roles);
