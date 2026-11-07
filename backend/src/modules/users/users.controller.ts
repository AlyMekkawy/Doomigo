import {
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Patch,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiCookieAuth,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';

import { ValidationErrorResponse } from '../../common/validation/validation-error.response';
import {
  BODY_FIELD,
  fieldValidationError,
} from '../../common/validation/validation-errors';
import { ACCESS_COOKIE_NAME } from '../../config/business.constants';
import { unauthenticated } from '../auth/auth.errors';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import type { AuthenticatedUser } from '../auth/guards/jwt-auth.guard';
import { UpdateUserProfileDto } from './dto/update-user-profile.dto';
import type { UserProfileView } from './users.service';
import { UsersService } from './users.service';

@ApiTags('users')
@Controller('users')
export class UsersController {
  constructor(private readonly usersService: UsersService) {}

  @Patch('me')
  @UseGuards(JwtAuthGuard)
  @HttpCode(HttpStatus.OK)
  @ApiCookieAuth(ACCESS_COOKIE_NAME)
  @ApiOperation({ summary: 'Update your profile (ACC-09)' })
  @ApiOkResponse({
    description:
      'Returns { id, name, email, role, phone, displayCurrency }. Unset optional values are null.',
  })
  @ApiBadRequestResponse({
    type: ValidationErrorResponse,
    description:
      'VALIDATION_FAILED: provide at least one of name, phone or displayCurrency and ensure every supplied field is valid.',
  })
  @ApiUnauthorizedResponse({
    description:
      'UNAUTHENTICATED or SESSION_EXPIRED: no valid active session.',
  })
  async updateMe(
    @Body() dto: UpdateUserProfileDto,
    @CurrentUser() current: AuthenticatedUser,
  ): Promise<UserProfileView> {
    if (
      dto.name === undefined &&
      dto.phone === undefined &&
      dto.displayCurrency === undefined
    ) {
      throw fieldValidationError(
        BODY_FIELD,
        'Provide at least one profile field to update',
      );
    }

    const updated = await this.usersService.updateProfile(current.id, dto);
    if (!updated) throw unauthenticated();
    return updated;
  }
}
