import { Types } from 'mongoose';
import { orderImages } from './photo-order';

describe('orderImages', () => {
  const [a, b, c] = [1, 2, 3].map(() => ({ _id: new Types.ObjectId() }));
  const id = (image: { _id: Types.ObjectId }) => image._id.toString();

  it('follows the order given', () => {
    expect(orderImages([a, b, c], [id(c), id(a), id(b)])).toEqual([c, a, b]);
  });

  it('refuses a missing, repeated or unknown id', () => {
    expect(orderImages([a, b, c], [id(a), id(b)])).toBeNull();
    expect(orderImages([a, b, c], [id(a), id(a), id(b)])).toBeNull();
    expect(
      orderImages([a, b], [id(a), new Types.ObjectId().toString()]),
    ).toBeNull();
  });
});
