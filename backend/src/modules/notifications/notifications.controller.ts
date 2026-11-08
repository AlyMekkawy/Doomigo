import {
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiCookieAuth,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';

import type { Paginated } from '../../common/dto/pagination-query.dto';
import { ACCESS_COOKIE_NAME } from '../../config/business.constants';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import type { AuthenticatedUser } from '../auth/guards/jwt-auth.guard';
import { ListNotificationsQueryDto } from './dto/list-notifications-query.dto';
import { NotificationsService } from './notifications.service';
import type { NotificationView } from './notifications.service';

// GEN-01: every route acts on the logged-in user's own notifications only.
@ApiTags('notifications')
@ApiCookieAuth(ACCESS_COOKIE_NAME)
@ApiUnauthorizedResponse({
  description: 'UNAUTHENTICATED or SESSION_EXPIRED: no valid active session.',
})
@UseGuards(JwtAuthGuard)
@Controller('notifications')
export class NotificationsController {
  constructor(private readonly notificationsService: NotificationsService) {}

  @Get()
  @ApiOperation({ summary: 'List your notifications, newest first (GEN-01)' })
  @ApiOkResponse({
    description:
      'Returns { items: [{ id, type, title, message, payload, readAt, createdAt }], page, limit, total }. No results (nothing yet, filters or search that match nothing, or a page past the end): 200 with items [] and the real total (GEN-04).',
  })
  @ApiBadRequestResponse({
    description: 'VALIDATION_FAILED: invalid page, limit or unread.',
  })
  list(
    @Query() query: ListNotificationsQueryDto,
    @CurrentUser() current: AuthenticatedUser,
  ): Promise<Paginated<NotificationView>> {
    return this.notificationsService.listForUser(current.id, {
      page: query.page,
      limit: query.limit,
      unreadOnly: query.unread,
    });
  }

  @Get('unread-count')
  @ApiOperation({ summary: 'Count your unread notifications (GEN-01)' })
  @ApiOkResponse({ description: 'Returns { count } (0 when nothing is unread).' })
  async unreadCount(
    @CurrentUser() current: AuthenticatedUser,
  ): Promise<{ count: number }> {
    return { count: await this.notificationsService.unreadCount(current.id) };
  }

  @Patch('read-all')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Mark all your notifications as read (GEN-01)' })
  @ApiOkResponse({ description: 'Returns { updated }: how many were unread.' })
  markAllRead(
    @CurrentUser() current: AuthenticatedUser,
  ): Promise<{ updated: number }> {
    return this.notificationsService.markAllRead(current.id);
  }

  @Patch(':id/read')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Mark one of your notifications as read (GEN-01)' })
  @ApiOkResponse({
    description:
      'Returns the notification. Marking it again keeps the first readAt.',
  })
  @ApiNotFoundResponse({
    description: 'NOT_FOUND: no notification with this id belongs to you.',
  })
  markRead(
    @Param('id') id: string,
    @CurrentUser() current: AuthenticatedUser,
  ): Promise<NotificationView> {
    return this.notificationsService.markRead(current.id, id);
  }
}
