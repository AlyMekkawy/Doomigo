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
