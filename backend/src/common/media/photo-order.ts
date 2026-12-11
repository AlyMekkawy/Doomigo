import type { Types } from 'mongoose';

/**
 * `images` rearranged to follow `order` (their ids), or null unless `order` names each of them
 * exactly once. The first image is the cover (search results, story thumbnails).
 */
export function orderImages<T extends { _id: Types.ObjectId }>(
  images: T[],
  order: string[],
): T[] | null {
  if (order.length !== images.length || new Set(order).size !== order.length) {
    return null;
  }
  const byId = new Map(images.map((image) => [image._id.toString(), image]));
  const ordered = order.map((id) => byId.get(id));
  return ordered.every((image) => image !== undefined) ? ordered : null;
}
