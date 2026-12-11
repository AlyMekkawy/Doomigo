import {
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
  ApiConflictResponse,
  ApiCookieAuth,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';

import { ImageUpload } from '../../common/media/image-upload.decorator';
import { ACCESS_COOKIE_NAME } from '../../config/business.constants';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { Role } from '../../common/enums/shared.enums';
import { Roles } from '../auth/decorators/roles.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import type { AuthenticatedUser } from '../auth/guards/jwt-auth.guard';
import { BlogImagesService } from './blog-images.service';
import { ReorderPostImagesDto } from './dto/reorder-post-images.dto';
import type { BlogPostView } from './blog.service';

const POST_VIEW =
  'Returns the post, as GET /api/posts/mine/:id does; images is a list of { id, url, mimeType, sizeBytes, uploadedAt }, each served at its url.';
const UNAUTHENTICATED =
  'UNAUTHENTICATED or SESSION_EXPIRED: no valid active session.';
const FORBIDDEN =
  'FORBIDDEN: the account is not a traveler (staff accounts are read-only), or the post belongs to another user.';

// BLG-10: images on your own post. Every route needs a traveler login; the guard runs before the
// upload is parsed, so a guest's file is never processed.
@ApiTags('posts')
@Controller('posts')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.TRAVELER)
@ApiCookieAuth(ACCESS_COOKIE_NAME)
export class BlogImagesController {
  constructor(private readonly blogImagesService: BlogImagesService) {}

  @Post(':id/images')
  @HttpCode(HttpStatus.CREATED)
  @ImageUpload()
  @ApiOperation({
    summary: 'Attach an image to your own post (BLG-10, GEN-08)',
    description:
      'One JPG or PNG per request in the "file" form field, at most 5 MB; a post holds at most 5 images. The file type is checked from its bytes, not its name. Drafts and published posts both accept images.',
  })
  @ApiCreatedResponse({ description: POST_VIEW })
  @ApiUnauthorizedResponse({ description: UNAUTHENTICATED })
  @ApiForbiddenResponse({ description: FORBIDDEN })
  @ApiNotFoundResponse({
    description: 'NOT_FOUND: unknown or malformed post id.',
  })
  addImage(
    @Param('id') id: string,
    @CurrentUser() current: AuthenticatedUser,
    @UploadedFile() file?: Express.Multer.File,
  ): Promise<BlogPostView> {
    return this.blogImagesService.addImage(current.id, id, file);
  }

  @Patch(':id/images/order')
  @ApiOperation({
    summary: "Reorder your own post's images (BLG-10)",
    description:
      "imageIds lists each of the post's images once, in the new order. The first image is the thumbnail on story lists. 400 VALIDATION_FAILED if an image is missing, repeated or unknown; 409 CONFLICT if the images changed at the same time.",
  })
  @ApiOkResponse({
    description: `${POST_VIEW} The images follow the new order.`,
  })
  @ApiBadRequestResponse({
    description:
      "VALIDATION_FAILED: imageIds missing or not a list, an id that is not a valid id, an unknown field, or a list that does not name each of the post's images exactly once (details.imageIds).",
  })
  @ApiUnauthorizedResponse({ description: UNAUTHENTICATED })
  @ApiForbiddenResponse({ description: FORBIDDEN })
  @ApiNotFoundResponse({
    description: 'NOT_FOUND: unknown or malformed post id.',
  })
  @ApiConflictResponse({
    description:
      'CONFLICT: an image was added or removed (or the post deleted) at the same time; reload and try again.',
  })
  reorderImages(
    @Param('id') id: string,
    @Body() dto: ReorderPostImagesDto,
    @CurrentUser() current: AuthenticatedUser,
  ): Promise<BlogPostView> {
    return this.blogImagesService.reorderImages(current.id, id, dto.imageIds);
  }

  @Delete(':id/images/:imageId')
  @ApiOperation({
    summary: 'Remove an image from your own post (BLG-10)',
    description: 'Also deletes the stored file.',
  })
  @ApiOkResponse({ description: `${POST_VIEW} The image is no longer listed.` })
  @ApiUnauthorizedResponse({ description: UNAUTHENTICATED })
  @ApiForbiddenResponse({ description: FORBIDDEN })
  @ApiNotFoundResponse({
    description:
      'NOT_FOUND: unknown or malformed post id, or an image id that is unknown, malformed or on another post.',
  })
  removeImage(
    @Param('id') id: string,
    @Param('imageId') imageId: string,
    @CurrentUser() current: AuthenticatedUser,
  ): Promise<BlogPostView> {
    return this.blogImagesService.removeImage(current.id, id, imageId);
  }
}
