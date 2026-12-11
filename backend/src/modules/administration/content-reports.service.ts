import {
  ConflictException,
  ForbiddenException,
  HttpStatus,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import {
  ClientSession,
  Connection,
  Model,
  Types,
  isValidObjectId,
} from 'mongoose';

import { withTransaction } from '../../common/database/with-transaction';
import type { Paginated } from '../../common/dto/pagination-query.dto';
import type {
  ModerationAdapter,
  ModerationDeleteResult,
  ModerationTarget,
  RemovedContent,
} from '../../common/moderation/moderation-target';
import { MAX_REPORT_EXCERPT_LENGTH } from '../../config/business.constants';
import { BlogService } from '../blog/blog.service';
import { HotelBookingsService } from '../hotel-bookings/hotel-bookings.service';
import { ItinerariesService } from '../itineraries/itineraries.service';
import { NotificationType } from '../notifications/notifications.enums';
import { NotificationsService } from '../notifications/notifications.service';
import { AccountStatus } from '../users/users.enums';
import { UsersService } from '../users/users.service';
import {
  AuditAction,
  AuditActorRole,
  ReportReason,
  ReportStatus,
  ReportTargetType,
  ResolutionAction,
} from './administration.enums';
import { AuditService } from './audit.service';
import type { CreateReportDto } from './dto/create-report.dto';
import type { ListReportsQueryDto } from './dto/list-reports-query.dto';
import { ContentReport } from './schemas/content-report.schema';

export interface ReportView {
  id: string;
  targetType: ReportTargetType;
  targetId: string;
  targetOwnerId: string;
  targetExcerpt: string;
  reason: ReportReason;
  details: string | null;
  status: ReportStatus;
  reporterUserId: string;
  resolutionAction: ResolutionAction | null;
  resolutionNote: string | null;
  reviewedBy: string | null;
  reviewedAt: Date | null;
  createdAt: Date;
}

// GEN-10: the admin queue names the people involved; their ids stay for the audit trail.
export interface AdminReportView extends ReportView {
  reporterName: string | null;
  targetOwnerName: string | null;
  reviewerName: string | null;
}

interface StoredReport {
  _id: Types.ObjectId;
  targetType: ReportTargetType;
  targetId: Types.ObjectId;
  targetOwnerId: Types.ObjectId;
  targetExcerpt: string;
  reason: ReportReason;
  details?: string;
  status: ReportStatus;
  reporterUserId: Types.ObjectId;
  resolutionAction?: ResolutionAction | null;
  resolutionNote?: string | null;
  reviewedBy?: Types.ObjectId | null;
  reviewedAt?: Date | null;
  createdAt: Date;
}

export interface Actor {
  id: string;
  ip?: string | null;
}

type Removal = ResolutionAction.HIDDEN | ResolutionAction.DELETED;

const MONGO_DUPLICATE_KEY = 11000;

const notFound = (message: string) =>
  new NotFoundException({
    statusCode: HttpStatus.NOT_FOUND,
    code: 'NOT_FOUND',
    message,
  });

const toView = (report: StoredReport): ReportView => ({
  id: report._id.toString(),
  targetType: report.targetType,
  targetId: report.targetId.toString(),
  targetOwnerId: report.targetOwnerId.toString(),
  targetExcerpt: report.targetExcerpt,
  reason: report.reason,
  details: report.details ?? null,
  status: report.status,
  reporterUserId: report.reporterUserId.toString(),
  resolutionAction: report.resolutionAction ?? null,
  resolutionNote: report.resolutionNote ?? null,
  reviewedBy: report.reviewedBy ? report.reviewedBy.toString() : null,
  reviewedAt: report.reviewedAt ?? null,
  createdAt: report.createdAt,
});

const excerptOf = (text: string): string =>
  text.length > MAX_REPORT_EXCERPT_LENGTH
    ? text.slice(0, MAX_REPORT_EXCERPT_LENGTH)
    : text;

// GEN-09 (report content) and GEN-10 (admin review and moderation). The content itself
// belongs to other modules; this service reaches it only through their exported services.
@Injectable()
export class ContentReportsService {
  private readonly logger = new Logger(ContentReportsService.name);
  private readonly adapters: Record<ReportTargetType, ModerationAdapter>;

  constructor(
    @InjectModel(ContentReport.name)
    private readonly reportModel: Model<ContentReport>,
    private readonly auditService: AuditService,
    private readonly notificationsService: NotificationsService,
    @InjectConnection() private readonly connection: Connection,
    private readonly usersService: UsersService,
    blogService: BlogService,
    hotelBookingsService: HotelBookingsService,
    itinerariesService: ItinerariesService,
  ) {
    // SCHEMA §9: content deleted by its author (or along with a deleted post) resolves its
    // OPEN reports, inside the deleting transaction.
    const closeReports = (removed: RemovedContent[], session: ClientSession) =>
      this.closeReportsOnRemovedContent(removed, session);
    blogService.onContentRemoved(closeReports);
    itinerariesService.onContentRemoved(closeReports);
    hotelBookingsService.onContentRemoved(closeReports);

    this.adapters = {
      [ReportTargetType.BLOG_POST]: {
        find: (id) => blogService.findPostForModeration(id),
        hide: (id, input, session) => blogService.hidePost(id, input, session),
        remove: (id, session) =>
          blogService.removePostForModeration(id, session),
      },
      [ReportTargetType.COMMENT]: {
        find: (id) => blogService.findCommentForModeration(id),
        hide: (id, input, session) =>
          blogService.hideComment(id, input, session),
        remove: (id, session) =>
          blogService.removeCommentForModeration(id, session),
      },
      [ReportTargetType.REVIEW]: {
        find: (id) => hotelBookingsService.findReviewForModeration(id),
        hide: (id, input, session) =>
          hotelBookingsService.hideReview(id, input, session),
        remove: (id, session) =>
          hotelBookingsService.removeReviewForModeration(id, session),
      },
      [ReportTargetType.ITINERARY]: {
        find: (id) => itinerariesService.findForModeration(id),
        hide: (id, input, session) =>
          itinerariesService.hideForModeration(id, input, session),
        remove: (id, session) =>
          itinerariesService.removeForModeration(id, session),
      },
    };
  }

  // GEN-09: a registered user reports an item they can see, other than their own, at most
  // once per item: the unique index covers every report, open or resolved, so reporting the
  // same item again (also after a dismissal) is 409. Unknown, hidden and not-public items are
  // the same 404.
  async createReport(
    userId: string,
    dto: CreateReportDto,
  ): Promise<ReportView> {
    const target = await this.adapters[dto.targetType].find(dto.targetId);
    if (!target || !target.isReportable) throw notFound('Content not found');
    // ACC-12: a deactivated user's posts and public itineraries are hidden from other users.
    // (Their comments and reviews stay visible as "Deleted user", so those stay reportable.)
    if (
      (dto.targetType === ReportTargetType.BLOG_POST ||
        dto.targetType === ReportTargetType.ITINERARY) &&
      !(await this.isActiveUser(target.ownerId))
    ) {
      throw notFound('Content not found');
    }

    if (target.ownerId.toString() === userId) {
      throw new ForbiddenException({
        statusCode: HttpStatus.FORBIDDEN,
        code: 'CANNOT_REPORT_OWN_CONTENT',
        message: 'You cannot report your own content',
      });
    }

    try {
      const created = await this.reportModel.create({
        reporterUserId: new Types.ObjectId(userId),
        targetType: dto.targetType,
        targetId: target.id,
        targetOwnerId: target.ownerId,
        targetExcerpt: excerptOf(target.excerpt),
        reason: dto.reason,
        details: dto.details,
      });
      return toView(created.toObject() as unknown as StoredReport);
    } catch (error) {
      if ((error as { code?: number }).code === MONGO_DUPLICATE_KEY) {
        throw new ConflictException({
          statusCode: HttpStatus.CONFLICT,
          code: 'ALREADY_REPORTED',
          message: 'You have already reported this content',
        });
      }
      throw error;
    }
  }

  // GEN-07: what each report was about, to name it in the audit log.
  async findExcerptsByIds(ids: string[]): Promise<Map<string, string>> {
    const rows = await this.reportModel
      .find(
        { _id: { $in: ids.filter((id) => isValidObjectId(id)) } },
        { targetExcerpt: 1 },
      )
      .lean<{ _id: Types.ObjectId; targetExcerpt: string }[]>()
      .exec();
    return new Map(rows.map((row) => [row._id.toString(), row.targetExcerpt]));
  }

  // GEN-10: open reports by default, newest first.
  async listReports(
    query: ListReportsQueryDto,
  ): Promise<Paginated<AdminReportView>> {
    const filter: Record<string, unknown> = { status: query.status };
    if (query.targetType) filter.targetType = query.targetType;

    const [rows, total] = await Promise.all([
      this.reportModel
        .find(filter)
        .sort({ createdAt: -1, _id: -1 })
        .skip((query.page - 1) * query.limit)
        .limit(query.limit)
        .lean<StoredReport[]>()
        .exec(),
      this.reportModel.countDocuments(filter).exec(),
    ]);
    return {
      items: await this.withNames(rows.map(toView)),
      page: query.page,
      limit: query.limit,
      total,
    };
  }

  // GEN-10: dismiss the report, or hide / delete the reported content. Hiding or deleting
  // resolves the other OPEN reports on the same item with the same action.
  async resolveReport(
    admin: Actor,
    reportId: string,
    action: ResolutionAction,
    note?: string,
  ): Promise<AdminReportView> {
    if (!isValidObjectId(reportId)) throw notFound('Report not found');

    const { view, afterCommit, notifyOwner } = await withTransaction(
      this.connection,
      async (session) => {
        const report = await this.reportModel
          .findOne({ _id: reportId, status: ReportStatus.OPEN }, null, {
            session,
          })
          .lean<StoredReport>()
          .exec();
        if (!report) {
          const exists = await this.reportModel
            .exists({ _id: reportId })
            .session(session)
            .exec();
          if (!exists) throw notFound('Report not found');
          throw new ConflictException({
            statusCode: HttpStatus.CONFLICT,
            code: 'INVALID_STATE_TRANSITION',
            message: 'This report has already been resolved',
          });
        }

        let effective = action;
        let afterCommit: ModerationDeleteResult['afterCommit'];
        let notifyOwner: { ownerId: Types.ObjectId; action: Removal } | null =
          null;

        if (action === ResolutionAction.DISMISSED) {
          await this.reportModel
            .updateOne(
              { _id: report._id },
              this.resolution(effective, admin.id, note),
              { session },
            )
            .exec();
        } else {
          // ACC-11: an itinerary reported while public that its owner has since made private is
          // theirs alone again; the report can only be dismissed.
          const target = await this.adapters[report.targetType].find(
            report.targetId.toString(),
          );
          if (target?.isPrivate) {
            throw new ConflictException({
              statusCode: HttpStatus.CONFLICT,
              code: 'INVALID_STATE_TRANSITION',
              message:
                'This itinerary is now private; the report can only be dismissed',
            });
          }
          const outcome = await this.removeContent(
            report.targetType,
            report.targetId.toString(),
            action,
            admin,
            note,
            session,
            target ?? undefined,
            // Audited just below, with the admin's own resolution.
            report._id,
          );
          effective = outcome.effective;
          afterCommit = outcome.afterCommit;
          if (outcome.applied) {
            notifyOwner = {
              ownerId: report.targetOwnerId,
              action: effective as Removal,
            };
          }
        }

        await this.auditService.record(
          {
            actorUserId: admin.id,
            actorRole: AuditActorRole.ADMIN,
            action: AuditAction.REPORT_RESOLVED,
            targetType: 'CONTENT_REPORT',
            targetId: report._id,
            metadata: {
              action: effective,
              contentType: report.targetType,
              contentId: report.targetId.toString(),
              ...(note && { note }),
            },
            ip: admin.ip ?? null,
          },
          session,
        );

        const resolved = await this.reportModel
          .findById(report._id, null, { session })
          .lean<StoredReport>()
          .exec();
        return {
          view: toView(resolved as StoredReport),
          afterCommit,
          notifyOwner,
        };
      },
    );

    await this.finish(afterCommit, notifyOwner, view.targetType);
    const [named] = await this.withNames([view]);
    return named;
  }

  private async withNames(views: ReportView[]): Promise<AdminReportView[]> {
    const users = await this.usersService.findSummariesByIds(
      views.flatMap((v) => [
        v.reporterUserId,
        v.targetOwnerId,
        v.reviewedBy ?? '',
      ]),
    );
    const name = (id: string | null) =>
      id ? (users.get(id)?.name ?? null) : null;
    return views.map((v) => ({
      ...v,
      reporterName: name(v.reporterUserId),
      targetOwnerName: name(v.targetOwnerId),
      reviewerName: name(v.reviewedBy),
    }));
  }

  // GEN-10: an admin hides or deletes any item directly, with or without a report.
  async moderateContent(
    admin: Actor,
    type: ReportTargetType,
    id: string,
    action: Removal,
    reason?: string,
  ): Promise<void> {
    const { outcome, ownerId } = await withTransaction(
      this.connection,
      async (session) => {
        const target = await this.adapters[type].find(id);
        // ACC-11: a private itinerary is its owner's alone; to an admin it does not exist.
        if (!target || target.isPrivate) throw notFound('Content not found');
        if (action === ResolutionAction.HIDDEN && target.isHidden) {
          throw new ConflictException({
            statusCode: HttpStatus.CONFLICT,
            code: 'INVALID_STATE_TRANSITION',
            message: 'This content is already hidden',
          });
        }
        const outcome = await this.removeContent(
          type,
          id,
          action,
          admin,
          reason,
          session,
          target,
        );
        return { outcome, ownerId: target.ownerId };
      },
    );

    await this.finish(
      outcome.afterCommit,
      outcome.applied ? { ownerId, action } : null,
      type,
    );
  }

  // adminId null: resolved by the system (the content was deleted by its author).
  private resolution(
    action: ResolutionAction,
    adminId: string | null,
    note?: string,
  ) {
    return {
      $set: {
        status: ReportStatus.RESOLVED,
        resolutionAction: action,
        resolutionNote: note ?? null,
        reviewedBy: adminId ? new Types.ObjectId(adminId) : null,
        reviewedAt: new Date(),
      },
    };
  }

  // ACC-12: a missing or deactivated account counts as inactive.
  private async isActiveUser(userId: Types.ObjectId): Promise<boolean> {
    const id = userId.toString();
    const user = (await this.usersService.findPublicAuthorsByIds([id])).get(id);
    return !!user && user.status !== AccountStatus.DEACTIVATED;
  }

  // Resolves the OPEN reports on one item and writes one REPORT_RESOLVED audit entry per
  // report (SCHEMA §2.2: resolving a report writes an AuditLog entry), except `skip`, which
  // the caller audits itself. Returns how many were resolved.
  private async closeOpenReports(
    type: ReportTargetType,
    targetIds: Types.ObjectId[],
    action: ResolutionAction,
    actor: { admin: Actor | null; note?: string; cause?: string },
    session: ClientSession,
    skip?: Types.ObjectId,
  ): Promise<number> {
    if (targetIds.length === 0) return 0;
    const open = await this.reportModel
      .find(
        {
          targetType: type,
          targetId: { $in: targetIds },
          status: ReportStatus.OPEN,
        },
        { _id: 1, targetId: 1 },
        { session },
      )
      .lean<{ _id: Types.ObjectId; targetId: Types.ObjectId }[]>()
      .exec();
    if (open.length === 0) return 0;

    await this.reportModel
      .updateMany(
        { _id: { $in: open.map((r) => r._id) }, status: ReportStatus.OPEN },
        this.resolution(action, actor.admin?.id ?? null, actor.note),
        { session },
      )
      .exec();

    for (const report of open) {
      if (skip && report._id.equals(skip)) continue;
      await this.auditService.record(
        {
          actorUserId: actor.admin?.id ?? null,
          actorRole: actor.admin ? AuditActorRole.ADMIN : AuditActorRole.SYSTEM,
          action: AuditAction.REPORT_RESOLVED,
          targetType: 'CONTENT_REPORT',
          targetId: report._id,
          metadata: {
            action,
            contentType: type,
            contentId: report.targetId.toString(),
            ...(actor.note && { note: actor.note }),
            ...(actor.cause && { cause: actor.cause }),
          },
          ip: actor.admin?.ip ?? null,
        },
        session,
      );
    }
    return open.length;
  }

  // SCHEMA §9: content deleted by its author, or along with a deleted post, closes its OPEN
  // reports as DELETED. Runs in the deleting transaction (registered on the owning services).
  private async closeReportsOnRemovedContent(
    removed: RemovedContent[],
    session: ClientSession,
  ): Promise<void> {
    for (const { type, ids } of removed) {
      await this.closeOpenReports(
        type as ReportTargetType,
        ids,
        ResolutionAction.DELETED,
        { admin: null, cause: 'CONTENT_DELETED' },
        session,
      );
    }
  }

  // Hides or deletes the item and resolves every OPEN report on it. A deleted item (or one
  // that is already gone) closes its reports as DELETED. Writes CONTENT_HIDDEN / CONTENT_DELETED,
  // and REPORT_RESOLVED for every report it closes other than `auditedReportId`.
  private async removeContent(
    type: ReportTargetType,
    id: string,
    action: Removal,
    admin: Actor,
    note: string | undefined,
    session: ClientSession,
    known?: ModerationTarget,
    auditedReportId?: Types.ObjectId,
  ): Promise<{
    applied: boolean;
    effective: Removal;
    afterCommit?: ModerationDeleteResult['afterCommit'];
  }> {
    const adapter = this.adapters[type];
    const target = known ?? (await adapter.find(id));

    let applied = false;
    let effective: Removal = action;
    let afterCommit: ModerationDeleteResult['afterCommit'];

    if (!target) {
      effective = ResolutionAction.DELETED;
    } else if (action === ResolutionAction.HIDDEN) {
      applied = await adapter.hide(
        id,
        { adminId: admin.id, reason: note },
        session,
      );
    } else {
      const removed = await adapter.remove(id, session);
      applied = removed !== null;
      afterCommit = removed?.afterCommit;
      if (!removed) effective = ResolutionAction.DELETED;
    }

    await this.closeOpenReports(
      type,
      [new Types.ObjectId(id)],
      effective,
      { admin, note },
      session,
      auditedReportId,
    );

    if (applied && target) {
      await this.auditService.record(
        {
          actorUserId: admin.id,
          actorRole: AuditActorRole.ADMIN,
          action:
            effective === ResolutionAction.HIDDEN
              ? AuditAction.CONTENT_HIDDEN
              : AuditAction.CONTENT_DELETED,
          targetType: type,
          targetId: id,
          metadata: {
            ownerId: target.ownerId.toString(),
            excerpt: excerptOf(target.excerpt),
            ...(note && { reason: note }),
          },
          ip: admin.ip ?? null,
        },
        session,
      );
    }
    return { applied, effective, afterCommit };
  }

  // After the commit: stored-file cleanup and the owner notification. Neither can undo or
  // fail the committed change, so failures are only logged (GEN-01).
  private async finish(
    afterCommit: ModerationDeleteResult['afterCommit'],
    notifyOwner: { ownerId: Types.ObjectId; action: Removal } | null,
    type: ReportTargetType,
  ): Promise<void> {
    if (afterCommit) {
      try {
        await afterCommit();
      } catch (error) {
        this.logger.error(
          'Cleanup after moderation failed',
          error instanceof Error ? error.stack : String(error),
        );
      }
    }
    if (!notifyOwner) return;
    const label = type.toLowerCase().replace('_', ' ');
    const hidden = notifyOwner.action === ResolutionAction.HIDDEN;
    try {
      await this.notificationsService.notify(notifyOwner.ownerId, {
        type: NotificationType.CONTENT_MODERATED,
        title: hidden ? 'Content hidden' : 'Content removed',
        message: hidden
          ? `Your ${label} was hidden by a moderator. Other users can no longer see it.`
          : `Your ${label} was removed by a moderator.`,
      });
    } catch (error) {
      this.logger.error(
        'Content was moderated, but the owner notification failed',
        error instanceof Error ? error.stack : String(error),
      );
    }
  }
}
