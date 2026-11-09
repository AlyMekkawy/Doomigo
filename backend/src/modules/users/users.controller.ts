import {
  BadRequestException,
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

import { ACCESS_COOKIE_NAME } from '../../config/business.constants';
import { unauthenticated } from '../auth/auth.errors';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import type { AuthenticatedUser } from '../auth/guards/jwt-auth.guard';
import { ReferenceDataService } from '../reference-data/reference-data.service';
import { UpdateUserProfileDto } from './dto/update-user-profile.dto';
import type { UserProfileView } from './users.service';
import { UsersService } from './users.service';

@ApiTags('users')
@Controller('users')
export class UsersController {
  constructor(
    private readonly usersService: UsersService,
    private readonly referenceDataService: ReferenceDataService,
  ) {}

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
    description:
      'VALIDATION_FAILED: provide at least one of name, phone or displayCurrency and ensure every supplied field is valid; displayCurrency must be one of GET /api/currencies.',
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
      const message = 'Provide at least one profile field to update';
      throw new BadRequestException({
        statusCode: HttpStatus.BAD_REQUEST,
        code: 'VALIDATION_FAILED',
        message: 'Validation failed',
        details: { body: [message] },
      });
    }

    // ACC-09: only a supported currency (GEN-12, GET /api/currencies); nothing is saved otherwise.
    if (
      dto.displayCurrency !== undefined &&
      !(await this.referenceDataService.isSupportedCurrency(dto.displayCurrency))
    ) {
      throw new BadRequestException({
        statusCode: HttpStatus.BAD_REQUEST,
        code: 'VALIDATION_FAILED',
        message: 'Validation failed',
        details: {
          displayCurrency: [
            'Display currency must be one of the supported currencies',
          ],
        },
      });
    }

    const updated = await this.usersService.updateProfile(current.id, dto);
    if (!updated) throw unauthenticated();
    return updated;
  }
}
