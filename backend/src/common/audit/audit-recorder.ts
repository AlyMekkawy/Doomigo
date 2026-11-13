import type { ClientSession, Types } from 'mongoose';

// GEN-07: how a module that the administration module imports (flights, hotels) writes an
// audit entry without importing it back. The administration module registers a recorder on
// the owning service (ProviderAuditRegistrar); the service calls it inside the transaction
// of the action it audits, so the action and its entry commit together or not at all.
// Values match AuditAction and AuditActorRole in the administration module.
// GEN-07 covers admin actions; the only one flights and hotels record is creating them.
// Payments records LATE_PAYMENT_AUTO_REFUND (SCHEMA.md §7.4 step 6), as SYSTEM.
export type RecordedAuditAction =
  | 'PROVIDER_CREATED'
  | 'LATE_PAYMENT_AUTO_REFUND';

export type RecordedActorRole = 'ADMIN' | 'SYSTEM';

export interface AuditRecord {
  // null with actorRole SYSTEM: no signed-in user started the action.
  actorUserId: string | null;
  actorRole: RecordedActorRole;
  action: RecordedAuditAction;
  // Collection-level name, as in the other entries (e.g. AIRLINE, HOTEL).
  targetType: string;
  targetId: Types.ObjectId;
  // Bounded summary only. Never passwords, tokens or other secrets.
  metadata: Record<string, unknown>;
  ip: string | null;
}

export type AuditRecorder = (
  record: AuditRecord,
  session: ClientSession,
) => Promise<void>;

// The signed-in user behind an audited action, and the request IP.
export interface AuditActor {
  id: string;
  ip: string | null;
}
