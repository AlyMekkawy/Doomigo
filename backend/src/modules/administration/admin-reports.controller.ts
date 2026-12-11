import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseEnumPipe,
  Patch,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiCookieAuth,
  ApiForbiddenResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import type { Request } from 'express';

import type { Paginated } from '../../common/dto/pagination-query.dto';
import { Role } from '../../common/enums/shared.enums';
import { ACCESS_COOKIE_NAME } from '../../config/business.constants';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { Roles } from '../auth/decorators/roles.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import type { AuthenticatedUser } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { ReportTargetType, ResolutionAction } from './administration.enums';
import { ContentReportsService } from './content-reports.service';
import type { AdminReportView } from './content-reports.service';
import { ListReportsQueryDto } from './dto/list-reports-query.dto';
import { HideContentDto, ResolveReportDto } from './dto/resolve-report.dto';

const TYPE_PARAM = {
  name: 'type',
  enum: ReportTargetType,
  description: 'BLOG_POST, COMMENT, REVIEW or ITINERARY.',
};

// GEN-10: admin review of reports and direct moderation of content.
@ApiTags('admin')
@ApiCookieAuth(ACCESS_COOKIE_NAME)
@Controller('admin')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.ADMIN)
export class AdminReportsController {
  constructor(private readonly reportsService: ContentReportsService) {}

  @Get('reports')
  @ApiOperation({
    summary: 'List content reports, open ones by default (GEN-09, GEN-10)',
  })
  @ApiOkResponse({
    description:
      'Returns { items: [{ id, targetType, targetId, targetOwnerId, targetOwnerName, targetExcerpt, reason, details, status, reporterUserId, reporterName, resolutionAction, resolutionNote, reviewedBy, reviewerName, reviewedAt, createdAt }], page, limit, total }, newest first. Names are null for a user that no longer exists.',
  })
  @ApiBadRequestResponse({
    description:
      'VALIDATION_FAILED: invalid page, limit, status or targetType.',
  })
  @ApiUnauthorizedResponse({ description: 'UNAUTHENTICATED or SESSION_EXPIRED: no valid active session.' })
  @ApiForbiddenResponse({ description: 'FORBIDDEN: caller is not an admin.' })
  list(@Query() query: ListReportsQueryDto): Promise<Paginated<AdminReportView>> {
    return this.reportsService.listReports(query);
  }

  @Patch('reports/:id')
  @ApiOperation({
    summary:
      'Resolve an open report: dismiss it, hide the content or delete it (GEN-10)',
  })
  @ApiOkResponse({
    description:
      'Returns the resolved report, with the same fields as a GET /api/admin/reports item (status "RESOLVED", resolutionAction, resolutionNote, reviewedBy, reviewerName, reviewedAt set). HIDDEN and DELETED also resolve the other open reports on the same item with the same action, write the audit trail and notify the content owner. If the content no longer exists, the report is resolved as DELETED whatever action was sent.',
  })
  @ApiBadRequestResponse({
    description:
      'VALIDATION_FAILED: action is not DISMISSED, HIDDEN or DELETED, note is not a string or over 500 characters, or an unknown field.',
  })
  @ApiUnauthorizedResponse({ description: 'UNAUTHENTICATED or SESSION_EXPIRED: no valid active session.' })
  @ApiForbiddenResponse({ description: 'FORBIDDEN: caller is not an admin.' })
  @ApiNotFoundResponse({ description: 'NOT_FOUND: unknown or malformed report id.' })
  @ApiConflictResponse({
    description:
      'INVALID_STATE_TRANSITION: the report is already resolved, or it hides or deletes an itinerary its owner has since made private (ACC-11: such a report can only be dismissed).',
  })
  resolve(
    @Param('id') id: string,
    @Body() body: ResolveReportDto,
    @CurrentUser() admin: AuthenticatedUser,
    @Req() req: Request,
  ): Promise<AdminReportView> {
    return this.reportsService.resolveReport(
      { id: admin.id, ip: req.ip ?? null },
      id,
      body.action,
      body.note,
    );
  }

  @Patch('content/:type/:id/hide')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary:
      'Hide a post, comment, review or itinerary; only its author and admins can still see it (GEN-10)',
  })
  @ApiParam(TYPE_PARAM)
  @ApiNoContentResponse({
    description:
      'Hidden. Open reports on it are resolved as HIDDEN; the owner is notified.',
  })
  @ApiBadRequestResponse({
    description:
      'VALIDATION_FAILED: unknown type, reason not a string or over 500 characters, or an unknown field.',
  })
  @ApiUnauthorizedResponse({ description: 'UNAUTHENTICATED or SESSION_EXPIRED: no valid active session.' })
  @ApiForbiddenResponse({ description: 'FORBIDDEN: caller is not an admin.' })
  @ApiNotFoundResponse({
    description:
      'NOT_FOUND: no such item, a malformed id, or a private itinerary (ACC-11: admins never act on one).',
  })
  @ApiConflictResponse({
    description: 'INVALID_STATE_TRANSITION: already hidden.',
  })
  async hide(
    @Param('type', new ParseEnumPipe(ReportTargetType)) type: ReportTargetType,
    @Param('id') id: string,
    @Body() body: HideContentDto,
    @CurrentUser() admin: AuthenticatedUser,
    @Req() req: Request,
  ): Promise<void> {
    await this.reportsService.moderateContent(
      { id: admin.id, ip: req.ip ?? null },
      type,
      id,
      ResolutionAction.HIDDEN,
      body.reason,
    );
  }

  @Delete('content/:type/:id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: 'Permanently delete a post, comment, review or itinerary (GEN-10)',
  })
  @ApiParam(TYPE_PARAM)
  @ApiNoContentResponse({
    description:
      'Deleted (a post takes its comments and likes with it). Open reports on it are resolved as DELETED; the owner is notified.',
  })
  @ApiBadRequestResponse({ description: 'VALIDATION_FAILED: unknown type.' })
  @ApiUnauthorizedResponse({ description: 'UNAUTHENTICATED or SESSION_EXPIRED: no valid active session.' })
  @ApiForbiddenResponse({ description: 'FORBIDDEN: caller is not an admin.' })
  @ApiNotFoundResponse({
    description:
      'NOT_FOUND: no such item, a malformed id, or a private itinerary (ACC-11: admins never act on one).',
  })
  async remove(
    @Param('type', new ParseEnumPipe(ReportTargetType)) type: ReportTargetType,
    @Param('id') id: string,
    @CurrentUser() admin: AuthenticatedUser,
    @Req() req: Request,
  ): Promise<void> {
    await this.reportsService.moderateContent(
      { id: admin.id, ip: req.ip ?? null },
      type,
      id,
      ResolutionAction.DELETED,
    );
  }
}
