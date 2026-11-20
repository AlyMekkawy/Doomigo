import type { ClientSession, Types } from 'mongoose';

// GEN-09 / GEN-10: what the administration module needs from the module that owns a
// reportable item (post, comment, review, itinerary). Administration never touches those
// collections itself (ARCHITECTURE.md §3).
export interface ModerationTarget {
  id: Types.ObjectId;
  ownerId: Types.ObjectId;
  // Short text shown in the report list and the audit trail (cut to the report limit by the caller).
  excerpt: string;
  isHidden: boolean;
  // A regular user can open it now (post published, itinerary PUBLIC, not hidden), so it can be reported.
  isReportable: boolean;
  // ACC-11: owner-only (a PRIVATE itinerary), so admins may not hide or delete it; it is treated
  // as unknown. Unset for every other type.
  isPrivate?: boolean;
}

// Returned by a moderation delete: cleanup (e.g. stored image files) to run once the
// surrounding transaction has committed. Best effort, must never throw.
export interface ModerationDeleteResult {
  afterCommit?: () => Promise<void>;
}

export interface ModerationHideInput {
  adminId: string;
  reason?: string | null;
}

// GEN-10 / SCHEMA §9: items deleted outside an admin action (by their own author, or along
// with a deleted parent, e.g. a post's comments). Values match ReportTargetType.
export type RemovedContentType =
  'BLOG_POST' | 'COMMENT' | 'REVIEW' | 'ITINERARY';

export interface RemovedContent {
  type: RemovedContentType;
  ids: Types.ObjectId[];
}

// Registered by the administration module (ContentReportsService) on the owning services, so
// they can close the OPEN reports on what they delete without importing that module (which
// imports them). Runs inside the deleting transaction, so the delete and the report updates
// commit together (SCHEMA §10.1).
export type ContentRemovedHandler = (
  removed: RemovedContent[],
  session: ClientSession,
) => Promise<void>;

// Implemented by the owning services; see ContentModerationService for the lookup by type.
export interface ModerationAdapter {
  // The item as an admin sees it (hidden included); null if it does not exist.
  find(id: string, session?: ClientSession): Promise<ModerationTarget | null>;
  // Returns false if the item was already hidden or no longer exists.
  hide(
    id: string,
    input: ModerationHideInput,
    session: ClientSession,
  ): Promise<boolean>;
  // Returns null if the item no longer exists.
  remove(
    id: string,
    session: ClientSession,
  ): Promise<ModerationDeleteResult | null>;
}
