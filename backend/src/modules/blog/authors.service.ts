import { Injectable, HttpStatus, NotFoundException } from '@nestjs/common';

import type { Paginated } from '../../common/dto/pagination-query.dto';
import { PublicItinerariesService } from '../itineraries/public-itineraries.service';
import type { PublicItinerarySummary } from '../itineraries/public-itineraries.service';
import { AccountStatus } from '../users/users.enums';
import { UsersService } from '../users/users.service';
import { BlogService } from './blog.service';
import type { PostListItem } from './blog.service';

// BLG-12: what a stranger sees on an author's page. No email, no role.
export interface AuthorPage {
  id: string;
  name: string;
  joinedAt: Date;
  posts: Paginated<PostListItem>;
  itineraries: Paginated<PublicItinerarySummary>;
}

export const authorNotFound = () =>
  new NotFoundException({
    statusCode: HttpStatus.NOT_FOUND,
    code: 'NOT_FOUND',
    message: 'Author not found',
  });

@Injectable()
export class AuthorsService {
  constructor(
    private readonly usersService: UsersService,
    private readonly blogService: BlogService,
    private readonly publicItinerariesService: PublicItinerariesService,
  ) {}

  // Unknown, malformed or deactivated (ACC-12) authors are all 404.
  async getAuthorPage(
    id: string,
    page: number,
    limit: number,
  ): Promise<AuthorPage> {
    const author = await this.usersService.findPublicAuthor(id);
    if (!author || author.status === AccountStatus.DEACTIVATED) {
      throw authorNotFound();
    }

    const [posts, itineraries] = await Promise.all([
      this.blogService.listPublishedByAuthor(id, page, limit),
      this.publicItinerariesService.listPublicByOwner(id, page, limit),
    ]);
    return {
      id,
      name: author.name,
      joinedAt: author.createdAt,
      posts,
      itineraries,
    };
  }
}
