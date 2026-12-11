import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  UploadedFile,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiCookieAuth,
  ApiCreatedResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
  ApiForbiddenResponse,
} from '@nestjs/swagger';

import { ImageUpload } from '../../common/media/image-upload.decorator';
import { ACCESS_COOKIE_NAME } from '../../config/business.constants';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { Role } from '../../common/enums/shared.enums';
import { Roles } from '../auth/decorators/roles.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import type { AuthenticatedUser } from '../auth/guards/jwt-auth.guard';
import { UpdateActivityDto } from './dto/update-activity.dto';
import { ItinerariesService } from './itineraries.service';
import type { ItineraryDetail } from './itineraries.service';

const NOT_FOUND =
  'NOT_FOUND: unknown or malformed activity id, or the activity is in another user\'s itinerary.';

// ITN-10: activities are addressed by their own id (/api/activities/:id), as in the
// API catalog; they stay inside their itinerary, owned by ItinerariesService.
@ApiTags('itineraries')
@ApiCookieAuth(ACCESS_COOKIE_NAME)
@ApiUnauthorizedResponse({ description: 'UNAUTHENTICATED or SESSION_EXPIRED: no valid session.' })
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.TRAVELER)
@ApiForbiddenResponse({ description: 'FORBIDDEN: not a traveler account (only travelers plan itineraries; ACC-04).' })
@Controller('activities')
export class ActivitiesController {
  constructor(private readonly itinerariesService: ItinerariesService) {}

  @Patch(':id')
  @ApiOperation({ summary: 'Edit an activity (ITN-10)' })
  @ApiOkResponse({
    description:
      'Returns the full itinerary. Only the fields sent change; null clears description, startTime or cost (an empty description also clears it).',
  })
  @ApiBadRequestResponse({
    description:
      'VALIDATION_FAILED: no field sent (details.body), a null, blank or too long title (100) or a too long description (2000), startTime not HH:mm, or an invalid cost (amountMinor not a whole number from 0 to 1000000000000, currency not 3 uppercase letters, or details["cost.currency"] for an unsupported currency).',
  })
  @ApiNotFoundResponse({ description: NOT_FOUND })
  update(
    @Param('id') id: string,
    @Body() dto: UpdateActivityDto,
    @CurrentUser() current: AuthenticatedUser,
  ): Promise<ItineraryDetail> {
    if (
      dto.title === undefined &&
      dto.description === undefined &&
      dto.startTime === undefined &&
      dto.cost === undefined
    ) {
      throw new BadRequestException({
        statusCode: HttpStatus.BAD_REQUEST,
        code: 'VALIDATION_FAILED',
        message: 'Validation failed',
        details: { body: ['Provide at least one of title, description, startTime or cost'] },
      });
    }
    return this.itinerariesService.updateActivity(current.id, id, dto);
  }

  @Delete(':id')
  @ApiOperation({
    summary: 'Delete an activity (ITN-10)',
    description: 'Permanent; the frontend asks the user to confirm first.',
  })
  @ApiOkResponse({ description: 'Returns the full itinerary without the activity.' })
  @ApiNotFoundResponse({ description: NOT_FOUND })
  remove(
    @Param('id') id: string,
    @CurrentUser() current: AuthenticatedUser,
  ): Promise<ItineraryDetail> {
    return this.itinerariesService.removeActivity(current.id, id);
  }

  @Post(':id/images')
  @HttpCode(HttpStatus.CREATED)
  @ImageUpload()
  @ApiOperation({
    summary: 'Attach an image to an activity (ITN-12, GEN-08)',
    description:
      'One JPG or PNG per request in the "file" form field, at most 5 MB; an activity holds at most 5 images. The file type is checked from its bytes, not its name.',
  })
  @ApiCreatedResponse({
    description:
      'Returns the full itinerary; the image is { id, url, mimeType, sizeBytes, uploadedAt } and is served at its url.',
  })
  @ApiNotFoundResponse({ description: NOT_FOUND })
  addImage(
    @Param('id') id: string,
    @CurrentUser() current: AuthenticatedUser,
    @UploadedFile() file?: Express.Multer.File,
  ): Promise<ItineraryDetail> {
    return this.itinerariesService.addActivityImage(current.id, id, file);
  }

  @Delete(':id/images/:imageId')
  @ApiOperation({
    summary: 'Remove an image from an activity (ITN-12)',
    description: 'Also deletes the stored file.',
  })
  @ApiOkResponse({ description: 'Returns the full itinerary without the image.' })
  @ApiNotFoundResponse({
    description: `${NOT_FOUND} Also returned for an unknown or malformed image id, or an image that belongs to another activity.`,
  })
  removeImage(
    @Param('id') id: string,
    @Param('imageId') imageId: string,
    @CurrentUser() current: AuthenticatedUser,
  ): Promise<ItineraryDetail> {
    return this.itinerariesService.removeActivityImage(current.id, id, imageId);
  }
}
