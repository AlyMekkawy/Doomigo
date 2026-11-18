import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';

import { MAX_REVIEW_TEXT_LENGTH } from '../../../config/business.constants';
import { CreateReviewDto } from './create-review.dto';
import { UpdateReviewDto } from './update-review.dto';

const check = async <T extends object>(
  cls: new () => T,
  plain: Record<string, unknown>,
) => {
  const dto = plainToInstance(cls, plain);
  const errors = await validate(dto, {
    whitelist: true,
    forbidNonWhitelisted: true,
  });
  return { dto, fields: errors.map((error) => error.property) };
};

// HTL-23: "one rating (1-5) and an optional review (max 1000 characters)".
describe('CreateReviewDto (HTL-23)', () => {
  it('accepts a rating with a review and trims the review', async () => {
    const { dto, fields } = await check(CreateReviewDto, {
      rating: 4,
      text: '  Lovely stay  ',
    });

    expect(fields).toEqual([]);
    expect(dto).toMatchObject({ rating: 4, text: 'Lovely stay' });
  });

  it.each([1, 5])('accepts the rating %d with no review', async (rating) => {
    const { dto, fields } = await check(CreateReviewDto, { rating });

    expect(fields).toEqual([]);
    expect(dto.text).toBeUndefined();
  });

  it.each(['', '   ', null])(
    'treats the review %p as no written review',
    async (text) => {
      const { dto, fields } = await check(CreateReviewDto, { rating: 3, text });

      expect(fields).toEqual([]);
      expect(dto.text).toBeNull();
    },
  );

  it.each([0, 6, 2.5, '4', null, undefined, -1])(
    'rejects the rating %p',
    async (rating) => {
      const { fields } = await check(CreateReviewDto, { rating });

      expect(fields).toEqual(['rating']);
    },
  );

  it(`accepts a review of exactly ${MAX_REVIEW_TEXT_LENGTH} characters and rejects one more`, async () => {
    const atLimit = await check(CreateReviewDto, {
      rating: 5,
      text: 'a'.repeat(MAX_REVIEW_TEXT_LENGTH),
    });
    const overLimit = await check(CreateReviewDto, {
      rating: 5,
      text: 'a'.repeat(MAX_REVIEW_TEXT_LENGTH + 1),
    });

    expect(atLimit.fields).toEqual([]);
    expect(overLimit.fields).toEqual(['text']);
  });

  it('counts the length after trimming', async () => {
    const { fields } = await check(CreateReviewDto, {
      rating: 5,
      text: `  ${'a'.repeat(MAX_REVIEW_TEXT_LENGTH)}  `,
    });

    expect(fields).toEqual([]);
  });

  it('rejects a review that is not a string', async () => {
    const { fields } = await check(CreateReviewDto, { rating: 5, text: 42 });

    expect(fields).toEqual(['text']);
  });

  it('rejects unknown fields (the hotel comes from the reservation)', async () => {
    const { fields } = await check(CreateReviewDto, {
      rating: 5,
      hotelId: '507f1f77bcf86cd799439011',
    });

    expect(fields).toEqual(['hotelId']);
  });
});

describe('UpdateReviewDto (HTL-23)', () => {
  it('accepts a rating alone and leaves the text untouched', async () => {
    const { dto, fields } = await check(UpdateReviewDto, { rating: 2 });

    expect(fields).toEqual([]);
    expect(dto).toEqual({ rating: 2 });
  });

  it('accepts a text alone, trimmed', async () => {
    const { dto, fields } = await check(UpdateReviewDto, { text: ' Better ' });

    expect(fields).toEqual([]);
    expect(dto).toEqual({ text: 'Better' });
  });

  it.each(['', '  ', null])(
    'turns the text %p into null (removes the written review)',
    async (text) => {
      const { dto, fields } = await check(UpdateReviewDto, { text });

      expect(fields).toEqual([]);
      expect(dto.text).toBeNull();
    },
  );

  it('accepts an empty body here (ReviewsController rejects it)', async () => {
    const { fields } = await check(UpdateReviewDto, {});

    expect(fields).toEqual([]);
  });

  it.each([0, 6, 3.5, '5', null])('rejects the rating %p', async (rating) => {
    const { fields } = await check(UpdateReviewDto, { rating });

    expect(fields).toEqual(['rating']);
  });

  it('rejects a text over the limit and unknown fields', async () => {
    const { fields } = await check(UpdateReviewDto, {
      text: 'a'.repeat(MAX_REVIEW_TEXT_LENGTH + 1),
      hotelBookingId: '507f1f77bcf86cd799439011',
    });

    expect(fields.sort()).toEqual(['hotelBookingId', 'text']);
  });
});
