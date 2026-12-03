"use client";

import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { PageHeader, SettingsLayout, SettingsSection } from "@/src/components/layouts";
import { Alert, Button, useToast } from "@/src/components/ui";
import { ApiError } from "@/src/lib/api";
import { formatDate } from "@/src/lib/format";
import { checkTiers, serverTierErrors, toDrafts, toTiers, versionLine, type DraftTier, type Tier, type TierErrors } from "./policy-form";
import { TierEditor } from "./TierEditor";
import styles from "./Policies.module.css";

export type PolicySection = { id: string; label: string };

/** A2 · The page frame: header, the in-page section nav (≥1024px) and the stacked sections. */
export function PoliciesFrame({ sections, children }: { sections: PolicySection[]; children: ReactNode }) {
  const [active, setActive] = useState(sections[0].id);

  // Mark the section being read: the last one whose top has passed the sticky header, or the last
  // one once the page can't scroll further (a short final section never reaches the top).
  useEffect(() => {
    function track() {
      const atEnd = window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 4;
      let current = sections[0].id;
      for (const s of sections) {
        const top = document.getElementById(s.id)?.getBoundingClientRect().top;
        if (top !== undefined && top <= 120) current = s.id;
      }
      setActive(atEnd ? sections[sections.length - 1].id : current);
    }
    track();
    window.addEventListener("scroll", track, { passive: true });
    return () => window.removeEventListener("scroll", track);
  }, [sections]);

  return (
    <SettingsLayout
      header={
        <PageHeader
          density="compact"
          title="Policies"
          meta="Changes apply to new bookings. Bookings already made keep the policy they were made under."
        />
      }
      sections={sections.map((s) => ({ ...s, href: `#${s.id}` }))}
      activeId={active}
    >
      {children}
    </SettingsLayout>
  );
}

/** Warns before the tab is closed or reloaded while a section has unsaved edits. */
export function useLeaveWarning(dirty: boolean) {
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);
}

/**
 * Returns a function that puts focus on the first invalid field of a section. The focus happens in
 * an effect, after the render that shows the errors and re-enables the fields a save disabled.
 */
export function useFocusFirstInvalid(sectionId: string) {
  const [request, setRequest] = useState(0);
  useEffect(() => {
    if (request) document.getElementById(sectionId)?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }, [request, sectionId]);
  return () => setRequest((n) => n + 1);
}

export type Problem = { title: string; message: string };

/**
 * A failed save that isn't about one field. 403 is left to the caller (the page shows no access).
 * 404: the provider was deactivated. Anything else, a lost connection included, keeps the edits.
 */
export function saveProblem(err: unknown, provider: "airline" | "hotel"): Problem {
  if (err instanceof ApiError && err.status === 404) {
    return {
      title: `Your ${provider} is deactivated`,
      message: "Its policies can't be changed while it's deactivated. Contact an administrator if this is a mistake.",
    };
  }
  const message = err instanceof ApiError ? err.message : "Something went wrong. Please try again.";
  return { title: "Not saved", message: `${message} Your changes are still here.` };
}

export const isForbidden = (err: unknown) => err instanceof ApiError && err.status === 403;

/** Discard + Save for one section. Both stay disabled until something changes. */
export function SectionButtons({ dirty, saving, onDiscard, saveLabel = "Save" }: { dirty: boolean; saving: boolean; onDiscard: () => void; saveLabel?: string }) {
  return (
    <>
      <Button variant="ghost" onClick={onDiscard} disabled={!dirty || saving}>
        Discard
      </Button>
      <Button type="submit" variant="primary" loading={saving} loadingLabel="Saving…" disabled={!dirty}>
        {saveLabel}
      </Button>
    </>
  );
}

/** Shown only after the client has loaded the policy, so the viewer's own time zone is safe to use. */
export function SectionMeta({ version, updatedAt }: { version: number | null; updatedAt: string | null }) {
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  return <p className={styles.meta}>{versionLine(version, updatedAt, (iso) => formatDate(iso, zone))}</p>;
}

export type SavedTiers = { tiers: Tier[]; version: number | null; updatedAt: string | null };

const signature = (rows: DraftTier[]) => JSON.stringify(rows.map((r) => [r.days.trim(), r.refund.trim()]));

/** Only what the moderator typed is checked while editing; empty fields count once Save was pressed. */
function shownErrors(rows: DraftTier[], errors: Record<number, TierErrors>, submitted: boolean): Record<number, TierErrors> {
  if (submitted) return errors;
  const out: Record<number, TierErrors> = {};
  for (const row of rows) {
    const e = errors[row.key];
    if (!e) continue;
    const shown = { days: row.days.trim() ? e.days : undefined, refund: row.refund.trim() ? e.refund : undefined };
    if (shown.days || shown.refund) out[row.key] = shown;
  }
  return out;
}

export type CancellationSectionProps = {
  provider: "airline" | "hotel";
  event: "departure" | "check-in";
  /** The day field's name in the API, to place server errors on the right field. */
  dayField: string;
  initial: SavedTiers;
  description: ReactNode;
  maxTiers?: number;
  maxDays?: number;
  save: (tiers: Tier[]) => Promise<SavedTiers>;
  onForbidden: () => void;
};

export const CANCELLATION_ID = "cancellation";

/** FLT-09 / HTL-10 · The refund tiers, saved as a whole: a save replaces the policy and raises its version. */
export function CancellationSection({ provider, event, dayField, initial, description, maxTiers, maxDays, save, onForbidden }: CancellationSectionProps) {
  const { toast } = useToast();
  const [saved, setSaved] = useState(initial);
  const [rows, setRows] = useState(() => toDrafts(initial.tiers));
  const focusInvalid = useFocusFirstInvalid(CANCELLATION_ID);
  const [submitted, setSubmitted] = useState(false);
  const [serverErrors, setServerErrors] = useState<Record<number, TierErrors>>({});
  const [problem, setProblem] = useState<{ title: string; message: string } | null>(null);
  const [saving, setSaving] = useState(false);

  const dirty = signature(rows) !== signature(toDrafts(saved.tiers));
  useLeaveWarning(dirty);
  const errors = checkTiers(rows, maxDays);
  const shown = { ...shownErrors(rows, errors, submitted), ...serverErrors };

  function change(next: DraftTier[]) {
    setRows(next);
    setServerErrors({});
    setProblem(null);
  }

  function discard() {
    change(toDrafts(saved.tiers));
    setSubmitted(false);
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (saving) return;
    setSubmitted(true);
    setProblem(null);
    if (Object.keys(errors).length) return focusInvalid();
    setSaving(true);
    try {
      const next = await save(toTiers(rows));
      setSaved(next);
      setRows(toDrafts(next.tiers));
      setSubmitted(false);
      toast({
        tone: "success",
        title: "Cancellation policy saved",
        description: next.version ? `Version ${next.version}. New bookings use it from now on.` : undefined,
      });
    } catch (err) {
      if (isForbidden(err)) return onForbidden();
      const mapped = serverTierErrors(fieldDetails(err), rows, { dayField, maxDays, maxTiers });
      setServerErrors(mapped.rows);
      if (mapped.list) setProblem({ title: "Not saved", message: mapped.list });
      else if (!Object.keys(mapped.rows).length) setProblem(saveProblem(err, provider));
      if (Object.keys(mapped.rows).length) focusInvalid();
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={onSubmit} noValidate>
      <SettingsSection
        id={CANCELLATION_ID}
        title="Cancellation refunds"
        description={description}
        dirty={dirty}
        footer={<SectionButtons dirty={dirty} saving={saving} onDiscard={discard} />}
      >
        <SectionMeta version={saved.version} updatedAt={saved.updatedAt} />
        <TierEditor id={`${provider}-tiers`} rows={rows} errors={shown} onChange={change} event={event} maxTiers={maxTiers} maxDays={maxDays} disabled={saving} />
        {problem ? (
          <Alert tone="danger" title={problem.title}>
            {problem.message}
          </Alert>
        ) : null}
      </SettingsSection>
    </form>
  );
}

/** Every message in a 400's details, one per key (`fieldErrors` keeps only string-array values; so do we). */
export function fieldDetails(err: unknown): Record<string, string> {
  const details = err instanceof ApiError && err.status === 400 ? err.details : undefined;
  if (!details || typeof details !== "object" || Array.isArray(details)) return {};
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(details)) {
    const first = Array.isArray(value) ? value[0] : value;
    if (typeof first === "string") out[key] = first;
  }
  return out;
}
