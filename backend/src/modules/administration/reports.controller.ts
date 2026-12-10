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

// GEN-09: any logged-in user can report a post, comment, review or itinerary.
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
  })
  @ApiCreatedResponse({
    description:
      'Returns the report { id, targetType, targetId, reason, details, status: "OPEN", ... }. Admins see it in GET /api/admin/reports.',
  })
  @ApiBadRequestResponse({
    description:
      'VALIDATION_FAILED: unknown targetType or reason, malformed targetId, or details over 1000 characters.',
  })
  @ApiUnauthorizedResponse({ description: 'No valid session.' })
  @ApiForbiddenResponse({
    description:
      'CANNOT_REPORT_OWN_CONTENT: the content belongs to the caller.',
  })
  @ApiNotFoundResponse({
    description:
      'NOT_FOUND: no such item, or it is hidden, a draft or a private itinerary.',
  })
  @ApiConflictResponse({
    description:
      'ALREADY_REPORTED: the caller already has an open report on this item.',
  })
  create(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateReportDto,
  ): Promise<ReportView> {
    return this.reportsService.createReport(user.id, dto);
  }
}
