import { GUARDS_METADATA } from '@nestjs/common/constants';
import { Test, TestingModule } from '@nestjs/testing';

import { PublicItinerariesController } from './public-itineraries.controller';
import { PublicItinerariesService } from './public-itineraries.service';

describe('PublicItinerariesController', () => {
  let controller: PublicItinerariesController;
  const publicItinerariesService = { search: jest.fn() };

  beforeEach(async () => {
    jest.resetAllMocks();
    const module: TestingModule = await Test.createTestingModule({
      controllers: [PublicItinerariesController],
      providers: [
        {
          provide: PublicItinerariesService,
          useValue: publicItinerariesService,
        },
      ],
    }).compile();

    controller = module.get(PublicItinerariesController);
  });

  it('delegates the search with the paging query (ITN-20)', async () => {
    const page = { items: [], page: 1, limit: 10, total: 0 };
    publicItinerariesService.search.mockResolvedValue(page);

    await expect(controller.search({ page: 1, limit: 10 })).resolves.toBe(page);
    expect(publicItinerariesService.search).toHaveBeenCalledWith({
      page: 1,
      limit: 10,
    });
  });

  it('has no guard, so guests can search', () => {
    expect(
      Reflect.getMetadata(GUARDS_METADATA, PublicItinerariesController),
    ).toBeUndefined();
    expect(
      Reflect.getMetadata(
        GUARDS_METADATA,
        PublicItinerariesController.prototype.search,
      ),
    ).toBeUndefined();
  });
});
