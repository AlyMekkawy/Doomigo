"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Card } from "@/src/components/ui/Card";
import { Alert, Button, ButtonLink, Dialog, RadioGroup, TextArea, useToast } from "@/src/components/ui";
import { api, ApiError, fieldErrors } from "@/src/lib/api";
import { ModerateContent } from "@/src/features/content-reports/ui/moderate-content";
import styles from "./page.module.css";

type Reason = "SPAM" | "HARASSMENT" | "HATE" | "INAPPROPRIATE" | "MISINFORMATION" | "OTHER";
const REASONS: { value: Reason; label: string }[] = [
  { value: "SPAM", label: "Spam or advertising" },
  { value: "HARASSMENT", label: "Harassment" },
  { value: "HATE", label: "Hate speech" },
  { value: "INAPPROPRIATE", label: "Inappropriate content" },
  { value: "MISINFORMATION", label: "False or misleading information" },
  { value: "OTHER", label: "Something else" },
];

/**
 * C-07 header actions: Save (travelers only; the API returns 403 to staff) and Report (GEN-09).
 * The author gets "Edit in planner" instead (the API forbids copying or reporting your own).
 * Copying lives at the end of the trip, in CopyBlock.
 */
export function ItineraryHeaderActions({ itineraryId, signedIn, canSave, isAuthor }: { itineraryId: string; signedIn: boolean; canSave: boolean; isAuthor: boolean }) {
  const [reportOpen, setReportOpen] = useState(false);
  const router = useRouter();
  if (isAuthor) return <ButtonLink href={`/trips/${itineraryId}/edit`} variant="secondary" iconStart="pen">Edit in planner</ButtonLink>;
  // ACC-10: a guest sees both actions and is sent to sign in, then back here.
  if (!signedIn) {
    const signIn = `/sign-in?next=${encodeURIComponent(`/itineraries/${itineraryId}`)}`;
    return (
      <>
        <ButtonLink href={signIn} variant="secondary" iconStart="heart">Save</ButtonLink>
        <ButtonLink href={signIn} variant="ghost" iconStart="flag">Report</ButtonLink>
      </>
    );
  }
  // canSave means a traveler: only they save and report; staff get moderation instead.
  return (
    <>
      {canSave ? <SaveButton itineraryId={itineraryId} /> : null}
      {canSave ? <Button variant="ghost" iconStart="flag" onClick={() => setReportOpen(true)}>Report</Button> : null}
      <ModerateContent type="ITINERARY" id={itineraryId} onDone={(action) => (action === "delete" ? router.push("/itineraries") : router.refresh())} />
      <ReportDialog itineraryId={itineraryId} open={reportOpen} onClose={() => setReportOpen(false)} />
    </>
  );
}

function SaveButton({ itineraryId }: { itineraryId: string }) {
  const { toast } = useToast();
  // null while checking; "unknown" when the check failed, so a click can't silently save twice.
  const [saved, setSaved] = useState<boolean | null | "unknown">(null);
  const [busy, setBusy] = useState(false);

  // No "is this saved?" endpoint: read the traveler's saved itineraries once.
  // shortcut: only the first 100 saved itineraries are checked; page through if travelers ever save more.
  useEffect(() => {
    api<{ items: { targetId: string }[] }>("/favourites", { query: { type: "ITINERARY", limit: 100 } })
      .then((r) => setSaved(r.items.some((f) => f.targetId === itineraryId)))
      .catch(() => setSaved("unknown"));
  }, [itineraryId]);

  async function toggle() {
    const next = saved !== true; // saving is safe to repeat (the API ignores duplicates)
    setBusy(true);
    try {
      if (next) await api("/favourites", { body: { targetType: "ITINERARY", targetId: itineraryId } });
      else await api(`/favourites/ITINERARY/${itineraryId}`, { method: "DELETE" });
      setSaved(next);
      toast({ title: next ? "Saved. Find it under Saved." : "Removed from Saved.", tone: "success" });
    } catch (err) {
      toast({ title: err instanceof ApiError ? err.message : "We couldn't update your saved list.", tone: "danger" });
    } finally {
      setBusy(false);
    }
  }

  return (
    <Button
      variant="secondary"
      iconStart="heart"
      aria-pressed={saved === true}
      loading={busy || saved === null}
      loadingLabel={saved === null ? "Checking…" : saved === true ? "Removing…" : "Saving…"}
      onClick={toggle}
    >
      {saved === true ? "Saved" : "Save"}
    </Button>
  );
}

/**
 * C-07 end of the trip: the one Copy action, where the reader decides (after the days and the cost).
 * Copying makes a private editable version (ITN-21) and opens it in the planner.
 */
export function CopyBlock({ itineraryId, here, signedIn, isAuthor, total }: { itineraryId: string; here: string; signedIn: boolean; isAuthor: boolean; total: string | null }) {
  const router = useRouter();
  const { toast } = useToast();
  const [copying, setCopying] = useState(false);
  if (isAuthor) return null;

  async function copy() {
    setCopying(true);
    try {
      const copied = await api<{ id: string }>(`/itineraries/${itineraryId}/clone`, { method: "POST" });
      toast({ title: "Copied to your trips. It's private until you share it.", tone: "success" });
      router.push(`/trips/${copied.id}/edit`);
    } catch (err) {
      setCopying(false);
      toast({ title: err instanceof ApiError ? err.message : "We couldn't copy this itinerary. Please try again.", tone: "danger" });
    }
  }

  return (
    <Card as="section" aria-labelledby="copy-title" className={styles.copyBlock}>
      <div className={styles.copyText}>
        <h2 id="copy-title" className={styles.cardTitle}>Make this itinerary yours</h2>
        <p className={styles.muted}>
          Copying gives you a private version of every day and cost. Change anything, then book hotels and flights for each city&apos;s dates.
          {total ? <> Planned total: <strong className={styles.copyTotal}>{total}</strong>.</> : null}
        </p>
      </div>
      <div className={styles.copyActions}>
        {signedIn ? (
          <Button variant="primary" size="lg" iconStart="plus" loading={copying} loadingLabel="Copying…" onClick={copy}>Copy to my itineraries</Button>
        ) : (
          <>
            <ButtonLink href={`/sign-in?next=${encodeURIComponent(here)}`} variant="primary" size="lg" iconStart="plus">Sign in to copy</ButtonLink>
            <span className={styles.muted}>New to Doomigo? <Link href="/register">Create an account</Link></span>
          </>
        )}
      </div>
    </Card>
  );
}

function ReportDialog({ itineraryId, open, onClose }: { itineraryId: string; open: boolean; onClose: () => void }) {
  const { toast } = useToast();
  // No default: a hurried submit must not file an accusation the person never chose.
  const [reason, setReason] = useState<Reason | "">("");
  const [details, setDetails] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [detailsError, setDetailsError] = useState<string>();
  const [busy, setBusy] = useState(false);

  function close() {
    setReason("");
    setDetails("");
    setError(null);
    setDetailsError(undefined);
    onClose();
  }

  async function send() {
    if (!reason) return setError("Choose why you're reporting it.");
    setBusy(true);
    setError(null);
    try {
      await api("/reports", { body: { targetType: "ITINERARY", targetId: itineraryId, reason, ...(details.trim() ? { details: details.trim() } : {}) } });
      toast({ title: "Thanks for telling us. A moderator will review this itinerary.", tone: "success" });
      close();
    } catch (err) {
      if (!(err instanceof ApiError)) throw err;
      if (err.code === "ALREADY_REPORTED") setError("You've already reported this itinerary. A moderator will look at it soon.");
      else if (fieldErrors(err).details) setDetailsError(fieldErrors(err).details);
      else setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog
      open={open}
      onClose={close}
      dismissible={!busy}
      title="Report this itinerary"
      description="Tell us what's wrong. Reports are private: the author won't see who sent them."
      footer={
        <>
          <Button variant="secondary" onClick={close} disabled={busy}>Cancel</Button>
          <Button variant="primary" loading={busy} loadingLabel="Sending…" onClick={send}>Send report</Button>
        </>
      }
    >
      {error ? <Alert tone="warning" title={error} /> : null}
      <RadioGroup<Reason | "">
        legend="Why are you reporting it?"
        options={REASONS}
        value={reason}
        onChange={(r) => {
          setReason(r);
          setError(null);
        }}
      />
      <TextArea
        label="Anything else we should know?"
        optional
        maxLength={1000}
        rows={3}
        value={details}
        error={detailsError}
        onChange={(e) => setDetails(e.target.value)}
      />
    </Dialog>
  );
}
