import { Types } from 'mongoose';

import { Role } from '../enums/shared.enums';
import { hiddenItemsFilter, seesHidden } from './hidden-visibility';

describe('hidden content visibility (GEN-10)', () => {
  const ownerId = new Types.ObjectId();
  const author = { id: ownerId.toString(), role: Role.TRAVELER };
  const other = { id: new Types.ObjectId().toString(), role: Role.TRAVELER };
  const admin = { id: new Types.ObjectId().toString(), role: Role.ADMIN };

  it('shows hidden content only to its author and admins', () => {
    expect(seesHidden(undefined, ownerId)).toBe(false);
    expect(seesHidden(other, ownerId)).toBe(false);
    expect(seesHidden(author, ownerId)).toBe(true);
    expect(seesHidden(admin, ownerId)).toBe(true);
  });

  it('keeps the plain visible-only filter for guests', () => {
    expect(hiddenItemsFilter(undefined, 'authorUserId')).toEqual({
      'moderation.isHidden': false,
    });
  });

  it('adds a signed-in reader’s own hidden items', () => {
    expect(hiddenItemsFilter(other, 'authorUserId')).toEqual({
      $or: [
        { 'moderation.isHidden': false },
        { authorUserId: new Types.ObjectId(other.id) },
      ],
    });
  });

  it('filters nothing out for an admin', () => {
    expect(hiddenItemsFilter(admin, 'authorUserId')).toEqual({});
  });
});
