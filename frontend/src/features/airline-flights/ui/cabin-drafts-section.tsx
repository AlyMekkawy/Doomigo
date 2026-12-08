"use client";

import type { ReactNode } from "react";
import { FormSection } from "@/src/components/layouts";
import { Alert, Button, Select, TextField } from "@/src/components/ui";
import {
  FARE_CURRENCY,
  MAX_BAG_WEIGHT_KG,
  MAX_CABIN_SEATS,
  MAX_FREE_BAGS,
  nextAvailableCabinClass,
  type CabinFormDraft,
  type CabinFormField,
} from "../domain/flight-form.rules";
import { CABIN_CLASS_LABELS, CABIN_CLASS_ORDER } from "../domain/flight.rules";
import styles from "./new-flight-form.module.css";

export type CabinDraftsSectionProps = {
  drafts: CabinFormDraft[];
  listError?: string;
  errorsByKey: Record<string, Partial<Record<CabinFormField, string>>>;
  onChangeDraft: (key: string, patch: Partial<CabinFormDraft>) => void;
  onBlurField: (key: string, field: CabinFormField) => void;
  onAddCabin: () => void;
  onRemoveCabin: (key: string) => void;
  /** Saved cabins (edit flight), shown before the new ones. */
  existing?: ReactNode;
  /** Classes the flight already has; new cabins can't reuse them. */
  lockedClasses?: readonly string[];
  /** Fewest new cabins allowed: 1 when creating a flight, 0 when editing one. */
  minDrafts?: number;
  description?: string;
};

/** Editable cabin rows for flight creation (FLT-04). */
export function CabinDraftsSection({
  drafts,
  listError,
  errorsByKey,
  onChangeDraft,
  onBlurField,
  onAddCabin,
  onRemoveCabin,
  existing,
  lockedClasses = [],
  minDrafts = 1,
  description = "Include at least one cabin category (up to four: Economy, Premium Economy, Business, First), each at most once.",
}: CabinDraftsSectionProps) {
  const usedClasses = [...lockedClasses, ...drafts.map((d) => d.cabinClass)];
  const canAddMore = nextAvailableCabinClass(usedClasses) !== null;

  return (
    <FormSection
      id="cabins"
      title="Cabins & fares"
      description={description}
    >
      {listError ? (
        <div className={styles.fullRow}>
          <Alert tone="danger" title="At least one cabin is required">
            {listError}
          </Alert>
        </div>
      ) : null}
      {existing}
      {drafts.length > 0 ? (
        <div className={styles.cabinList}>
          {drafts.map((draft, idx) => {
            const rowErrors = errorsByKey[draft.key] ?? {};
            const otherUsed = new Set([
              ...lockedClasses,
              ...drafts.filter((d) => d.key !== draft.key).map((d) => d.cabinClass),
            ]);
            const classOptions = CABIN_CLASS_ORDER.map((c) => ({
              value: c,
              label: CABIN_CLASS_LABELS[c],
              disabled: otherUsed.has(c),
            }));

            return (
              <div key={draft.key} className={styles.cabinCard}>
                <div className={styles.cabinHeader}>
                  <h3 className={styles.cabinTitle}>
                    Cabin {lockedClasses.length + idx + 1}
                    {draft.cabinClass in CABIN_CLASS_LABELS
                      ? ` · ${CABIN_CLASS_LABELS[draft.cabinClass as keyof typeof CABIN_CLASS_LABELS]}`
                      : ""}
                  </h3>
                  <Button
                    variant="ghost"
                    size="sm"
                    iconStart="close"
                    disabled={drafts.length <= minDrafts}
                    title={drafts.length <= minDrafts ? "At least one cabin is required" : undefined}
                    onClick={() => onRemoveCabin(draft.key)}
                  >
                    Remove
                  </Button>
                </div>
                <div className={styles.cabinGrid}>
                  <div className={styles.cabinClassRow}>
                    <Select
                      id={`cabinClass-${draft.key}`}
                      label="Cabin class"
                      options={classOptions}
                      value={draft.cabinClass}
                      error={rowErrors.cabinClass}
                      onBlur={() => onBlurField(draft.key, "cabinClass")}
                      onChange={(e) =>
                        onChangeDraft(draft.key, { cabinClass: e.target.value })
                      }
                    />
                  </div>
                  <TextField
                    label="Seats"
                    id={`capacity-${draft.key}`}
                    name={`capacity-${draft.key}`}
                    autoComplete="off"
                    type="number"
                    min={1}
                    max={MAX_CABIN_SEATS}
                    step={1}
                    inputMode="numeric"
                    value={draft.capacity}
                    error={rowErrors.capacity}
                    onBlur={() => onBlurField(draft.key, "capacity")}
                    onChange={(e) =>
                      onChangeDraft(draft.key, { capacity: e.target.value })
                    }
                  />
                  <TextField
                    label={`Adult fare (${FARE_CURRENCY})`}
                    id={`price-${draft.key}`}
                    name={`price-${draft.key}`}
                    autoComplete="off"
                    placeholder="e.g. 250"
                    type="number"
                    min={0.01}
                    step={0.01}
                    inputMode="decimal"
                    value={draft.price}
                    error={rowErrors.price}
                    onBlur={() => onBlurField(draft.key, "price")}
                    onChange={(e) =>
                      onChangeDraft(draft.key, { price: e.target.value })
                    }
                  />
                  <TextField
                    label="Free bags"
                    id={`freeBagCount-${draft.key}`}
                    name={`freeBagCount-${draft.key}`}
                    autoComplete="off"
                    type="number"
                    min={0}
                    max={MAX_FREE_BAGS}
                    step={1}
                    inputMode="numeric"
                    value={draft.freeBagCount}
                    error={rowErrors.freeBagCount}
                    onBlur={() => onBlurField(draft.key, "freeBagCount")}
                    onChange={(e) =>
                      onChangeDraft(draft.key, { freeBagCount: e.target.value })
                    }
                  />
                  <TextField
                    label="Max bag weight (kg)"
                    id={`maxWeightKgPerBag-${draft.key}`}
                    name={`maxWeightKgPerBag-${draft.key}`}
                    autoComplete="off"
                    type="number"
                    min={0.5}
                    max={MAX_BAG_WEIGHT_KG}
                    step={0.5}
                    inputMode="decimal"
                    value={draft.maxWeightKgPerBag}
                    error={rowErrors.maxWeightKgPerBag}
                    onBlur={() => onBlurField(draft.key, "maxWeightKgPerBag")}
                    onChange={(e) =>
                      onChangeDraft(draft.key, { maxWeightKgPerBag: e.target.value })
                    }
                  />
                </div>
              </div>
            );
          })}
        </div>
      ) : null}

      <div className={styles.addCabinRow}>
        <Button
          variant="secondary"
          iconStart="plus"
          disabled={!canAddMore}
          onClick={onAddCabin}
        >
          Add cabin
        </Button>
        {!canAddMore ? (
          <span className={styles.hintText}>All four cabin classes have been added.</span>
        ) : null}
      </div>
    </FormSection>
  );
}
