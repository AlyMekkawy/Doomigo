import { Types } from 'mongoose';

import { BlogPostStatus } from '../modules/blog/blog.enums';
import {
  BudgetCategory,
  TransportMode,
  Visibility,
} from '../modules/itineraries/itineraries.enums';
import {
  AnyModel,
  SeedReport,
  addDays,
  insertOnly,
  requireIds,
  seedId,
  utcDateString,
} from './seed.utils';

const POST_SLUG = 'cairo-to-dubai-first-trip-seed';

export const seedCommunity = async (
  models: {
    BlogPost: AnyModel;
    Comment: AnyModel;
    Like: AnyModel;
    Itinerary: AnyModel;
    Country: AnyModel;
    City: AnyModel;
    Attraction: AnyModel;
  },
  users: {
    traveler: Types.ObjectId;
    airlineModerator: Types.ObjectId;
    hotelModerator: Types.ObjectId;
  },
  report: SeedReport,
) => {
  await requireIds(models.Country, ['EG', 'AE'], 'itinerary test data');
  await requireIds(models.City, ['cairo', 'dubai'], 'itinerary test data');
  await requireIds(
    models.Attraction,
    ['att-1', 'att-2'],
    'itinerary test data',
  );

  const postId = (
    await insertOnly(
      models.BlogPost,
      { slug: POST_SLUG },
      {
        authorUserId: users.traveler,
        title: 'Cairo to Dubai: my first trip (seed)',
        slug: POST_SLUG,
        body: 'Seeded test post. Three days between the pyramids and the desert skyline.',
        status: BlogPostStatus.PUBLISHED,
        publishedAt: new Date(),
        tags: ['cairo', 'dubai', 'travel-tips'],
      },
      report,
    )
  )._id;

  // Counters change only when the comment or like was actually inserted.
  const comment = await insertOnly(
    models.Comment,
    { _id: seedId('comment:cairo-to-dubai') },
    {
      _id: seedId('comment:cairo-to-dubai'),
      postId,
      authorUserId: users.hotelModerator,
      body: 'Seeded test comment. Glad you enjoyed Cairo!',
    },
    report,
  );
  if (comment.inserted) {
    await models.BlogPost.updateOne(
      { _id: postId },
      { $inc: { commentCount: 1 } },
      { timestamps: false },
    );
  }

  const like = await insertOnly(
    models.Like,
    { postId, userId: users.airlineModerator },
    { postId, userId: users.airlineModerator },
    report,
  );
  if (like.inserted) {
    await models.BlogPost.updateOne(
      { _id: postId },
      { $inc: { likeCount: 1 } },
      { timestamps: false },
    );
  }

  const itineraryId = seedId('itinerary:cairo-to-dubai');
  await insertOnly(
    models.Itinerary,
    { _id: itineraryId },
    {
      _id: itineraryId,
      ownerUserId: users.traveler,
      title: 'Three days: Cairo to Dubai (seed)',
      description: 'Seeded public itinerary.',
      countryIds: ['EG', 'AE'],
      startDate: addDays(utcDateString(new Date()), 14),
      visibility: Visibility.PUBLIC,
      publishedAt: new Date(),
      displayCurrency: 'EGP',
      days: [
        {
          cityId: 'cairo',
          notes: 'Pyramids day.',
          activities: [
            {
              title: 'Giza Pyramids and Sphinx',
              attractionId: 'att-1',
              startTime: '09:00',
            },
          ],
          budgetEntries: [
            {
              category: BudgetCategory.FOOD,
              description: 'Koshary lunch',
              amountMinor: 30000,
              currency: 'EGP',
            },
          ],
        },
        {
          cityId: 'cairo',
          notes: 'Old Cairo.',
          activities: [
            { title: 'Khan el-Khalili bazaar walk', startTime: '16:00' },
          ],
          budgetEntries: [
            {
              category: BudgetCategory.LOCAL_TRANSPORT,
              description: 'Taxis',
              amountMinor: 50000,
              currency: 'EGP',
            },
          ],
        },
        {
          cityId: 'dubai',
          notes: 'Skyline evening.',
          activities: [
            {
              title: 'Burj Khalifa observation deck',
              attractionId: 'att-2',
              startTime: '18:00',
            },
          ],
          budgetEntries: [
            {
              category: BudgetCategory.ACTIVITY,
              description: 'Observation deck ticket',
              amountMinor: 18000,
              currency: 'AED',
            },
          ],
        },
      ],
      transportCosts: [
        {
          fromCityId: 'cairo',
          toCityId: 'dubai',
          mode: TransportMode.FLIGHT,
          description: 'One-way economy',
          amountMinor: 18000,
          currency: 'USD',
        },
      ],
    },
    report,
  );
};
