import { Types } from 'mongoose';

import { AccountStatus } from '../users/users.enums';
import { AuthorsService } from './authors.service';

describe('AuthorsService', () => {
  const id = new Types.ObjectId().toHexString();
  const joined = new Date('2026-01-01T00:00:00Z');
  const usersService = { findPublicAuthor: jest.fn() };
  const blogService = { listPublishedByAuthor: jest.fn() };
  const itineraries = { listPublicByOwner: jest.fn() };
  const service = new AuthorsService(
    usersService as never,
    blogService as never,
    itineraries as never,
  );

  beforeEach(() => jest.resetAllMocks());

  it('returns name, join date, posts and itineraries', async () => {
    usersService.findPublicAuthor.mockResolvedValue({
      name: 'Jane',
      status: AccountStatus.ACTIVE,
      createdAt: joined,
    });
    const posts = { items: [], page: 2, limit: 5, total: 0 };
    const trips = { items: [], page: 2, limit: 5, total: 0 };
    blogService.listPublishedByAuthor.mockResolvedValue(posts);
    itineraries.listPublicByOwner.mockResolvedValue(trips);

    await expect(service.getAuthorPage(id, 2, 5)).resolves.toEqual({
      id,
      name: 'Jane',
      joinedAt: joined,
      posts,
      itineraries: trips,
    });
    expect(blogService.listPublishedByAuthor).toHaveBeenCalledWith(id, 2, 5);
    expect(itineraries.listPublicByOwner).toHaveBeenCalledWith(id, 2, 5);
  });

  it.each([
    ['missing', null],
    [
      'deactivated',
      { name: 'X', status: AccountStatus.DEACTIVATED, createdAt: joined },
    ],
  ])('404s for a %s author', async (_label, author) => {
    usersService.findPublicAuthor.mockResolvedValue(author);

    await expect(service.getAuthorPage(id, 1, 10)).rejects.toMatchObject({
      status: 404,
    });
    expect(blogService.listPublishedByAuthor).not.toHaveBeenCalled();
  });
});
