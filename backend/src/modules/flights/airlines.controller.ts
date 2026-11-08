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
import { FlightsService } from './flights.service';
import { AirlineDocument } from './schemas/airline.schema';

@ApiTags('airlines')
@Controller('airlines')
export class AirlinesController {
  constructor(private readonly flightsService: FlightsService) {}

  @Post()
  @ApiCookieAuth(ACCESS_COOKIE_NAME)
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.ADMIN)
  @UseInterceptors(ImageFilesInterceptor('logo', 1))
  @ApiConsumes('multipart/form-data', 'application/json')
  @ApiBody({ type: CreateAirlineRequestBody })
  @ApiOperation({ summary: 'Create an airline profile (FLT-01)' })
  @ApiCreatedResponse({
    description: 'Airline created successfully',
    type: AirlineResponseDto,
  })
  @ApiConflictResponse({
    description: 'AIRLINE_CODE_EXISTS: airline code already registered',
  })
  @ApiForbiddenResponse({ description: 'FORBIDDEN: caller is not an admin' })
  @ApiUnauthorizedResponse({ description: 'No valid active session' })
  @ApiBadRequestResponse({ description: 'VALIDATION_FAILED' })
  create(
    @Body() dto: CreateAirlineDto,
    @UploadedFiles() logos?: Express.Multer.File[],
    @CurrentUser() user?: AuthenticatedUser,
  ): Promise<AirlineDocument> {
    return this.flightsService.createAirline(dto, logos?.[0], user?.role);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get airline profile by ID (FLT-01)' })
  @ApiParam({ name: 'id', description: 'Airline ObjectId' })
  @ApiOkResponse({
    description: 'Airline profile details',
    type: AirlineResponseDto,
  })
  @ApiNotFoundResponse({ description: 'NOT_FOUND: Airline not found' })
  findOne(@Param('id') id: string): Promise<AirlineDocument> {
    return this.flightsService.findAirlineById(id);
  }

  @Patch(':id')
  @ApiCookieAuth(ACCESS_COOKIE_NAME)
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.AIRLINE_MODERATOR)
  @UseInterceptors(ImageFilesInterceptor('logo', 1))
  @ApiConsumes('multipart/form-data', 'application/json')
  @ApiBody({ type: UpdateAirlineRequestBody })
  @ApiOperation({
    summary: "Edit moderator-assigned airline's profile (FLT-01)",
  })
  @ApiParam({ name: 'id', description: 'Airline ObjectId' })
  @ApiOkResponse({
    description: 'Airline updated successfully',
    type: AirlineResponseDto,
  })
  @ApiConflictResponse({
    description: 'AIRLINE_CODE_EXISTS: updated code belongs to another airline',
  })
  @ApiForbiddenResponse({
    description:
      'FORBIDDEN: caller is not an airline moderator or not assigned to this airline',
  })
  @ApiNotFoundResponse({ description: 'NOT_FOUND: Airline not found' })
  @ApiUnauthorizedResponse({ description: 'No valid active session' })
  @ApiBadRequestResponse({ description: 'VALIDATION_FAILED' })
  update(
    @Param('id') id: string,
    @Body() dto: UpdateAirlineDto,
    @CurrentUser() user: AuthenticatedUser,
    @UploadedFiles() logos?: Express.Multer.File[],
  ): Promise<AirlineDocument> {
    return this.flightsService.updateAirline(
      id,
      user.id,
      dto,
      logos?.[0],
      user.role,
    );
  }
}
