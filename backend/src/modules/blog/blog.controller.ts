import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiCookieAuth,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';

import { PaginationQueryDto } from '../../common/dto/pagination-query.dto';
import type { Paginated } from '../../common/dto/pagination-query.dto';
import {
  ACCESS_COOKIE_NAME,
  MAX_BLOG_BODY_LENGTH,
  MAX_COMMENT_BODY_LENGTH,
  MAX_BLOG_TITLE_LENGTH,
  MAX_POST_SEARCH_LENGTH,
  MAX_TAG_LENGTH,
  MAX_TAGS_PER_POST,
} from '../../config/business.constants';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { Role } from '../../common/enums/shared.enums';
import { Roles } from '../auth/decorators/roles.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { OptionalJwtAuthGuard } from '../auth/guards/optional-jwt-auth.guard';
import type { AuthenticatedUser } from '../auth/guards/jwt-auth.guard';
import type {
  BlogPostView,
  LikeState,
  MyPostListItem,
  PostCommentItem,
  PostDetail,
  PostListItem,
} from './blog.service';
import { BlogService } from './blog.service';
import { CreateCommentDto } from './dto/create-comment.dto';
import { CreatePostDto } from './dto/create-post.dto';
import { ListPostsQueryDto } from './dto/list-posts-query.dto';
import { LinkPostItineraryDto } from './dto/link-post-itinerary.dto';
import { UpdatePostDto } from './dto/update-post.dto';

const UNAUTHENTICATED =
  'UNAUTHENTICATED or SESSION_EXPIRED: no valid active session.';
// Writing routes are traveler-only (RolesGuard); staff accounts are read-only.
const STAFF_FORBIDDEN =
  'FORBIDDEN: the account is not a traveler (staff accounts are read-only).';
const OWNER_FORBIDDEN =
  'FORBIDDEN: the account is not a traveler (staff accounts are read-only), or the post belongs to another user.';
const POST_VIEW_FIELDS =
  '{ id, authorUserId, title, slug, body, status, publishedAt, tags, images: [{ id, url, mimeType, sizeBytes, uploadedAt }], likeCount, commentCount, isHidden, itineraryId, createdAt, updatedAt }';
const ITINERARY_NOT_LINKABLE =
  "NOT_FOUND: unknown or malformed post id, or an itinerary you cannot link (missing, someone else's private or moderation-hidden one, or its owner is deactivated).";

@ApiTags('posts')
@Controller('posts')
export class BlogController {
  constructor(private readonly blogService: BlogService) {}

  @Post()
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.TRAVELER)
  @HttpCode(HttpStatus.CREATED)
  @ApiCookieAuth(ACCESS_COOKIE_NAME)
  @ApiOperation({
    summary: 'Create a blog post as draft or published (BLG-01)',
  })
  @ApiCreatedResponse({
    description: `Returns ${POST_VIEW_FIELDS}. status defaults to DRAFT; publishedAt is set only when published. Tags are stored trimmed, lowercased and de-duplicated. images starts empty and itineraryId null.`,
  })
  @ApiBadRequestResponse({
    description: `VALIDATION_FAILED: title or body missing or too long (title ${MAX_BLOG_TITLE_LENGTH}, body ${MAX_BLOG_BODY_LENGTH} characters), tags not an array of strings, more than ${MAX_TAGS_PER_POST} distinct tags, a blank tag or one over ${MAX_TAG_LENGTH} characters, status not DRAFT or PUBLISHED, or an unknown field (images are added with BLG-10, itineraryId with PATCH).`,
  })
  @ApiUnauthorizedResponse({ description: UNAUTHENTICATED })
  @ApiForbiddenResponse({ description: STAFF_FORBIDDEN })
  create(
    @Body() dto: CreatePostDto,
    @CurrentUser() current: AuthenticatedUser,
  ): Promise<BlogPostView> {
    return this.blogService.create(current.id, dto);
  }

  // Declared before any parameterized `posts/:x` route so `mine` is not read as an id.
  @Get('mine')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.TRAVELER)
  @ApiCookieAuth(ACCESS_COOKIE_NAME)
  @ApiOperation({
    summary:
      'List your own posts including drafts, newest first (title, status, date, like and comment counts)',
  })
  @ApiOkResponse({
    description:
      'Returns { items: [{ id, slug, title, status, publishedAt, createdAt, likeCount, commentCount, isHidden }], page, limit, total }. publishedAt is null for drafts; isHidden is true when moderation hid the post.',
  })
  @ApiBadRequestResponse({
    description:
      'VALIDATION_FAILED: invalid page or limit (1-100), or an unknown query parameter.',
  })
  @ApiUnauthorizedResponse({ description: UNAUTHENTICATED })
  @ApiForbiddenResponse({ description: STAFF_FORBIDDEN })
  mine(
    @Query() query: PaginationQueryDto,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<Paginated<MyPostListItem>> {
    return this.blogService.listMine(user.id, query);
  }

  // BLG-04: the author loads one of their own posts (draft or hidden too) to edit it.
  @Get('mine/:id')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.TRAVELER)
  @ApiCookieAuth(ACCESS_COOKIE_NAME)
  @ApiOperation({
    summary:
      'Open one of your own posts, including drafts and hidden posts, to edit it (BLG-04)',
  })
  @ApiOkResponse({
    description: `Returns ${POST_VIEW_FIELDS}, as POST /api/posts does.`,
  })
  @ApiUnauthorizedResponse({ description: UNAUTHENTICATED })
  @ApiForbiddenResponse({ description: OWNER_FORBIDDEN })
  @ApiNotFoundResponse({ description: 'NOT_FOUND: unknown or malformed id.' })
  mineOne(
    @Param('id') id: string,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<BlogPostView> {
    return this.blogService.getMine(user.id, id);
  }

  // Public (BLG-02): guests and registered users can browse published posts.
  @Get()
  @ApiOperation({
    summary:
      'List published posts, newest first, optionally filtered by tag (BLG-02) or searched by keyword (BLG-09)',
    description:
      'With q (BLG-09), only posts whose title, a tag or the author name contains the keyword (literal, case-insensitive; the body is not searched), ordered by likes + comments, newest first on a tie. An empty page (total 0) means "no results". q and tag together must both match.',
  })
  @ApiOkResponse({
    description:
      'Returns { items: [{ id, slug, title, author: { id, name }, publishedAt, tags, thumbnail, likeCount, commentCount, excerpt }], page, limit, total }. thumbnail is the URL of the first image (the author picks it with PATCH /api/posts/:id/images/order), or null. excerpt is the start of the body (whitespace collapsed, at most 200 characters, "…" when cut). Drafts, hidden posts and posts by deactivated authors are left out.',
  })
  @ApiBadRequestResponse({
    description: `VALIDATION_FAILED: invalid page or limit (1-100), tag over ${MAX_TAG_LENGTH} characters, q over ${MAX_POST_SEARCH_LENGTH} characters, a repeated tag or q, or an unknown query parameter.`,
  })
  list(@Query() query: ListPostsQueryDto): Promise<Paginated<PostListItem>> {
    return this.blogService.listPublished(query);
  }

  // Public (BLG-02): the post page. Must stay below `mine` so that path is not read as an id.
  // GEN-10: a session is optional; it lets the author and admins see hidden content.
  @Get(':id')
  @UseGuards(OptionalJwtAuthGuard)
  @ApiOperation({
    summary:
      'Open a published post with its body, images, like count and comments (BLG-02)',
    description:
      'No login required. GEN-10: a hidden post opens only for its author and admins (isHidden: true); admins also see hidden comments, and a signed-in reader their own hidden comments (isHidden: true). Everyone else sees neither.',
  })
  @ApiOkResponse({
    description:
      'Returns { id, slug, title, body, author: { id, name }, publishedAt, tags, images: [{ url }], likeCount, commentCount, isHidden, itinerary: { id, title } | null, likedByMe, comments: { items: [{ id, author: { id, name }, body, createdAt, editedAt, isHidden }], page, limit, total } }. Comments are oldest first; page and limit apply to comments. commentCount counts visible comments only. A deactivated commenter is shown as { id: null, name: "Deleted user" } (ACC-12). itinerary (BLG-13) is the linked itinerary while it is PUBLIC, not hidden by moderation and its owner is active, otherwise null. likedByMe (BLG-06) is whether the signed-in viewer has liked the post; false for guests.',
  })
  @ApiBadRequestResponse({
    description:
      'VALIDATION_FAILED: invalid page or limit (1-100), or an unknown query parameter.',
  })
  @ApiNotFoundResponse({
    description:
      'NOT_FOUND: unknown or malformed id, draft, deactivated author, or a hidden post opened by anyone but its author or an admin.',
  })
  getOne(
    @Param('id') id: string,
    @Query() query: PaginationQueryDto,
    @CurrentUser() viewer?: AuthenticatedUser,
  ): Promise<PostDetail> {
    return this.blogService.getPublished(id, query, viewer);
  }

  @Patch(':id')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.TRAVELER)
  @ApiCookieAuth(ACCESS_COOKIE_NAME)
  @ApiOperation({
    summary:
      'Edit your own post: title, body, tags, status or linked itinerary (BLG-04, BLG-13)',
    description:
      'Only the fields sent change. status PUBLISHED publishes a draft, DRAFT unpublishes. publishedAt is set on the first publish and never changes; the slug is kept. itineraryId links an itinerary (bonus BLG-13): one of your own, or a PUBLIC, not hidden one whose owner is active; null unlinks it.',
  })
  @ApiOkResponse({
    description: `Returns the updated post, as POST /api/posts does: ${POST_VIEW_FIELDS}.`,
  })
  @ApiBadRequestResponse({
    description: `VALIDATION_FAILED: no field sent (details.body), a blank or too long title or body (title ${MAX_BLOG_TITLE_LENGTH}, body ${MAX_BLOG_BODY_LENGTH} characters), tags not an array of strings, more than ${MAX_TAGS_PER_POST} distinct tags, a blank tag or one over ${MAX_TAG_LENGTH} characters, status not DRAFT or PUBLISHED, an itineraryId that is not an id or null, or an unknown field.`,
  })
  @ApiUnauthorizedResponse({ description: UNAUTHENTICATED })
  @ApiForbiddenResponse({ description: OWNER_FORBIDDEN })
  @ApiNotFoundResponse({ description: ITINERARY_NOT_LINKABLE })
  update(
    @Param('id') id: string,
    @Body() dto: UpdatePostDto,
    @CurrentUser() current: AuthenticatedUser,
  ): Promise<BlogPostView> {
    if (
      dto.title === undefined &&
      dto.body === undefined &&
      dto.tags === undefined &&
      dto.status === undefined &&
      dto.itineraryId === undefined
    ) {
      throw new BadRequestException({
        statusCode: HttpStatus.BAD_REQUEST,
        code: 'VALIDATION_FAILED',
        message: 'Validation failed',
        details: {
          body: [
            'Provide at least one of title, body, tags, status or itineraryId',
          ],
        },
      });
    }
    return this.blogService.update(current.id, id, dto);
  }

  // Project Description §8.9: PATCH /api/posts/:id/itinerary (BLG-13, bonus). The same update as
  // itineraryId on PATCH /api/posts/:id: the same ownership and linkability rules, one call.
  @Patch(':id/itinerary')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.TRAVELER)
  @ApiCookieAuth(ACCESS_COOKIE_NAME)
  @ApiOperation({
    summary: 'Link or unlink an itinerary on your own post (BLG-13)',
    description:
      'The same operation as itineraryId on PATCH /api/posts/:id: one of your own itineraries, or a PUBLIC, not hidden one whose owner is active; null unlinks it.',
  })
  @ApiOkResponse({
    description: `Returns the updated post, as PATCH /api/posts/:id does: ${POST_VIEW_FIELDS}.`,
  })
  @ApiBadRequestResponse({
    description:
      'VALIDATION_FAILED: itineraryId missing, not an id and not null, or an unknown field.',
  })
  @ApiUnauthorizedResponse({ description: UNAUTHENTICATED })
  @ApiForbiddenResponse({ description: OWNER_FORBIDDEN })
  @ApiNotFoundResponse({ description: ITINERARY_NOT_LINKABLE })
  linkItinerary(
    @Param('id') id: string,
    @Body() dto: LinkPostItineraryDto,
    @CurrentUser() current: AuthenticatedUser,
  ): Promise<BlogPostView> {
    return this.blogService.update(current.id, id, {
      itineraryId: dto.itineraryId,
    });
  }

  @Delete(':id')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.TRAVELER)
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiCookieAuth(ACCESS_COOKIE_NAME)
  @ApiOperation({
    summary: 'Delete your own post (BLG-04)',
    description:
      "Permanent. Also deletes the post's comments, likes and image files. The frontend asks the user to confirm first.",
  })
  @ApiNoContentResponse({ description: 'Deleted.' })
  @ApiUnauthorizedResponse({ description: UNAUTHENTICATED })
  @ApiForbiddenResponse({ description: OWNER_FORBIDDEN })
  @ApiNotFoundResponse({ description: 'NOT_FOUND: unknown or malformed id.' })
  remove(
    @Param('id') id: string,
    @CurrentUser() current: AuthenticatedUser,
  ): Promise<void> {
    return this.blogService.remove(current.id, id);
  }

  // BLG-05: comment on a published post. Comments are listed oldest first on GET /api/posts/:id.
  @Post(':id/comments')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.TRAVELER)
  @HttpCode(HttpStatus.CREATED)
  @ApiCookieAuth(ACCESS_COOKIE_NAME)
  @ApiOperation({ summary: 'Comment on a published post (BLG-05)' })
  @ApiCreatedResponse({
    description:
      'Returns { id, author: { id, name }, body, createdAt, editedAt: null }. The body is stored trimmed and the post commentCount goes up by one in the same transaction.',
  })
  @ApiBadRequestResponse({
    description: `VALIDATION_FAILED: body missing, not a string, empty or whitespace only, over ${MAX_COMMENT_BODY_LENGTH} characters, or an unknown field.`,
  })
  @ApiUnauthorizedResponse({ description: UNAUTHENTICATED })
  @ApiForbiddenResponse({ description: STAFF_FORBIDDEN })
  @ApiNotFoundResponse({
    description:
      'NOT_FOUND: unknown or malformed id, draft, hidden post, or deactivated author.',
  })
  addComment(
    @Param('id') id: string,
    @Body() dto: CreateCommentDto,
    @CurrentUser() current: AuthenticatedUser,
  ): Promise<PostCommentItem> {
    return this.blogService.addComment(id, current.id, dto);
  }

  // BLG-06: like a post once; repeating the request is idempotent and returns 200 unchanged.
  @Post(':id/like')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.TRAVELER)
  @HttpCode(HttpStatus.OK)
  @ApiCookieAuth(ACCESS_COOKIE_NAME)
  @ApiOperation({
    summary: 'Like a published post; a second like changes nothing (BLG-06)',
  })
  @ApiOkResponse({
    description:
      'Returns { postId, liked: true, likeCount }. Liking a post you already liked is idempotent: no new like is stored and likeCount is unchanged.',
  })
  @ApiUnauthorizedResponse({ description: UNAUTHENTICATED })
  @ApiForbiddenResponse({ description: STAFF_FORBIDDEN })
  @ApiNotFoundResponse({
    description:
      'NOT_FOUND: unknown or malformed id, draft, hidden post, or deactivated author.',
  })
  like(
    @Param('id') id: string,
    @CurrentUser() current: AuthenticatedUser,
  ): Promise<LikeState> {
    return this.blogService.like(id, current.id);
  }

  // BLG-06: remove your like. This works even if the post was hidden, unpublished or its
  // author deactivated after you liked it; removing a like that does not exist changes nothing.
  @Delete(':id/like')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.TRAVELER)
  @HttpCode(HttpStatus.OK)
  @ApiCookieAuth(ACCESS_COOKIE_NAME)
  @ApiOperation({ summary: 'Remove your like from a post (BLG-06)' })
  @ApiOkResponse({
    description:
      'Returns { postId, liked: false, likeCount }. likeCount is decremented only if you had liked the post. Your like is removed even if the post has since been hidden, unpublished, or its author deactivated.',
  })
  @ApiUnauthorizedResponse({ description: UNAUTHENTICATED })
  @ApiForbiddenResponse({ description: STAFF_FORBIDDEN })
  @ApiNotFoundResponse({
    description:
      'NOT_FOUND: you have no like on the post and it is unknown, malformed, a draft, hidden, or by a deactivated author.',
  })
  unlike(
    @Param('id') id: string,
    @CurrentUser() current: AuthenticatedUser,
  ): Promise<LikeState> {
    return this.blogService.unlike(id, current.id);
  }
}
