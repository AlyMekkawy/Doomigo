import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Query,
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

import type { Paginated } from '../../common/dto/pagination-query.dto';
import { Role } from '../../common/enums/shared.enums';
import { ACCESS_COOKIE_NAME } from '../../config/business.constants';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { Roles } from '../auth/decorators/roles.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import type { AuthenticatedUser } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { AddFavouriteDto } from './dto/add-favourite.dto';
import { ListFavouritesQueryDto } from './dto/list-favourites-query.dto';
import { RemoveFavouriteParamsDto } from './dto/remove-favourite-params.dto';
import { FavouritesService } from './favourites.service';
import type { FavouriteListItem, FavouriteView } from './favourites.service';

// BON-02: a registered user's favourites. Travelers only; moderators and admins are
// rejected by RolesGuard.
@ApiTags('favourites')
@ApiCookieAuth(ACCESS_COOKIE_NAME)
@ApiUnauthorizedResponse({ description: 'UNAUTHENTICATED or SESSION_EXPIRED: no valid session.' })
@ApiForbiddenResponse({
  description: 'FORBIDDEN: only travelers have favourites (moderators and admins are rejected before any lookup).',
})
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.TRAVELER)
@Controller('favourites')
export class FavouritesController {
  constructor(private readonly favouritesService: FavouritesService) {}

  @Post()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Save a hotel or a public itinerary to your favourites (BON-02)',
    description:
      'Idempotent: saving something already saved returns it unchanged. The hotel must be active; the itinerary must be PUBLIC and not hidden.',
  })
  @ApiOkResponse({ description: 'Returns { targetType, targetId, addedAt }.' })
  @ApiBadRequestResponse({
    description:
      'VALIDATION_FAILED: targetType not HOTEL or ITINERARY, targetId missing, or an unknown field.',
  })
  @ApiNotFoundResponse({
    description:
      'NOT_FOUND: a malformed or unknown id, a deactivated hotel, or an itinerary that is private, hidden or by a deactivated author.',
  })
  add(
    @Body() dto: AddFavouriteDto,
    @CurrentUser() current: AuthenticatedUser,
  ): Promise<FavouriteView> {
    return this.favouritesService.add(current.id, dto.targetType, dto.targetId);
  }

  @Get()
  @ApiOperation({
    summary: 'View your favourites, newest first (BON-02)',
    description:
      'Optionally filtered by type. An entry whose hotel or itinerary is no longer available is still listed, with item null, so you can remove it.',
  })
  @ApiOkResponse({
    description:
      'Returns { items: [{ targetType, targetId, addedAt, item }], page, limit, total }. item is a hotel { id, name, address, cityId, starRating, image, avgRating, reviewCount } or an itinerary { id, title, countryIds, startDate, dayCount, publishedAt, author: { id, name } }, or null.',
  })
  @ApiBadRequestResponse({
    description:
      'VALIDATION_FAILED: type not HOTEL or ITINERARY, invalid page (at least 1) or limit (1-100), or an unknown parameter.',
  })
  list(
    @Query() query: ListFavouritesQueryDto,
    @CurrentUser() current: AuthenticatedUser,
  ): Promise<Paginated<FavouriteListItem>> {
    return this.favouritesService.list(current.id, query);
  }

  @Delete(':targetType/:targetId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: 'Remove a hotel or itinerary from your favourites (BON-02)',
    description:
      'Idempotent: removing something that is not in your list changes nothing. Works even if the hotel or itinerary is no longer available.',
  })
  @ApiNoContentResponse({ description: 'Removed, or was not saved.' })
  @ApiBadRequestResponse({
    description: 'VALIDATION_FAILED: targetType not HOTEL or ITINERARY.',
  })
  async remove(
    @Param() params: RemoveFavouriteParamsDto,
    @CurrentUser() current: AuthenticatedUser,
  ): Promise<void> {
    await this.favouritesService.remove(
      current.id,
      params.targetType,
      params.targetId,
    );
  }
}
