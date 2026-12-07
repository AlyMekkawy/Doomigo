"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { ErrorState, LoadingState, NoAccess, SettingsSection } from "@/src/components/layouts";
import { Alert, TextField, useToast } from "@/src/components/ui";
import { api, ApiError } from "@/src/lib/api";
import { formatMoney } from "@/src/lib/format";
import {
  AIRLINE_MAX_DAYS,
  AIRLINE_MAX_TIERS,
  MAX_EXTRA_BAGS,
  PRICE_CURRENCY,
  checkPrice,
  checkWhole,
  parsePriceMinor,
  parseWhole,
  priceText,
} from "./policy-form";
import {
  CANCELLATION_ID,
  CancellationSection,
  PoliciesFrame,
  SectionButtons,
  SectionMeta,
  fieldDetails,
  isForbidden,
  saveProblem,
  useFocusFirstInvalid,
  useLeaveWarning,
  type Problem,
  type SavedTiers,
} from "./PolicyParts";
import styles from "./Policies.module.css";

type BaggagePolicy = { version: number; updatedAt: string; extraBagPriceMinor: number; maxExtraBagsPerPassenger: number };
type CancellationPolicy = { version: number; updatedAt: string; cancellationTiers: { daysBeforeDeparture: number; refundPercent: number }[] };

const BAGGAGE_ID = "baggage";
const SECTIONS = [
  { id: BAGGAGE_ID, label: "Extra baggage" },
  { id: CANCELLATION_ID, label: "Cancellation refunds" },
];

const toSaved = (policy: CancellationPolicy | undefined): SavedTiers => ({
  tiers: (policy?.cancellationTiers ?? []).map((t) => ({ days: t.daysBeforeDeparture, refundPercent: t.refundPercent })),
  version: policy?.version ?? null,
  updatedAt: policy?.updatedAt ?? null,
});

type Load = { state: "loading" } | { state: "ready"; baggage: BaggagePolicy | null; cancellation: SavedTiers } | { state: "error"; error: unknown };

/** M-13 · Airline policies: extra baggage (FLT-08) and cancellation refunds (FLT-09). */
export function AirlinePolicies({ airlineId }: { airlineId: string }) {
  const [load, setLoad] = useState<Load>({ state: "loading" });
  const [forbidden, setForbidden] = useState(false);

  // The first load starts in "loading"; Retry sets it again before asking.
  const fetchAll = useCallback(() => {
    // An empty 200 body (no policy yet) reads as undefined.
    Promise.all([
      api<BaggagePolicy | undefined>(`/airlines/${airlineId}/baggage-policy`),
      api<CancellationPolicy | undefined>(`/airlines/${airlineId}/cancellation-policy`),
    ])
      .then(([baggage, cancellation]) => setLoad({ state: "ready", baggage: baggage ?? null, cancellation: toSaved(cancellation) }))
      .catch((error: unknown) => setLoad({ state: "error", error }));
  }, [airlineId]);

  useEffect(() => fetchAll(), [fetchAll]);
  const retry = () => {
    setLoad({ state: "loading" });
    fetchAll();
  };

  if (forbidden || (load.state === "error" && isForbidden(load.error))) {
    return <NoAccess description="Only this airline's moderators can change its policies." homeHref="/manage" />;
  }
  if (load.state === "loading") return <LoadingState label="Loading policies" />;
  if (load.state === "error") {
    const gone = load.error instanceof ApiError && load.error.status === 404;
    return gone ? (
      <ErrorState title="Your airline is deactivated" description="Its policies can't be changed while it's deactivated. Contact an administrator if this is a mistake." />
    ) : (
      <ErrorState title="Policies didn't load" description={load.error instanceof ApiError ? load.error.message : undefined} onRetry={retry} />
    );
  }

  return (
    <PoliciesFrame sections={SECTIONS}>
      <BaggageSection airlineId={airlineId} initial={load.baggage} onForbidden={() => setForbidden(true)} />
      <CancellationSection
        provider="airline"
        event="departure"
        dayField="daysBeforeDeparture"
        initial={load.cancellation}
        maxTiers={AIRLINE_MAX_TIERS}
        maxDays={AIRLINE_MAX_DAYS}
        // GET /airlines/:id/cancellation-policy doesn't return the fixed fees, and its PUT stores 0 for each.
        previewNote="Percentages only: fixed cancellation fees, if your airline has any, aren't shown here."
        loss="Any fixed cancellation fee on these tiers. Refunds for new bookings will be the percentage only."
        description="Cancelling at least the given number of days before departure refunds that share of the fare. The tier with the most days that still fits applies; with no tier, there's no refund."
        save={async (tiers) =>
          toSaved(
            await api<CancellationPolicy>(`/airlines/${airlineId}/cancellation-policy`, {
              method: "PUT",
              body: { cancellationTiers: tiers.map((t) => ({ daysBeforeDeparture: t.days, refundPercent: t.refundPercent })) },
            }),
          )
        }
        onForbidden={() => setForbidden(true)}
      />
    </PoliciesFrame>
  );
}

type BaggageDraft = { price: string; bags: string };
type BaggageErrors = { price?: string; bags?: string };

const draftOf = (policy: BaggagePolicy | null): BaggageDraft =>
  policy ? { price: priceText(policy.extraBagPriceMinor), bags: String(policy.maxExtraBagsPerPassenger) } : { price: "", bags: "" };

// Compared as values once they parse, so "25" and "25.00" are the same price and a save can't raise the version for nothing.
const priceKey = (text: string) => parsePriceMinor(text) ?? text.trim();
const bagsKey = (text: string) => parseWhole(text) ?? text.trim();
const sameDraft = (a: BaggageDraft, b: BaggageDraft) => priceKey(a.price) === priceKey(b.price) && bagsKey(a.bags) === bagsKey(b.bags);

function checkBaggage(draft: BaggageDraft): BaggageErrors {
  return {
    price: checkPrice(draft.price),
    bags: checkWhole(draft.bags, { label: "the most extra bags one passenger can add", min: 0, max: MAX_EXTRA_BAGS }),
  };
}

/** FLT-08 · Price per extra bag and the most extra bags per passenger. A save replaces both. */
function BaggageSection({ airlineId, initial, onForbidden }: { airlineId: string; initial: BaggagePolicy | null; onForbidden: () => void }) {
  const { toast } = useToast();
  const [saved, setSaved] = useState(initial);
  const [draft, setDraft] = useState(() => draftOf(initial));
  const [submitted, setSubmitted] = useState(false);
  const [serverErrors, setServerErrors] = useState<BaggageErrors>({});
  const [problem, setProblem] = useState<Problem | null>(null);
  const [saving, setSaving] = useState(false);
  const focusInvalid = useFocusFirstInvalid(BAGGAGE_ID);

  const dirty = !sameDraft(draft, draftOf(saved));
  useLeaveWarning(dirty);
  const errors = checkBaggage(draft);
  // Only what was typed is checked while editing; empty fields count once Save was pressed.
  const shownError = (field: keyof BaggageDraft) => serverErrors[field] ?? (submitted || draft[field].trim() ? errors[field] : undefined);

  function edit(field: keyof BaggageDraft, value: string) {
    setDraft((d) => ({ ...d, [field]: value }));
    setServerErrors((e) => ({ ...e, [field]: undefined }));
    setProblem(null);
  }

  function discard() {
    setDraft(draftOf(saved));
    setSubmitted(false);
    setServerErrors({});
    setProblem(null);
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (saving) return;
    setSubmitted(true);
    setProblem(null);
    if (errors.price || errors.bags) return focusInvalid();
    setSaving(true);
    try {
      const next = await api<BaggagePolicy>(`/airlines/${airlineId}/baggage-policy`, {
        method: "PUT",
        body: { extraBagPriceMinor: parsePriceMinor(draft.price), maxExtraBagsPerPassenger: Number(draft.bags.trim()) },
      });
      setSaved(next);
      setDraft(draftOf(next));
      setSubmitted(false);
      toast({ tone: "success", title: "Baggage policy saved", description: `Version ${next.version}. New bookings use it from now on.` });
    } catch (err) {
      if (isForbidden(err)) return onForbidden();
      const fields = fieldDetails(err);
      // The checks above match the backend's, so these only show if the two ever disagree.
      const mapped: BaggageErrors = {
        price: fields.extraBagPriceMinor ? "Enter a price more than 0, like 25 or 25.50." : undefined,
        bags: fields.maxExtraBagsPerPassenger ? `Enter a number from 0 to ${MAX_EXTRA_BAGS}.` : undefined,
      };
      setServerErrors(mapped);
      if (mapped.price || mapped.bags) focusInvalid();
      else setProblem(saveProblem(err, "airline"));
    } finally {
      setSaving(false);
    }
  }

  const bags = Number(saved?.maxExtraBagsPerPassenger);
  const summary = !saved
    ? "No extra-baggage policy yet, so passengers can't add extra bags."
    : bags === 0
      ? "Passengers can't add extra bags."
      : `Passengers can add up to ${bags} extra ${bags === 1 ? "bag" : "bags"} at ${formatMoney(saved.extraBagPriceMinor, PRICE_CURRENCY)} each.`;

  return (
    <form onSubmit={onSubmit} noValidate>
      <SettingsSection
        id={BAGGAGE_ID}
        title="Extra baggage"
        description="What passengers pay to add bags to a booking. Each extra bag can weigh as much as the free checked bag of their cabin."
        dirty={dirty}
        footer={<SectionButtons dirty={dirty} saving={saving} onDiscard={discard} />}
      >
        <SectionMeta version={saved?.version ?? null} updatedAt={saved?.updatedAt ?? null} />
        <p className={styles.summary}>{summary}</p>
        <div className={styles.fieldRow}>
          <TextField
            label={`Price per extra bag (${PRICE_CURRENCY})`}
            inputMode="decimal"
            autoComplete="off"
            placeholder="25.00"
            value={draft.price}
            onChange={(e) => edit("price", e.target.value)}
            error={shownError("price")}
            disabled={saving}
          />
          <TextField
            label="Most extra bags per passenger"
            help={`0 to ${MAX_EXTRA_BAGS}. 0 means passengers can't add bags.`}
            inputMode="numeric"
            autoComplete="off"
            value={draft.bags}
            onChange={(e) => edit("bags", e.target.value)}
            error={shownError("bags")}
            disabled={saving}
          />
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
