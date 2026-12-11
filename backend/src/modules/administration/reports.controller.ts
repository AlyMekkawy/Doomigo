import {
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Post,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiCookieAuth,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';

import { ACCESS_COOKIE_NAME } from '../../config/business.constants';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { Role } from '../../common/enums/shared.enums';
import { Roles } from '../auth/decorators/roles.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import type { AuthenticatedUser } from '../auth/guards/jwt-auth.guard';
import { ContentReportsService } from './content-reports.service';
import type { ReportView } from './content-reports.service';
import { CreateReportDto } from './dto/create-report.dto';

// GEN-09: a logged-in traveler can report a post, comment, review or itinerary. Staff (admins,
// moderators) get 403.
@ApiTags('reports')
@ApiCookieAuth(ACCESS_COOKIE_NAME)
@Controller('reports')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.TRAVELER)
export class ReportsController {
  constructor(private readonly reportsService: ContentReportsService) {}

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({
    summary:
      'Report a post, comment, review or itinerary with a reason (GEN-09)',
    description: 'Travelers only. A user can report an item once, ever.',
  })
  @ApiCreatedResponse({
    description:
      'Returns the report { id, targetType, targetId, targetOwnerId, targetExcerpt, reason, details, status: "OPEN", reporterUserId, resolutionAction: null, resolutionNote: null, reviewedBy: null, reviewedAt: null, createdAt }. Admins see it in GET /api/admin/reports.',
  })
  @ApiBadRequestResponse({
    description:
      'VALIDATION_FAILED: unknown targetType or reason, malformed targetId, details not a string or over 1000 characters, or an unknown field.',
  })
  @ApiUnauthorizedResponse({ description: 'UNAUTHENTICATED or SESSION_EXPIRED: no valid active session.' })
  @ApiForbiddenResponse({
    description:
      'FORBIDDEN: caller is not a traveler (admins and moderators cannot report). CANNOT_REPORT_OWN_CONTENT: the content belongs to the caller.',
  })
  @ApiNotFoundResponse({
    description:
      'NOT_FOUND: no such item; it is hidden, a draft, a private itinerary or a comment on a post that is not visible; or it is a post or itinerary whose owner is deactivated (ACC-12).',
  })
  @ApiConflictResponse({
    description:
      'ALREADY_REPORTED: the caller has already reported this item (open or resolved, including dismissed).',
  })
  create(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateReportDto,
  ): Promise<ReportView> {
    return this.reportsService.createReport(user.id, dto);
  }
}
