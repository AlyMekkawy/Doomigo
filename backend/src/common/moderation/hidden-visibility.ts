import { Types } from 'mongoose';

import { Role } from '../enums/shared.enums';

// Who is reading a public page: the signed-in user (OptionalJwtAuthGuard) or a guest.
export type Viewer = { id: string; role: Role } | undefined;

// GEN-10: "Hidden content is visible only to its author and admins."
export const seesHidden = (
  viewer: Viewer,
  ownerId: string | Types.ObjectId,
): boolean =>
  viewer !== undefined &&
  (viewer.role === Role.ADMIN || viewer.id === ownerId.toString());

// The same rule as a query condition on a list of items (comments, reviews) whose author is
// stored in `authorField`: guests see the visible ones (the filter they always had), a signed-in
// viewer also their own hidden ones, an admin every one.
export const hiddenItemsFilter = (
  viewer: Viewer,
  authorField: string,
): Record<string, unknown> => {
  if (viewer?.role === Role.ADMIN) return {};
  if (!viewer) return { 'moderation.isHidden': false };
  return {
    $or: [
      { 'moderation.isHidden': false },
      { [authorField]: new Types.ObjectId(viewer.id) },
    ],
  };
};
