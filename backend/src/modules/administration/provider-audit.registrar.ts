import { Injectable } from '@nestjs/common';

import type {
  AuditRecorder,
  RecordedActorRole,
  RecordedAuditAction,
} from '../../common/audit/audit-recorder';
import { FlightsService } from '../flights/flights.service';
import { HotelsService } from '../hotels/hotels.service';
import { PaymentsService } from '../payments/payments.service';
import { AuditAction, AuditActorRole } from './administration.enums';
import { AuditService } from './audit.service';

// The string values flights and hotels send, mapped onto the enums. Typed as a full Record,
// so a value missing here, or renamed in the enum, fails to compile.
const ACTIONS: Record<RecordedAuditAction, AuditAction> = {
  PROVIDER_CREATED: AuditAction.PROVIDER_CREATED,
  LATE_PAYMENT_AUTO_REFUND: AuditAction.LATE_PAYMENT_AUTO_REFUND,
};

const ROLES: Record<RecordedActorRole, AuditActorRole> = {
  ADMIN: AuditActorRole.ADMIN,
  SYSTEM: AuditActorRole.SYSTEM,
};

// GEN-07: flights and hotels cannot import this module (it imports theirs), so they audit
// through a recorder registered here, as GEN-10 does with onContentRemoved. Registered while
// the app starts, before any request. The recorder writes with the caller's session, so the
// entry commits or rolls back with the action. Payments (imported by the booking modules this
// module imports) registers the same way for LATE_PAYMENT_AUTO_REFUND.
@Injectable()
export class ProviderAuditRegistrar {
  constructor(
    auditService: AuditService,
    flightsService: FlightsService,
    hotelsService: HotelsService,
    paymentsService: PaymentsService,
  ) {
    const record: AuditRecorder = (entry, session) =>
      auditService.record(
        {
          ...entry,
          action: ACTIONS[entry.action],
          actorRole: ROLES[entry.actorRole],
        },
        session,
      );
    flightsService.onAudit(record);
    hotelsService.onAudit(record);
    paymentsService.onAudit(record);
  }
}
