import {
  Body,
  Controller,
  Delete,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiCookieAuth,
  ApiForbiddenResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';

import {
  ACCESS_COOKIE_NAME,
  MAX_COMMENT_BODY_LENGTH,
} from '../../config/business.constants';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { Role } from '../../common/enums/shared.enums';
import { Roles } from '../auth/decorators/roles.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import type { AuthenticatedUser } from '../auth/guards/jwt-auth.guard';
import { BlogService } from './blog.service';
import type { PostCommentItem } from './blog.service';
import { UpdateCommentDto } from './dto/update-comment.dto';

@Controller('comments')
@ApiTags('comments')
export class CommentsController {
  constructor(private readonly blogService: BlogService) {}

  @Patch(':id')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.TRAVELER)
  @ApiCookieAuth(ACCESS_COOKIE_NAME)
  @ApiOperation({ summary: 'Edit your own comment (BLG-07)' })
  @ApiOkResponse({
    description:
      'Returns { id, author: { id, name }, body, createdAt, editedAt }. The body is stored trimmed and editedAt is set.',
  })
  @ApiBadRequestResponse({
    description: `VALIDATION_FAILED: body missing, not a string, empty or whitespace only, over ${MAX_COMMENT_BODY_LENGTH} characters, or an unknown field.`,
  })
  @ApiUnauthorizedResponse({
    description: 'UNAUTHENTICATED or SESSION_EXPIRED: no valid active session.',
  })
  @ApiForbiddenResponse({
    description:
      'FORBIDDEN: the account is not a traveler (staff accounts are read-only), the comment belongs to another user, or a moderator hid it (it can still be deleted).',
  })
  @ApiNotFoundResponse({
    description:
      "NOT_FOUND: unknown or malformed id, another user's hidden comment, or the post is a draft, hidden or by a deactivated author.",
  })
  update(
    @Param('id') id: string,
    @Body() dto: UpdateCommentDto,
    @CurrentUser() current: AuthenticatedUser,
  ): Promise<PostCommentItem> {
    return this.blogService.updateComment(id, current.id, dto);
  }

  @Delete(':id')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.TRAVELER)
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiCookieAuth(ACCESS_COOKIE_NAME)
  @ApiOperation({ summary: 'Delete your own comment (BLG-07)' })
  @ApiNoContentResponse({
    description:
      'Permanent. The post commentCount goes down by one in the same transaction. Works whatever the state of the post or comment (draft, hidden, author deactivated, comment hidden by a moderator). The frontend asks the user to confirm first.',
  })
  @ApiUnauthorizedResponse({
    description: 'UNAUTHENTICATED or SESSION_EXPIRED: no valid active session.',
  })
  @ApiForbiddenResponse({
    description:
      'FORBIDDEN: the account is not a traveler (staff accounts are read-only), or the comment belongs to another user.',
  })
  @ApiNotFoundResponse({
    description:
      "NOT_FOUND: unknown or malformed id, already deleted, or another user's hidden comment.",
  })
  async remove(
    @Param('id') id: string,
    @CurrentUser() current: AuthenticatedUser,
  ): Promise<void> {
    await this.blogService.deleteComment(id, current.id);
  }
}
