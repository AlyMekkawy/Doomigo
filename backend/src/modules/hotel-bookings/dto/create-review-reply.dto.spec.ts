import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';

import { MAX_REVIEW_REPLY_LENGTH } from '../../../config/business.constants';
import { CreateReviewReplyDto } from './create-review-reply.dto';

const check = async (plain: Record<string, unknown>) => {
  const dto = plainToInstance(CreateReviewReplyDto, plain);
  const errors = await validate(dto, {
    whitelist: true,
    forbidNonWhitelisted: true,
  });
  return { dto, fields: errors.map((error) => error.property) };
};

// HTL-26: the hotel moderator's reply.
describe('CreateReviewReplyDto (HTL-26)', () => {
  it('trims the reply', async () => {
    const { dto, fields } = await check({ text: '  Thank you!  ' });

    expect(fields).toEqual([]);
    expect(dto.text).toBe('Thank you!');
  });

  it('accepts a reply of exactly the maximum length', async () => {
    expect(
      (await check({ text: 'x'.repeat(MAX_REVIEW_REPLY_LENGTH) })).fields,
    ).toEqual([]);
  });

  it.each([
    [{}, 'text'],
    [{ text: null }, 'text'],
    [{ text: '' }, 'text'],
    [{ text: '   ' }, 'text'],
    [{ text: 42 }, 'text'],
    [{ text: 'x'.repeat(MAX_REVIEW_REPLY_LENGTH + 1) }, 'text'],
    [{ text: 'Thanks', rating: 5 }, 'rating'],
  ])('rejects %j on %s', async (body, field) => {
    expect((await check(body)).fields).toEqual([field]);
  });
});
