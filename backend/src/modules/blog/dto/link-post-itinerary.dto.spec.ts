import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';

import { LinkPostItineraryDto } from './link-post-itinerary.dto';

const errorsOf = async (body: object) =>
  (await validate(plainToInstance(LinkPostItineraryDto, body))).map(
    (error) => error.property,
  );

// BLG-13: PATCH /api/posts/:id/itinerary needs itineraryId: an id links, null unlinks.
describe('LinkPostItineraryDto (BLG-13)', () => {
  it('accepts an id or null', async () => {
    expect(await errorsOf({ itineraryId: '6650f1c2a1b2c3d4e5f60718' })).toEqual(
      [],
    );
    expect(await errorsOf({ itineraryId: null })).toEqual([]);
  });

  it('rejects a missing field or something that is not an id', async () => {
    expect(await errorsOf({})).toEqual(['itineraryId']);
    expect(await errorsOf({ itineraryId: 'nope' })).toEqual(['itineraryId']);
    expect(await errorsOf({ itineraryId: 42 })).toEqual(['itineraryId']);
  });
});
