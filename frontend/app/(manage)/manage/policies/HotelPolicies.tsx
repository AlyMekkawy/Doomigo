"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { ErrorState, LoadingState, NoAccess, SettingsSection } from "@/src/components/layouts";
import { Alert, TextField, useToast } from "@/src/components/ui";
import { api, ApiError } from "@/src/lib/api";
import { formatMoney } from "@/src/lib/format";
import {
  CANCELLATION_ID,
  CancellationSection,
  PoliciesFrame,
  SectionButtons,
  fieldDetails,
  isForbidden,
  saveProblem,
  useFocusFirstInvalid,
  useLeaveWarning,
  type Problem,
  type SavedTiers,
} from "./PolicyParts";
import { PRICE_CURRENCY } from "./policy-form";
import styles from "./Policies.module.css";

/** The parts of GET /hotels/:id this page reads. */
type HotelDetails = {
  timeZone: string;
  checkInTime: string;
  checkOutTime: string;
  cancellationPolicy: { version: number; updatedAt: string; description?: string; tiers: { minHoursBefore: number; refundPercent: number; flatFeeMinor: number }[] } | null;
};

/** PUT /hotels/:id/policies */
type HotelPolicies = {
  checkInTime: string;
  checkOutTime: string;
  cancellationTiers: { daysBeforeCheckIn: number; refundPercent: number }[] | null;
  cancellationPolicyVersion: number | null;
  updatedAt: string | null;
};

const TIMES_ID = "times";
const SECTIONS = [
  { id: TIMES_ID, label: "Check-in and check-out" },
  { id: CANCELLATION_ID, label: "Cancellation refunds" },
];
const HOURS_PER_DAY = 24;

type Load = { state: "loading" } | { state: "ready"; hotel: HotelDetails } | { state: "error"; error: unknown };

/** M-13 · Hotel policies: check-in and check-out times (HTL-09) and cancellation refunds (HTL-10). */
export function HotelPolicies({ hotelId }: { hotelId: string }) {
  const [load, setLoad] = useState<Load>({ state: "loading" });
  const [forbidden, setForbidden] = useState(false);

  // The first load starts in "loading"; Retry sets it again before asking.
  const fetchHotel = useCallback(() => {
    api<HotelDetails>(`/hotels/${hotelId}`)
      .then((hotel) => setLoad({ state: "ready", hotel }))
      .catch((error: unknown) => setLoad({ state: "error", error }));
  }, [hotelId]);

  useEffect(() => fetchHotel(), [fetchHotel]);
  const retry = () => {
    setLoad({ state: "loading" });
    fetchHotel();
  };

  if (forbidden) return <NoAccess description="Only this hotel's moderators can change its policies." homeHref="/manage" />;
  if (load.state === "loading") return <LoadingState label="Loading policies" />;
  if (load.state === "error") {
    // The public hotel page hides a deactivated hotel as a 404 (ACC-15).
    const gone = load.error instanceof ApiError && load.error.status === 404;
    return gone ? (
      <ErrorState title="Your hotel is deactivated" description="Its policies can't be changed while it's deactivated. Contact an administrator if this is a mistake." />
    ) : (
      <ErrorState title="Policies didn't load" description={load.error instanceof ApiError ? load.error.message : undefined} onRetry={retry} />
    );
  }

  const { hotel } = load;
  const policy = hotel.cancellationPolicy;
  const tiers: SavedTiers = {
    // Stored in hours. Not rounded: a threshold that isn't whole days (seeded or old data) shows as
    // e.g. 1.5 and the tier check asks for a whole number, instead of a save quietly changing it.
    tiers: (policy?.tiers ?? []).map((t) => ({ days: t.minHoursBefore / HOURS_PER_DAY, refundPercent: t.refundPercent })),
    version: policy?.version ?? null,
    updatedAt: policy?.updatedAt ?? null,
  };

  // PUT /hotels/:id/policies replaces the whole policy: its description and any fixed fees go (fees become 0).
  // This page can't edit either yet, so it says what a save removes.
  const fees = (policy?.tiers ?? []).filter((t) => t.flatFeeMinor > 0);
  const loss =
    policy?.description || fees.length ? (
      <ul className={styles.lossList}>
        {policy?.description ? <li>The policy text travelers see: &ldquo;{policy.description}&rdquo;</li> : null}
        {fees.length ? (
          <li>
            The fixed cancellation {fees.length === 1 ? "fee" : "fees"} of{" "}
            {fees.map((t) => formatMoney(t.flatFeeMinor, PRICE_CURRENCY)).join(", ")}: refunds will be the percentage only.
          </li>
        ) : null}
      </ul>
    ) : undefined;

  return (
    <PoliciesFrame sections={SECTIONS}>
      <TimesSection hotelId={hotelId} timeZone={hotel.timeZone} initial={{ checkIn: hotel.checkInTime, checkOut: hotel.checkOutTime }} onForbidden={() => setForbidden(true)} />
      <CancellationSection
        provider="hotel"
        event="check-in"
        dayField="daysBeforeCheckIn"
        initial={tiers}
        loss={loss}
        description="Cancelling at least the given number of days before check-in refunds that share of the stay. The tier with the most days that still fits applies; with no tier, there's no refund."
        save={async (next) => {
          const saved = await api<HotelPolicies>(`/hotels/${hotelId}/policies`, {
            method: "PUT",
            body: { cancellationTiers: next.map((t) => ({ daysBeforeCheckIn: t.days, refundPercent: t.refundPercent })) },
          });
          return {
            tiers: (saved.cancellationTiers ?? []).map((t) => ({ days: t.daysBeforeCheckIn, refundPercent: t.refundPercent })),
            version: saved.cancellationPolicyVersion,
            updatedAt: saved.updatedAt,
          };
        }}
        onForbidden={() => setForbidden(true)}
      />
    </PoliciesFrame>
  );
}

type Times = { checkIn: string; checkOut: string };
type TimesErrors = { checkIn?: string; checkOut?: string };

const LOCAL_TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const checkTime = (value: string, which: string) =>
  !value ? `Enter the ${which} time.` : LOCAL_TIME.test(value) ? undefined : `Enter the ${which} time as hours and minutes, like 14:00.`;

/** HTL-09 · The standard check-in and check-out times, in the hotel's own time. Saved together. */
function TimesSection({ hotelId, timeZone, initial, onForbidden }: { hotelId: string; timeZone: string; initial: Times; onForbidden: () => void }) {
  const { toast } = useToast();
  const [saved, setSaved] = useState(initial);
  const [draft, setDraft] = useState(initial);
  const [errors, setErrors] = useState<TimesErrors>({});
  const [problem, setProblem] = useState<Problem | null>(null);
  const [saving, setSaving] = useState(false);
  const focusInvalid = useFocusFirstInvalid(TIMES_ID);

  const dirty = draft.checkIn !== saved.checkIn || draft.checkOut !== saved.checkOut;
  useLeaveWarning(dirty);

  function edit(field: keyof Times, value: string) {
    setDraft((d) => ({ ...d, [field]: value }));
    setErrors((e) => ({ ...e, [field]: undefined }));
    setProblem(null);
  }

  function discard() {
    setDraft(saved);
    setErrors({});
    setProblem(null);
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (saving) return;
    setProblem(null);
    const found = { checkIn: checkTime(draft.checkIn, "check-in"), checkOut: checkTime(draft.checkOut, "check-out") };
    setErrors(found);
    if (found.checkIn || found.checkOut) return focusInvalid();
    setSaving(true);
    try {
      const next = await api<HotelPolicies>(`/hotels/${hotelId}/policies`, {
        method: "PUT",
        body: { checkInTime: draft.checkIn, checkOutTime: draft.checkOut },
      });
      const times = { checkIn: next.checkInTime, checkOut: next.checkOutTime };
      setSaved(times);
      setDraft(times);
      toast({ tone: "success", title: "Check-in and check-out times saved", description: `Check-in from ${times.checkIn}, check-out by ${times.checkOut}.` });
    } catch (err) {
      if (isForbidden(err)) return onForbidden();
      const fields = fieldDetails(err);
      const mapped = {
        // A rejected time was filled in (the empty check runs first), so it's the format.
        checkIn: fields.checkInTime ? "Enter the check-in time as hours and minutes, like 14:00." : undefined,
        checkOut: fields.checkOutTime ? "Enter the check-out time as hours and minutes, like 11:00." : undefined,
      };
      setErrors(mapped);
      if (mapped.checkIn || mapped.checkOut) focusInvalid();
      else setProblem(saveProblem(err, "hotel"));
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={onSubmit} noValidate>
      <SettingsSection
        id={TIMES_ID}
        title="Check-in and check-out"
        description={`Standard times for every stay, in the hotel's local time (${timeZone.replace(/_/g, " ")}).`}
        dirty={dirty}
        footer={<SectionButtons dirty={dirty} saving={saving} onDiscard={discard} />}
      >
        <div className={styles.fieldRow}>
          <TextField label="Check-in from" type="time" value={draft.checkIn} onChange={(e) => edit("checkIn", e.target.value)} error={errors.checkIn} disabled={saving} />
          <TextField label="Check-out by" type="time" value={draft.checkOut} onChange={(e) => edit("checkOut", e.target.value)} error={errors.checkOut} disabled={saving} />
        </div>
        {problem ? (
          <Alert tone="danger" title={problem.title}>
            {problem.message}
          </Alert>
        ) : null}
      </SettingsSection>
    </form>
  );
}
