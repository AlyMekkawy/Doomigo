import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  UploadedFiles,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBody,
  ApiConflictResponse,
  ApiConsumes,
  ApiCookieAuth,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiPayloadTooLargeResponse,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';

import { Role } from '../../common/enums/shared.enums';
import { ImageFilesInterceptor } from '../../common/media/image-file.interceptor';
import { ACCESS_COOKIE_NAME } from '../../config/business.constants';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { Roles } from '../auth/decorators/roles.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import type { AuthenticatedUser } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { AirlineResponseDto } from './dto/airline-response.dto';
import {
  CreateAirlineDto,
  CreateAirlineRequestBody,
} from './dto/create-airline.dto';
import {
  UpdateAirlineDto,
  UpdateAirlineRequestBody,
} from './dto/update-airline.dto';
import { FlightsService, LOGO_FIELD } from './flights.service';
import type { AirlineResponse } from './flights.service';

const LOGO_ERRORS = `VALIDATION_FAILED: invalid field, unknown field, or a logo that is not a JPG/PNG image (details.${LOGO_FIELD}).`;

@ApiTags('airlines')
@Controller('airlines')
export class AirlinesController {
  constructor(private readonly flightsService: FlightsService) {}

  @Post()
  @ApiCookieAuth(ACCESS_COOKIE_NAME)
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.ADMIN)
  @UseInterceptors(ImageFilesInterceptor(LOGO_FIELD, 1))
  @ApiConsumes('multipart/form-data', 'application/json')
  @ApiBody({ type: CreateAirlineRequestBody })
  @ApiOperation({ summary: 'Create an airline profile (FLT-01)' })
  @ApiCreatedResponse({
    description:
      'Returns { id, name, code, description, logo: { id, url, mimeType, sizeBytes, uploadedAt } | null, createdAt, updatedAt }. The code is stored uppercase.',
    type: AirlineResponseDto,
  })
  @ApiBadRequestResponse({ description: LOGO_ERRORS })
  @ApiUnauthorizedResponse({ description: 'No valid active session.' })
  @ApiForbiddenResponse({ description: 'FORBIDDEN: caller is not an admin.' })
  @ApiConflictResponse({
    description: 'AIRLINE_CODE_TAKEN: another airline already uses the code.',
  })
  @ApiPayloadTooLargeResponse({
    description: 'FILE_TOO_LARGE: the logo is over 5 MB.',
  })
  create(
    @Body() dto: CreateAirlineDto,
    @UploadedFiles() logos?: Express.Multer.File[],
  ): Promise<AirlineResponse> {
    return this.flightsService.createAirline(dto, logos?.[0]);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get an airline profile (FLT-01)' })
  @ApiParam({ name: 'id', description: 'Airline id' })
  @ApiOkResponse({ type: AirlineResponseDto })
  @ApiNotFoundResponse({
    description: 'NOT_FOUND: unknown, malformed or inactive airline.',
  })
  findOne(@Param('id') id: string): Promise<AirlineResponse> {
    return this.flightsService.findAirlineById(id);
  }

  @Patch(':id')
  @ApiCookieAuth(ACCESS_COOKIE_NAME)
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.AIRLINE_MODERATOR)
  @UseInterceptors(ImageFilesInterceptor(LOGO_FIELD, 1))
  @ApiConsumes('multipart/form-data', 'application/json')
  @ApiBody({ type: UpdateAirlineRequestBody })
  @ApiOperation({
    summary:
      "Edit your airline's profile: name, code, description, logo (FLT-01)",
  })
  @ApiParam({ name: 'id', description: 'Airline id' })
  @ApiOkResponse({
    description:
      'Returns the updated profile (same shape as create). A new logo replaces the old one.',
    type: AirlineResponseDto,
  })
  @ApiBadRequestResponse({
    description: `${LOGO_ERRORS} Also when nothing to change is sent.`,
  })
  @ApiUnauthorizedResponse({ description: 'No valid active session.' })
  @ApiForbiddenResponse({
    description:
      'FORBIDDEN: caller is not an airline moderator, or not the moderator of this airline.',
  })
  @ApiNotFoundResponse({
    description: 'NOT_FOUND: unknown, malformed or inactive airline.',
  })
  @ApiConflictResponse({
    description: 'AIRLINE_CODE_TAKEN: another airline already uses the code.',
  })
  @ApiPayloadTooLargeResponse({
    description: 'FILE_TOO_LARGE: the logo is over 5 MB.',
  })
  update(
    @Param('id') id: string,
    @Body() dto: UpdateAirlineDto,
    @CurrentUser() user: AuthenticatedUser,
    @UploadedFiles() logos?: Express.Multer.File[],
  ): Promise<AirlineResponse> {
    return this.flightsService.updateAirline(id, user.id, dto, logos?.[0]);
  }
}
