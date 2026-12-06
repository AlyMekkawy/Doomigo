"use client";

import { useRef, useState, type FormEvent } from "react";
import { Button, DateRangePicker, Select, TextField } from "@/src/components/ui";
import { focusFirstError } from "@/src/lib/auth";
import {
  AUDIT_ACTION_LABELS,
  AUDIT_ACTIONS,
  AUDIT_TARGET_TYPE_LABELS,
  formatTargetTypeLabel,
  validateAuditFilterDraft,
  type AuditFilterDraft,
  type AuditFilterErrors,
} from "../domain/audit-log.rules";
import type { AuditAction, ListAuditLogsQuery } from "../domain/audit-log.types";
import styles from "./audit-logs-view.module.css";

const ACTION_OPTIONS = AUDIT_ACTIONS.map((action) => ({
  value: action,
  label: AUDIT_ACTION_LABELS[action],
}));

const TARGET_TYPE_OPTIONS = Object.entries(AUDIT_TARGET_TYPE_LABELS).map(([value, label]) => ({
  value,
  label,
}));

const DRAFT_FIELDS = ["actorUserId", "targetId", "from", "to"] as const;
const EMPTY_DRAFT: AuditFilterDraft = { actorUserId: "", targetId: "", from: "", to: "" };

function draftFromQuery(query: ListAuditLogsQuery): AuditFilterDraft {
  return {
    actorUserId: query.actorUserId ?? "",
    targetId: query.targetId ?? "",
    from: query.from ?? "",
    to: query.to ?? "",
  };
}

export type AuditLogsFilterValues = Omit<ListAuditLogsQuery, "page" | "limit">;

export type AuditLogsFiltersProps = {
  /** The applied query. */
  query: ListAuditLogsQuery;
  /** Field messages from a rejected request (GEN-02). */
  serverErrors: Record<string, string>;
  onApply: (next: AuditLogsFilterValues) => void;
};

/**
 * Filter controls matching ListAuditLogsQueryDto. The selects apply at once; dates and IDs are typed
 * step by step, so they apply together on submit. The ID filters fold behind "More filters".
 */
export function AuditLogsFilters({ query, serverErrors, onApply }: AuditLogsFiltersProps) {
  const formRef = useRef<HTMLFormElement>(null);
  const applied = draftFromQuery(query);
  const [synced, setSynced] = useState(applied);
  const [draft, setDraft] = useState(applied);
  const [errors, setErrors] = useState<AuditFilterErrors>({});
  const [showMore, setShowMore] = useState(Boolean(query.actorUserId || query.targetId));

  // The applied filters changed (submit, Back, sidebar link): take over the fields that changed and
  // keep whatever is still being typed in the others.
  const changed = DRAFT_FIELDS.filter((field) => applied[field] !== synced[field]);
  if (changed.length > 0) {
    const next = { ...draft };
    for (const field of changed) next[field] = applied[field];
    setSynced(applied);
    setDraft(next);
    setErrors({});
  }

  const filters: AuditLogsFilterValues = {
    action: query.action,
    targetType: query.targetType,
    actorUserId: query.actorUserId,
    targetId: query.targetId,
    from: query.from,
    to: query.to,
  };
  const canClear =
    Object.values(filters).some(Boolean) || DRAFT_FIELDS.some((field) => draft[field] !== "");
  const idFilterCount = [query.actorUserId, query.targetId].filter(Boolean).length;

  // A target type from the URL that isn't in the list still needs its own option, or the select
  // would say "All targets" while the filter is on.
  const targetTypeOptions =
    query.targetType && !Object.hasOwn(AUDIT_TARGET_TYPE_LABELS, query.targetType)
      ? [
          ...TARGET_TYPE_OPTIONS,
          { value: query.targetType, label: formatTargetTypeLabel(query.targetType) },
        ]
      : TARGET_TYPE_OPTIONS;

  const editDraft = (changes: Partial<AuditFilterDraft>) => {
    const next = { ...draft, ...changes };
    setDraft(next);
    // After a failed submit, messages follow the typing; before one, nothing nags.
    if (Object.keys(errors).length > 0) setErrors(validateAuditFilterDraft(next));
  };

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const found = validateAuditFilterDraft(draft);
    setErrors(found);
    if (Object.keys(found).length > 0) {
      focusFirstError(formRef.current);
      return;
    }
    onApply({
      ...filters,
      actorUserId: draft.actorUserId.trim() || undefined,
      targetId: draft.targetId.trim() || undefined,
      from: draft.from || undefined,
      to: draft.to || undefined,
    });
  };

  const toggleMore = () => {
    if (showMore) {
      // Hidden fields never hold unapplied text, so they can't block a submit out of sight.
      editDraft({ actorUserId: applied.actorUserId, targetId: applied.targetId });
    }
    setShowMore(!showMore);
  };

  const handleClear = () => {
    setDraft(EMPTY_DRAFT);
    setErrors({});
    onApply({});
    // This button disappears once nothing is left to clear.
    formRef.current?.querySelector("select")?.focus();
  };

  return (
    <form ref={formRef} className={styles.filtersForm} onSubmit={handleSubmit} noValidate>
      <div className={styles.filterRow}>
        <Select
          label="Action"
          optional
          placeholder="All actions"
          options={ACTION_OPTIONS}
          value={query.action ?? ""}
          error={serverErrors.action}
          onChange={(e) =>
            onApply({ ...filters, action: (e.target.value || undefined) as AuditAction | undefined })
          }
        />
        <Select
          label="Target type"
          optional
          placeholder="All targets"
          options={targetTypeOptions}
          value={query.targetType ?? ""}
          error={serverErrors.targetType}
          onChange={(e) => onApply({ ...filters, targetType: e.target.value || undefined })}
        />
        <div className={styles.dateRangeCell}>
          <DateRangePicker
            legend="Date range (UTC)"
            startLabel="From"
            endLabel="To"
            allowPast
            endOptional
            value={{ start: draft.from, end: draft.to }}
            errors={{
              start: errors.from ?? serverErrors.from,
              end: errors.to ?? serverErrors.to,
            }}
            onChange={(range) => editDraft({ from: range.start, to: range.end })}
          />
        </div>
      </div>

      {showMore ? (
        <div className={styles.filterRow}>
          <TextField
            label="Actor user ID"
            optional
            mono
            placeholder="24-character ID"
            maxLength={24}
            value={draft.actorUserId}
            error={errors.actorUserId ?? serverErrors.actorUserId}
            onChange={(e) => editDraft({ actorUserId: e.target.value })}
          />
          <TextField
            label="Target record ID"
            optional
            mono
            placeholder="24-character ID"
            maxLength={24}
            value={draft.targetId}
            error={errors.targetId ?? serverErrors.targetId}
            onChange={(e) => editDraft({ targetId: e.target.value })}
          />
        </div>
      ) : null}

      <div className={styles.filterActions}>
        <Button type="submit" variant="secondary" size="sm">
          {showMore ? "Apply dates and IDs" : "Apply dates"}
        </Button>
        <Button
          variant="ghost"
          size="sm"
          iconStart="filters"
          aria-expanded={showMore}
          onClick={toggleMore}
        >
          {showMore
            ? "Fewer filters"
            : `More filters${idFilterCount > 0 ? ` (${idFilterCount} on)` : ""}`}
        </Button>
        {canClear ? (
          <Button variant="ghost" size="sm" onClick={handleClear}>
            Clear filters
          </Button>
        ) : null}
      </div>
    </form>
  );
}
