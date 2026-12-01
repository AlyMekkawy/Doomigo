"use client";

import { useState, type FormEvent } from "react";
import { Button, DateRangePicker, Select, TextField } from "@/src/components/ui";
import {
  AUDIT_ACTION_LABELS,
  AUDIT_ACTIONS,
  AUDIT_TARGET_TYPE_LABELS,
  MAX_TARGET_TYPE_LENGTH,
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

function draftFromQuery(query: ListAuditLogsQuery): AuditFilterDraft {
  return {
    action: query.action ?? "",
    targetType: query.targetType ?? "",
    actorUserId: query.actorUserId ?? "",
    targetId: query.targetId ?? "",
    from: query.from ?? "",
    to: query.to ?? "",
  };
}

export type AuditLogsFiltersProps = {
  query: ListAuditLogsQuery;
  onApply: (next: Omit<ListAuditLogsQuery, "page" | "limit">) => void;
  onReset: () => void;
};

/** Filter controls matching ListAuditLogsQueryDto, folding optional ID filters behind "More filters". */
export function AuditLogsFilters({ query, onApply, onReset }: AuditLogsFiltersProps) {
  const [draft, setDraft] = useState<AuditFilterDraft>(() => draftFromQuery(query));
  const [errors, setErrors] = useState<AuditFilterErrors>({});
  const [showMore, setShowMore] = useState(() =>
    Boolean(query.actorUserId || query.targetId),
  );

  const hasActiveFilters = Boolean(
    query.action ||
      query.targetType ||
      query.from ||
      query.to ||
      query.actorUserId ||
      query.targetId,
  );

  const applyDraft = (nextDraft: AuditFilterDraft) => {
    const found = validateAuditFilterDraft(nextDraft);
    setErrors(found);
    if (Object.values(found).some(Boolean)) return;

    onApply({
      action: (nextDraft.action || undefined) as AuditAction | undefined,
      targetType: nextDraft.targetType.trim().toUpperCase() || undefined,
      actorUserId: nextDraft.actorUserId.trim() || undefined,
      targetId: nextDraft.targetId.trim() || undefined,
      from: nextDraft.from.trim() || undefined,
      to: nextDraft.to.trim() || undefined,
    });
  };

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    applyDraft(draft);
  };

  const handleClear = () => {
    const empty: AuditFilterDraft = {
      action: "",
      targetType: "",
      actorUserId: "",
      targetId: "",
      from: "",
      to: "",
    };
    setDraft(empty);
    setErrors({});
    onReset();
  };

  return (
    <form className={styles.filtersForm} onSubmit={handleSubmit} noValidate>
      <div className={styles.filterRow}>
        <Select
          label="Action"
          optional
          placeholder="All actions"
          options={ACTION_OPTIONS}
          value={draft.action}
          onChange={(e) => {
            const next = { ...draft, action: e.target.value };
            setDraft(next);
            applyDraft(next);
          }}
        />
        <Select
          label="Target type"
          optional
          placeholder="All targets"
          options={TARGET_TYPE_OPTIONS}
          value={draft.targetType}
          onChange={(e) => {
            const next = { ...draft, targetType: e.target.value };
            setDraft(next);
            applyDraft(next);
          }}
        />
        <div className={styles.dateRangeCell}>
          <DateRangePicker
            legend="Date range (UTC)"
            startLabel="From"
            endLabel="To"
            allowPast
            endOptional
            value={{ start: draft.from, end: draft.to }}
            errors={{ start: errors.from, end: errors.to }}
            onChange={(range) => {
              const next = { ...draft, from: range.start, to: range.end };
              setDraft(next);
              applyDraft(next);
            }}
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
            error={errors.actorUserId}
            onChange={(e) => {
              const next = { ...draft, actorUserId: e.target.value };
              setDraft(next);
              if (errors.actorUserId) {
                setErrors((prev) => ({
                  ...prev,
                  actorUserId: validateAuditFilterDraft(next).actorUserId,
                }));
              }
            }}
          />
          <TextField
            label="Target record ID"
            optional
            mono
            placeholder="24-character ID"
            maxLength={24}
            value={draft.targetId}
            error={errors.targetId}
            onChange={(e) => {
              const next = { ...draft, targetId: e.target.value };
              setDraft(next);
              if (errors.targetId) {
                setErrors((prev) => ({
                  ...prev,
                  targetId: validateAuditFilterDraft(next).targetId,
                }));
              }
            }}
          />
          <TextField
            label="Custom target type"
            optional
            mono
            placeholder="e.g. FLIGHT"
            maxLength={MAX_TARGET_TYPE_LENGTH}
            value={draft.targetType}
            error={errors.targetType}
            onChange={(e) => setDraft({ ...draft, targetType: e.target.value.toUpperCase() })}
          />
        </div>
      ) : null}

      <div className={styles.filterActions}>
        <Button
          variant="ghost"
          size="sm"
          iconStart="filters"
          onClick={() => setShowMore((prev) => !prev)}
        >
          {showMore ? "Fewer filters" : "More filters"}
        </Button>
        {showMore ? (
          <Button type="submit" variant="secondary" size="sm">
            Apply ID filters
          </Button>
        ) : null}
        {hasActiveFilters ? (
          <Button variant="ghost" size="sm" onClick={handleClear}>
            Clear filters
          </Button>
        ) : null}
      </div>
    </form>
  );
}
