"use client";

import { Button, TextField } from "@/src/components/ui";
import { checkTiers, describeTiers, newTier, toTiers, type DraftTier, type TierErrors } from "./policy-form";
import styles from "./Policies.module.css";

export type TierEditorProps = {
  /** Prefix for the field ids, so the first invalid field can be focused. */
  id: string;
  rows: DraftTier[];
  /** The errors to show now, per row key. */
  errors: Record<number, TierErrors>;
  onChange: (rows: DraftTier[]) => void;
  event: "departure" | "check-in";
  maxTiers?: number;
  maxDays?: number;
  disabled?: boolean;
  /** Said under the preview, e.g. what it leaves out. */
  previewNote?: string;
};

export const tierFieldId = (id: string, key: number, field: "days" | "refund") => `${id}-${field}-${key}`;

/** FLT-09 / HTL-10 · Refund tiers: days before the trip and the refund from then on, with the rule in words below. */
export function TierEditor({ id, rows, errors, onChange, event, maxTiers, maxDays, disabled, previewNote }: TierEditorProps) {
  const full = maxTiers !== undefined && rows.length >= maxTiers;
  const limitId = `${id}-limit`;
  // The preview only reads valid rows; it says how many it left out.
  const valid = checkTiers(rows, maxDays);
  const complete = rows.filter((row) => !valid[row.key]);
  const preview = describeTiers(toTiers(complete), event);
  const skipped = rows.length - complete.length;
  const blank = rows.filter((row) => !row.days.trim() && !row.refund.trim()).length;

  function update(key: number, field: "days" | "refund", value: string) {
    onChange(rows.map((row) => (row.key === key ? { ...row, [field]: value } : row)));
  }

  function add() {
    const row = newTier();
    onChange([...rows, row]);
    requestAnimationFrame(() => document.getElementById(tierFieldId(id, row.key, "days"))?.focus());
  }

  function remove(index: number) {
    const next = rows.filter((_, i) => i !== index);
    onChange(next);
    // Keep focus in the list: the row that took this place, else the one before, else Add tier.
    const target = next[index] ?? next[index - 1];
    requestAnimationFrame(() => document.getElementById(target ? `${id}-remove-${target.key}` : `${id}-add`)?.focus());
  }

  return (
    <div className={styles.tiers}>
      {rows.length ? (
        <ol className={styles.tierList}>
          {rows.map((row, index) => (
            <li key={row.key} className={styles.tierRow} role="group" aria-label={`Tier ${index + 1}`}>
              <TextField
                id={tierFieldId(id, row.key, "days")}
                label={`Days before ${event}`}
                inputMode="numeric"
                autoComplete="off"
                value={row.days}
                onChange={(e) => update(row.key, "days", e.target.value)}
                error={errors[row.key]?.days}
                disabled={disabled}
              />
              <TextField
                id={tierFieldId(id, row.key, "refund")}
                label="Refund (%)"
                inputMode="numeric"
                autoComplete="off"
                value={row.refund}
                onChange={(e) => update(row.key, "refund", e.target.value)}
                error={errors[row.key]?.refund}
                disabled={disabled}
              />
              <Button
                id={`${id}-remove-${row.key}`}
                variant="ghost"
                iconStart="close"
                aria-label={`Remove tier ${index + 1}`}
                className={styles.removeTier}
                onClick={() => remove(index)}
                disabled={disabled}
              >
                <span className={styles.removeText}>Remove</span>
              </Button>
            </li>
          ))}
        </ol>
      ) : (
        <p className={styles.noTiers}>No tiers: cancellations get no refund.</p>
      )}

      <div className={styles.addRow}>
        <Button id={`${id}-add`} iconStart="plus" onClick={add} disabled={disabled || full} aria-describedby={full ? limitId : undefined}>
          Add tier
        </Button>
        {full ? (
          <span id={limitId} className={styles.hint}>
            You can have at most {maxTiers} tiers. Remove one to add another.
          </span>
        ) : null}
      </div>

      {rows.length ? (
        <div className={styles.preview}>
          <p className={styles.previewTitle}>What travelers get back</p>
          <ul>
            {preview.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
          {previewNote ? <p className={styles.hint}>{previewNote}</p> : null}
          {skipped ? (
            <p className={styles.hint}>
              {skipped === 1 ? "1 tier" : `${skipped} tiers`}{" "}
              {blank === skipped ? (skipped === 1 ? "isn't filled in yet" : "aren't filled in yet") : skipped === 1 ? "needs fixing" : "need fixing"}, so{" "}
              {skipped === 1 ? "it's" : "they're"} left out above.
            </p>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
