import { Test, TestingModule } from '@nestjs/testing';

import { Role } from '../../common/enums/shared.enums';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { FavouritesController } from './favourites.controller';
import { FavouriteTargetType } from './favourites.enums';
import { FavouritesService } from './favourites.service';

describe('FavouritesController', () => {
  let controller: FavouritesController;
  const favouritesService = {
    add: jest.fn(),
    remove: jest.fn(),
    list: jest.fn(),
  };
  const user = { id: 'user-id', role: Role.TRAVELER, sessionId: 'session-id' };

  beforeEach(async () => {
    jest.resetAllMocks();
    const module: TestingModule = await Test.createTestingModule({
      controllers: [FavouritesController],
      providers: [{ provide: FavouritesService, useValue: favouritesService }],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({ canActivate: () => true })
      .overrideGuard(RolesGuard)
      .useValue({ canActivate: () => true })
      .compile();
    controller = module.get(FavouritesController);
  });

  it('saves for the signed-in user (BON-02)', async () => {
    const saved = { targetType: FavouriteTargetType.HOTEL, targetId: 'h1' };
    favouritesService.add.mockResolvedValue(saved);

    await expect(
      controller.add({ targetType: FavouriteTargetType.HOTEL, targetId: 'h1' }, user),
    ).resolves.toBe(saved);
    expect(favouritesService.add).toHaveBeenCalledWith('user-id', 'HOTEL', 'h1');
  });

  it("lists the signed-in user's favourites (BON-02)", async () => {
    const query = { page: 1, limit: 10, type: FavouriteTargetType.ITINERARY };
    favouritesService.list.mockResolvedValue({ items: [] });

    await controller.list(query, user);

    expect(favouritesService.list).toHaveBeenCalledWith('user-id', query);
  });

  it("removes from the signed-in user's favourites (BON-02)", async () => {
    favouritesService.remove.mockResolvedValue(undefined);

    await controller.remove(
      { targetType: FavouriteTargetType.ITINERARY, targetId: 'i1' },
      user,
    );

    expect(favouritesService.remove).toHaveBeenCalledWith('user-id', 'ITINERARY', 'i1');
  });
});
