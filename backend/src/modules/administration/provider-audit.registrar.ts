import { Injectable } from '@nestjs/common';

import type {
  AuditRecorder,
  RecordedActorRole,
  RecordedAuditAction,
} from '../../common/audit/audit-recorder';
import { FlightsService } from '../flights/flights.service';
import { HotelsService } from '../hotels/hotels.service';
import { AuditAction, AuditActorRole } from './administration.enums';
import { AuditService } from './audit.service';

// The string values flights and hotels send, mapped onto the enums. Typed as a full Record,
// so a value missing here, or renamed in the enum, fails to compile.
const ACTIONS: Record<RecordedAuditAction, AuditAction> = {
  PROVIDER_CREATED: AuditAction.PROVIDER_CREATED,
  FLIGHT_SCHEDULE_CHANGED: AuditAction.FLIGHT_SCHEDULE_CHANGED,
};

const ROLES: Record<RecordedActorRole, AuditActorRole> = {
  ADMIN: AuditActorRole.ADMIN,
  AIRLINE_MODERATOR: AuditActorRole.AIRLINE_MODERATOR,
  SYSTEM: AuditActorRole.SYSTEM,
};

// GEN-07: flights and hotels cannot import this module (it imports theirs), so they audit
// through a recorder registered here, as GEN-10 does with onContentRemoved. Registered while
// the app starts, before any request. The recorder writes with the caller's session, so the
// entry commits or rolls back with the action.
@Injectable()
export class ProviderAuditRegistrar {
  constructor(
    auditService: AuditService,
    flightsService: FlightsService,
    hotelsService: HotelsService,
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
  }
}
