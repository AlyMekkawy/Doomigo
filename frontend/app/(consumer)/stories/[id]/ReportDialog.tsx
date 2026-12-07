"use client";

import { useState } from "react";
import { Button, Dialog, RadioGroup, TextArea, type ChoiceOption } from "@/src/components/ui";
import { ApiError, api } from "@/src/lib/api";
import styles from "./story.module.css";

// POST /api/reports (GEN-09). Values are the backend's ReportTargetType and ReportReason enums.
export type ReportTarget = { targetType: "BLOG_POST" | "COMMENT"; targetId: string; label: "story" | "comment" };
type Reason = "SPAM" | "HARASSMENT" | "HATE" | "INAPPROPRIATE" | "MISINFORMATION" | "OTHER";

const MAX_DETAILS_LENGTH = 1000;
const REASONS: ChoiceOption<Reason | "">[] = [
  { value: "SPAM", label: "Spam", description: "Ads, scams or the same thing posted again and again" },
  { value: "HARASSMENT", label: "Harassment", description: "Bullying or attacking someone" },
  { value: "HATE", label: "Hate speech", description: "Attacks on people for who they are" },
  { value: "INAPPROPRIATE", label: "Inappropriate content", description: "Sexual, violent or otherwise unsuitable" },
  { value: "MISINFORMATION", label: "False information", description: "Misleading claims presented as fact" },
  { value: "OTHER", label: "Something else", description: "Tell us more below" },
];

export function ReportDialog({ target, onClose, onReported }: { target: ReportTarget | null; onClose: () => void; onReported: () => void }) {
  const [reason, setReason] = useState<Reason | "">("");
  const [details, setDetails] = useState("");
  const [busy, setBusy] = useState(false);
  const [reasonError, setReasonError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const label = target?.label ?? "story";

  const send = async () => {
    if (!target) return;
    if (!reason) {
      setReasonError("Choose the reason that fits best.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await api("/reports", { body: { targetType: target.targetType, targetId: target.targetId, reason, details: details.trim() || undefined } });
      onReported();
    } catch (err) {
      const code = err instanceof ApiError ? err.code : "";
      setError(
        code === "ALREADY_REPORTED" ? `You've already reported this ${label}. Our team will review it.`
          : code === "CANNOT_REPORT_OWN_CONTENT" ? `You can't report your own ${label}.`
            : err instanceof ApiError && err.status === 404 ? `This ${label} isn't available any more.`
              : err instanceof ApiError && err.code === "NETWORK_ERROR" ? err.message
                : "We couldn't send your report. Please try again.",
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open={Boolean(target)}
      onClose={onClose}
      dismissible={!busy}
      title={`Report this ${label}`}
      description="Reports are private. Our moderators check each one against the community rules."
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={busy}>Cancel</Button>
          <Button variant="strong" onClick={send} loading={busy} loadingLabel="Sending…">Send report</Button>
        </>
      }
    >
      <RadioGroup
        legend="Why are you reporting it?"
        options={REASONS}
        value={reason}
        onChange={(value) => {
          setReason(value);
          setReasonError(null);
        }}
      />
      {reasonError ? <p role="alert" className={styles.error}>{reasonError}</p> : null}
      <TextArea
        label="Anything else we should know?"
        optional
        value={details}
        onChange={(e) => setDetails(e.target.value)}
        maxLength={MAX_DETAILS_LENGTH}
        rows={3}
        help={`${(MAX_DETAILS_LENGTH - details.length).toLocaleString("en")} characters left`}
      />
      {error ? <p role="alert" className={styles.error}>{error}</p> : null}
    </Dialog>
  );
}
