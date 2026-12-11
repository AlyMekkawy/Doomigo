"use client";

import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import {
  FormSection,
  ManagementFormLayout,
  PageHeader,
  type FormSectionStatus,
} from "@/src/components/layouts";
import {
  AirportPicker,
  Alert,
  Button,
  ButtonLink,
  ConfirmDialog,
  StatusBadge,
  TextArea,
  TextField,
  useToast,
} from "@/src/components/ui";
import { api, redirectingToSignIn } from "@/src/lib/api";
import { focusFirstError } from "@/src/lib/auth";
import { formatDate, formatLocalTime, formatMoney } from "@/src/lib/format";
import {
  ConflictError,
  DomainError,
  ValidationError,
} from "@/src/shared/errors/domain-error";
import { createCreateFlightWithCabinsUseCase } from "../application/create-flight-with-cabins.use-case";
import {
  nextAvailableCabinClass,
  parsePriceToMinor,
  priceInputFromMinor,
  seatsTaken,
  validateCabinDrafts,
  validateFlightEdit,
  type CabinEditDraft,
  type CabinFormDraft,
  type CabinFormField,
  type FlightFormField,
} from "../domain/flight-form.rules";
import { flightMinutes } from "../domain/flight-time";
import { CABIN_CLASS_LABELS } from "../domain/flight.rules";
import type { AirlineFlight, CabinClass, FlightAirport, FlightDetails } from "../domain/flight.types";
import {
  createFlightCreateHttpGateway,
  createFlightEditHttpGateway,
} from "../infrastructure/flight.http-gateway";
import { CabinDraftsSection } from "./cabin-drafts-section";
import { cabinProblems, ErrorSummary, FlightDuration, type Problem } from "./flight-form-parts";
import styles from "./new-flight-form.module.css";

const MAX_REASON = 500;

type Pending = "discard" | "cancel";

const localWhen = (local: string) => `${formatDate(local)}, ${formatLocalTime(local)}`;

/** M-11 · Edit a Scheduled flight's airports, local times and cabins, or cancel it (FLT-04, FLT-05, FLT-06, FLT-30). */
export function EditFlightForm({ flight }: { flight: FlightDetails }) {
  const router = useRouter();
  const { toast } = useToast();
  const leaving = useRef(false);
  const nextCabinKey = useRef(1);
  const formErrorRef = useRef<HTMLDivElement>(null);
  const summaryRef = useRef<HTMLDivElement>(null);

  // The flight as last saved: edits are diffed against it, and a partial save moves it forward.
  const [saved, setSaved] = useState<AirlineFlight>(flight);
  const [originAirport, setOriginAirport] = useState<FlightAirport | null>(flight.originAirport);
  const [destAirport, setDestAirport] = useState<FlightAirport | null>(flight.destinationAirport);
  const [departureLocal, setDepartureLocal] = useState(flight.departureLocal);
  const [arrivalLocal, setArrivalLocal] = useState(flight.arrivalLocal);
  const [cabinEdits, setCabinEdits] = useState<Record<string, CabinEditDraft>>({});
  const [drafts, setDrafts] = useState<CabinFormDraft[]>([]);

  const [flightErrors, setFlightErrors] = useState<Partial<Record<FlightFormField, string>>>({});
  const [cabinErrors, setCabinErrors] = useState<Record<string, Partial<Record<"capacity" | "price", string>>>>({});
  const [draftErrors, setDraftErrors] = useState<Record<string, Partial<Record<CabinFormField, string>>>>({});
  const [formError, setFormError] = useState<string | null>(null);
  // A partial save: the flight changes went through, a new cabin didn't. Warning, not failure.
  const [partial, setPartial] = useState(false);
  const [showSummary, setShowSummary] = useState(false);
  const [busy, setBusy] = useState(false);
  const [pending, setPending] = useState<Pending | null>(null);
  const [leaveTo, setLeaveTo] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const [dialogError, setDialogError] = useState<string | null>(null);

  const edit = useMemo(() => createFlightEditHttpGateway(api), []);
  const addCabins = useMemo(
    () => createCreateFlightWithCabinsUseCase(createFlightCreateHttpGateway(api)),
    [],
  );

  const inactive = saved.status !== "SCHEDULED";
  const takenTotal = saved.cabins.reduce((sum, c) => sum + seatsTaken(c), 0);
  // FLT-05: the backend refuses new airports once any seat is booked or held.
  const airportsLocked = takenTotal > 0;
  const cabinValue = (id: string, field: keyof CabinEditDraft) => {
    const draft = cabinEdits[id]?.[field];
    if (draft !== undefined) return draft;
    const cabin = saved.cabins.find((c) => c.id === id)!;
    return field === "capacity" ? String(cabin.capacity) : priceInputFromMinor(cabin.priceMinor);
  };

  const scheduleChanged =
    (originAirport?.iataCode ?? "") !== saved.originAirportId ||
    (destAirport?.iataCode ?? "") !== saved.destinationAirportId ||
    departureLocal !== saved.departureLocal ||
    arrivalLocal !== saved.arrivalLocal;
  const timesChanged = departureLocal !== saved.departureLocal || arrivalLocal !== saved.arrivalLocal;
  const cabinsChanged = saved.cabins.some(
    (c) =>
      cabinValue(c.id, "capacity").trim() !== String(c.capacity) ||
      parsePriceToMinor(cabinValue(c.id, "price")) !== c.priceMinor,
  );
  const dirty = !inactive && (scheduleChanged || cabinsChanged || drafts.length > 0);

  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => {
      if (!leaving.current && !redirectingToSignIn) event.preventDefault();
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  // Any in-app link (sidebar, header, Cancel) would drop the edits with no prompt: beforeunload
  // doesn't fire for client-side navigation. Capture on document runs before Next's Link handler.
  useEffect(() => {
    if (!(busy || dirty)) return;
    const onClick = (event: globalThis.MouseEvent) => {
      if (event.defaultPrevented || event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
      const link = (event.target as Element | null)?.closest?.("a[href]");
      if (!(link instanceof HTMLAnchorElement) || link.target === "_blank" || link.hasAttribute("download")) return;
      const url = new URL(link.href, window.location.href);
      if (url.origin !== window.location.origin || url.pathname === window.location.pathname) return;
      event.preventDefault();
      event.stopPropagation();
      if (!busy) {
        setLeaveTo(url.pathname + url.search + url.hash);
        setPending("discard");
      }
    };
    document.addEventListener("click", onClick, true);
    return () => document.removeEventListener("click", onClick, true);
  }, [busy, dirty]);

  const showFormError = (message: string, form: HTMLFormElement, hasFieldError: boolean) => {
    setPartial(false);
    setFormError(message);
    if (hasFieldError) focusFirstError(form);
    else requestAnimationFrame(() => formErrorRef.current?.focus());
  };

  const done = (title: string, description?: string) => {
    leaving.current = true;
    toast({ title, description, tone: "success" });
    router.push("/manage/flights");
    router.refresh();
  };

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (inactive || busy) return;
    const form = event.currentTarget;
    setFormError(null);

    const res = validateFlightEdit(saved, {
      originAirport,
      destinationAirport: destAirport,
      departureLocal,
      arrivalLocal,
      cabins: cabinEdits,
    });
    const newCabins = drafts.length > 0 ? validateCabinDrafts(drafts) : { hasErrors: false, byKey: {}, values: [] };
    setFlightErrors(res.errors);
    setCabinErrors(res.cabinErrors);
    setDraftErrors(newCabins.byKey);
    if (!res.patch || newCabins.hasErrors) {
      const count = [res.errors, ...Object.values(res.cabinErrors), ...Object.values(newCabins.byKey)].reduce(
        (n, row) => n + Object.values(row).filter(Boolean).length,
        0,
      );
      setShowSummary(count >= 2);
      if (count >= 2) requestAnimationFrame(() => summaryRef.current?.focus());
      else focusFirstError(form);
      return;
    }
    setShowSummary(false);
    if (Object.keys(res.patch).length === 0 && newCabins.values.length === 0) return;

    setBusy(true);
    let latest = saved;
    try {
      if (Object.keys(res.patch).length > 0) {
        latest = await edit.updateFlight(saved.id, res.patch);
        setSaved(latest);
        setCabinEdits({});
      }
      if (newCabins.values.length > 0) {
        const outcome = await addCabins({
          flight: {
            flightNumber: latest.flightNumber,
            originAirportId: latest.originAirportId,
            destinationAirportId: latest.destinationAirportId,
            departureLocal: latest.departureLocal,
            arrivalLocal: latest.arrivalLocal,
          },
          cabins: newCabins.values,
          createdFlight: latest,
        });
        if (outcome.status === "partial") {
          setSaved(outcome.flight);
          const remaining = new Set(outcome.remainingCabins.map((c) => c.cabinClass));
          const left = drafts.filter((d) => remaining.has(d.cabinClass as CabinClass));
          setDrafts(left);
          const failing = left.find((d) => d.cabinClass === outcome.failedCabinClass);
          const fieldErrors = outcome.error instanceof ValidationError ? outcome.error.fieldErrors : {};
          if (failing) {
            setDraftErrors({
              [failing.key]: {
                capacity: fieldErrors.capacity,
                price: fieldErrors.priceMinor,
                freeBagCount: fieldErrors.freeBagCount,
                maxWeightKgPerBag: fieldErrors.maxWeightKgPerBag,
                cabinClass: fieldErrors.cabinClass,
              },
            });
          }
          setBusy(false);
          showFormError(
            `Your other changes were saved, but the ${CABIN_CLASS_LABELS[outcome.failedCabinClass]} cabin wasn't added: ${outcome.error.message}`,
            form,
            Object.values(fieldErrors).some(Boolean),
          );
          setPartial(true);
          return;
        }
      }
      done(`Flight ${saved.flightNumber} saved`, timesChanged ? "Passengers with confirmed bookings are told about the new times." : undefined);
    } catch (err) {
      setBusy(false);
      if (err instanceof ValidationError) {
        const fe = err.fieldErrors;
        const next = {
          originAirportId: fe.originAirportId,
          destinationAirportId: fe.destinationAirportId,
          departureLocal: fe.departureLocal,
          arrivalLocal: fe.arrivalLocal,
        };
        setFlightErrors(next);
        showFormError(err.message, form, Object.values(next).some(Boolean));
        return;
      }
      if (err instanceof ConflictError && err.code === "FLIGHT_HAS_BOOKINGS") {
        setFlightErrors({ originAirportId: "Someone booked this flight, so its airports can't change now." });
        showFormError(`${err.message}. Put the airports back to save your other changes.`, form, true);
        return;
      }
      if (err instanceof ConflictError && err.code === "INVALID_STATE_TRANSITION") {
        showFormError(`${err.message}. Reload the page to see the flight's current status.`, form, false);
        return;
      }
      showFormError(
        err instanceof DomainError ? err.message : "The flight couldn't be saved. Check your connection and try again.",
        form,
        false,
      );
    }
  }

  async function cancelFlight() {
    setDialogError(null);
    try {
      const result = await edit.cancelFlight(saved.id, reason);
      setPending(null);
      const settled = result.cancelledBookings + result.expiredBookings;
      done(
        `Flight ${saved.flightNumber} cancelled`,
        settled > 0
          ? `${result.cancelledBookings} confirmed ${result.cancelledBookings === 1 ? "booking was" : "bookings were"} cancelled with a full refund, and ${result.expiredBookings} unpaid ${result.expiredBookings === 1 ? "hold was" : "holds were"} released.`
          : "It had no bookings.",
      );
    } catch (err) {
      setDialogError(err instanceof DomainError ? err.message : "The flight couldn't be cancelled. Check your connection and try again.");
    }
  }

  const handleChangeDraft = (key: string, patch: Partial<CabinFormDraft>) => {
    const updated = drafts.map((d) => (d.key === key ? { ...d, ...patch } : d));
    setDrafts(updated);
    if (Object.values(draftErrors[key] ?? {}).some(Boolean)) {
      setDraftErrors((prev) => ({ ...prev, [key]: validateCabinDrafts(updated).byKey[key] ?? {} }));
    }
  };

  const setCabinField = (id: string, field: keyof CabinEditDraft, value: string) => {
    setCabinEdits((prev) => ({
      ...prev,
      [id]: { capacity: cabinValue(id, "capacity"), price: cabinValue(id, "price"), [field]: value },
    }));
    if (cabinErrors[id]?.[field]) setCabinErrors((prev) => ({ ...prev, [id]: { ...prev[id], [field]: undefined } }));
  };

  const scheduleErrors = Object.values(flightErrors).filter(Boolean).length;
  const cabinErrorCount =
    Object.values(cabinErrors).reduce((n, row) => n + Object.values(row).filter(Boolean).length, 0) +
    Object.values(draftErrors).reduce((n, row) => n + Object.values(row).filter(Boolean).length, 0);
  const problemCount = scheduleErrors + cabinErrorCount;
  const status = (bad: boolean): FormSectionStatus | undefined => (inactive ? undefined : bad ? "error" : "complete");
  const routeBad = Boolean(flightErrors.originAirportId || flightErrors.destinationAirportId);
  const timesBad = Boolean(flightErrors.departureLocal || flightErrors.arrivalLocal);

  const route = `${saved.originAirportId} → ${saved.destinationAirportId}`;
  const cabinTitle = (idx: number, cls: CabinClass) => `Cabin ${idx + 1} · ${CABIN_CLASS_LABELS[cls]}`;
  const problems: Problem[] = [
    ...(["originAirportId", "destinationAirportId", "departureLocal", "arrivalLocal"] as const)
      .filter((f) => flightErrors[f])
      .map((f) => ({
        id: f,
        label: { originAirportId: "Departure airport", destinationAirportId: "Arrival airport", departureLocal: "Departure (local time)", arrivalLocal: "Arrival (local time)" }[f],
        message: flightErrors[f]!,
      })),
    ...saved.cabins.flatMap((c, i) => cabinProblems(cabinTitle(i, c.cabinClass), c.id, cabinErrors[c.id] ?? {})),
    ...drafts.flatMap((d, i) =>
      cabinProblems(`Cabin ${saved.cabins.length + i + 1}${d.cabinClass in CABIN_CLASS_LABELS ? ` · ${CABIN_CLASS_LABELS[d.cabinClass as CabinClass]}` : ""}`, d.key, draftErrors[d.key] ?? {}),
    ),
  ];
  const usedClasses = saved.cabins.map((c) => c.cabinClass);

  const savedCabins = (
    <div className={styles.cabinList}>
      {saved.cabins.map((cabin, idx) => {
        const taken = seatsTaken(cabin);
        const errors = cabinErrors[cabin.id] ?? {};
        return (
          <div key={cabin.id} className={styles.cabinCard}>
            <div className={styles.cabinHeader}>
              <h3 className={styles.cabinTitle}>
                Cabin {idx + 1} · {CABIN_CLASS_LABELS[cabin.cabinClass]}
              </h3>
              <span className={styles.hintText}>
                <span className="dg-tnum">{cabin.seatsAvailable} of {cabin.capacity}</span> seats left · {cabin.freeBagCount} free {cabin.freeBagCount === 1 ? "bag" : "bags"}, up to {cabin.maxWeightKgPerBag} kg each
              </span>
            </div>
            {inactive ? (
              <dl className={styles.lockedSummary}>
                <div className={styles.lockedItem}>
                  <dt>Seats</dt>
                  <dd className="dg-tnum">{cabin.capacity}</dd>
                </div>
                <div className={styles.lockedItem}>
                  <dt>Adult fare</dt>
                  <dd className="dg-tnum">{formatMoney(cabin.priceMinor, cabin.currency)}</dd>
                </div>
              </dl>
            ) : (
              <div className={styles.cabinGrid}>
                <TextField
                  label="Seats"
                  id={`capacity-${cabin.id}`}
                  name={`capacity-${cabin.id}`}
                  type="number"
                  min={Math.max(1, taken)}
                  step={1}
                  inputMode="numeric"
                  autoComplete="off"
                  value={cabinValue(cabin.id, "capacity")}
                  error={errors.capacity}
                  help={taken > 0 ? `${taken} booked or held, so at least ${taken}.` : "None booked or held yet."}
                  onChange={(e) => setCabinField(cabin.id, "capacity", e.target.value)}
                />
                <TextField
                  label={`Adult fare (${cabin.currency})`}
                  id={`price-${cabin.id}`}
                  name={`price-${cabin.id}`}
                  type="number"
                  min={0.01}
                  step={0.01}
                  inputMode="decimal"
                  autoComplete="off"
                  value={cabinValue(cabin.id, "price")}
                  error={errors.price}
                  help="Bookings already made keep their fare."
                  onChange={(e) => setCabinField(cabin.id, "price", e.target.value)}
                />
              </div>
            )}
          </div>
        );
      })}
    </div>
  );

  return (
    <>
      <ManagementFormLayout
        onSubmit={onSubmit}
        aria-label={`Edit flight ${saved.flightNumber}`}
        header={
          <PageHeader
            density="compact"
            title={<span translate="no">Flight {saved.flightNumber}</span>}
            meta={
              <span className={styles.meta}>
                <span className="dg-mono" translate="no">{route}</span>
                <StatusBadge kind="flight" status={saved.status} />
              </span>
            }
            actions={
              <ButtonLink href={`/manage/flights/${saved.id}/bookings`} variant="secondary">
                View bookings
              </ButtonLink>
            }
          />
        }
        sections={[
          { id: "route", label: "Route", status: status(routeBad) },
          { id: "schedule", label: "Local schedule", status: status(timesBad) },
          { id: "cabins", label: "Cabins & fares", status: status(cabinErrorCount > 0) },
          ...(inactive ? [] : [{ id: "danger-zone", label: "Danger zone" }]),
        ]}
        dirty={dirty}
        problems={
          problemCount > 0
            ? `${problemCount} ${problemCount === 1 ? "field needs" : "fields need"} attention`
            : undefined
        }
        actions={
          inactive ? (
            <ButtonLink href="/manage/flights" variant="primary">Back to flights</ButtonLink>
          ) : (
            <>
              <ButtonLink href="/manage/flights" variant="ghost">Back to flights</ButtonLink>
              <Button type="submit" variant="primary" loading={busy} loadingLabel="Saving…" disabled={!dirty}>
                Save changes
              </Button>
            </>
          )
        }
        dangerZone={
          inactive ? undefined : (
            <div id="danger-zone" className={styles.danger}>
              <h2 className={styles.dangerTitle}>Danger zone</h2>
              <div className={styles.dangerRow}>
                <div>
                  <h3 className={styles.dangerHeading}>Cancel this flight</h3>
                  <p className={styles.dangerText}>
                    It leaves search at once. Confirmed bookings are cancelled with a full refund, and every passenger is told. This can&apos;t be undone.
                  </p>
                </div>
                <Button
                  variant="secondary"
                  disabled={busy}
                  onClick={() => {
                    setDialogError(null);
                    setPending("cancel");
                  }}
                >
                  Cancel flight
                </Button>
              </div>
            </div>
          )
        }
      >
        {inactive ? (
          <Alert tone="info" title={saved.status === "CANCELLED" ? "This flight is cancelled" : "This flight has departed"}>
            Only scheduled flights can be edited or cancelled.
          </Alert>
        ) : null}

        {showSummary && problems.length >= 2 ? <ErrorSummary problems={problems} summaryRef={summaryRef} /> : null}

        {formError ? (
          <div ref={formErrorRef} tabIndex={-1} className={styles.summary}>
            <Alert tone={partial ? "warning" : "danger"} title={partial ? "Some changes were saved" : "The flight couldn't be saved"}>
              {formError}
            </Alert>
          </div>
        ) : null}

        {/* Locked while saving, so nothing typed during the request is lost. */}
        <fieldset disabled={busy} className={styles.fields}>
          <FormSection
            id="route"
            title="Route"
            description={
              inactive
                ? undefined
                : airportsLocked
                  ? "Airports can't change once a seat is booked or held."
                  : "The flight number can't change. Airports can change until the first seat is booked or held."
            }
          >
            {inactive || airportsLocked ? (
              <dl className={styles.lockedSummary}>
                <div className={styles.lockedItem}>
                  <dt>Departure airport</dt>
                  <dd>{flight.originAirport.name} <span className="dg-mono" translate="no">({saved.originAirportId})</span></dd>
                </div>
                <div className={styles.lockedItem}>
                  <dt>Arrival airport</dt>
                  <dd>{flight.destinationAirport.name} <span className="dg-mono" translate="no">({saved.destinationAirportId})</span></dd>
                </div>
              </dl>
            ) : (
              <>
                <AirportPicker
                  id="originAirportId"
                  label="Departure airport"
                  name="originAirportId"
                  value={originAirport}
                  error={flightErrors.originAirportId}
                  onChange={(airport) => {
                    setOriginAirport(airport);
                    if (flightErrors.originAirportId) setFlightErrors((prev) => ({ ...prev, originAirportId: undefined }));
                  }}
                />
                <AirportPicker
                  id="destinationAirportId"
                  label="Arrival airport"
                  name="destinationAirportId"
                  value={destAirport}
                  error={flightErrors.destinationAirportId}
                  onChange={(airport) => {
                    setDestAirport(airport);
                    if (flightErrors.destinationAirportId) setFlightErrors((prev) => ({ ...prev, destinationAirportId: undefined }));
                  }}
                />
              </>
            )}
          </FormSection>

          <FormSection
            id="schedule"
            title="Local schedule"
            description={
              inactive
                ? undefined
                : "Each time is the airport's own local time. Passengers with confirmed bookings are told when it changes."
            }
          >
            {inactive ? (
              <dl className={styles.lockedSummary}>
                <div className={styles.lockedItem}>
                  <dt>Departure ({saved.originTimeZone})</dt>
                  <dd className="dg-tnum">{localWhen(saved.departureLocal)}</dd>
                </div>
                <div className={styles.lockedItem}>
                  <dt>Arrival ({saved.destinationTimeZone})</dt>
                  <dd className="dg-tnum">{localWhen(saved.arrivalLocal)}</dd>
                </div>
              </dl>
            ) : (
              <>
                <TextField
                  id="departureLocal"
                  label="Departure (local time)"
                  name="departureLocal"
                  type="datetime-local"
                  autoComplete="off"
                  value={departureLocal}
                  error={flightErrors.departureLocal}
                  help={originAirport ? `Local clock at ${originAirport.name} (${originAirport.iataCode}, ${originAirport.timeZone})` : "Pick a departure airport to confirm its time zone."}
                  onChange={(e) => {
                    setDepartureLocal(e.target.value);
                    if (flightErrors.departureLocal) setFlightErrors((prev) => ({ ...prev, departureLocal: undefined }));
                  }}
                />
                <TextField
                  id="arrivalLocal"
                  label="Arrival (local time)"
                  name="arrivalLocal"
                  type="datetime-local"
                  autoComplete="off"
                  value={arrivalLocal}
                  error={flightErrors.arrivalLocal}
                  help={destAirport ? `Local clock at ${destAirport.name} (${destAirport.iataCode}, ${destAirport.timeZone})` : "Pick an arrival airport to confirm its time zone."}
                  onChange={(e) => {
                    setArrivalLocal(e.target.value);
                    if (flightErrors.arrivalLocal) setFlightErrors((prev) => ({ ...prev, arrivalLocal: undefined }));
                  }}
                />
                <FlightDuration
                  minutes={flightMinutes(departureLocal, originAirport?.timeZone, arrivalLocal, destAirport?.timeZone)}
                />
              </>
            )}
          </FormSection>

          {inactive ? (
            <FormSection id="cabins" title="Cabins & fares">
              {savedCabins}
            </FormSection>
          ) : (
            <CabinDraftsSection
              description="Change seats and fares, or add a class the flight doesn't have yet. Baggage is set when a cabin is added."
              existing={savedCabins}
              lockedClasses={usedClasses}
              minDrafts={0}
              drafts={drafts}
              errorsByKey={draftErrors}
              onChangeDraft={handleChangeDraft}
              onBlurField={(key, field) =>
                setDraftErrors((prev) => ({ ...prev, [key]: { ...prev[key], [field]: validateCabinDrafts(drafts).byKey[key]?.[field] } }))
              }
              onAddCabin={() => {
                const cabinClass = nextAvailableCabinClass([...usedClasses, ...drafts.map((d) => d.cabinClass)]);
                if (!cabinClass) return;
                setDrafts((prev) => [
                  ...prev,
                  { key: `new-${nextCabinKey.current++}`, cabinClass, capacity: "150", price: "", freeBagCount: "1", maxWeightKgPerBag: "23" },
                ]);
              }}
              onRemoveCabin={(key) => {
                setDrafts((prev) => prev.filter((d) => d.key !== key));
                setDraftErrors((prev) => {
                  const next = { ...prev };
                  delete next[key];
                  return next;
                });
              }}
            />
          )}
        </fieldset>
      </ManagementFormLayout>

      <ConfirmDialog
        open={pending === "discard"}
        onCancel={() => {
          setPending(null);
          setLeaveTo(null);
        }}
        onConfirm={() => {
          leaving.current = true;
          setPending(null);
          router.push(leaveTo ?? "/manage/flights");
        }}
        title="Discard your changes?"
        body="The changes you made to this flight won't be saved."
        tone="destructive"
        confirmLabel="Discard changes"
        cancelLabel="Keep editing"
      />

      <ConfirmDialog
        open={pending === "cancel"}
        onCancel={() => setPending(null)}
        onConfirm={cancelFlight}
        title={`Cancel flight ${saved.flightNumber}?`}
        details={[
          { label: "Route", value: route },
          { label: "Departs", value: `${localWhen(saved.departureLocal)} (${saved.originTimeZone})` },
          { label: "Seats booked or held", value: takenTotal },
        ]}
        tone="destructive"
        confirmLabel="Cancel flight"
        cancelLabel="Keep flight"
        busyLabel="Cancelling…"
        error={dialogError}
      >
        <p className={styles.hintText}>
          Confirmed bookings are cancelled with a 100% refund and unpaid holds are released. Every passenger is told, with your reason if you give one.
          {dirty ? " Your unsaved changes will be lost." : ""}
        </p>
        <TextArea
          label="Reason for passengers"
          name="reason"
          autoComplete="off"
          optional
          rows={3}
          maxLength={MAX_REASON}
          help="For example: Aircraft unavailable."
          value={reason}
          onChange={(e) => setReason(e.target.value)}
        />
      </ConfirmDialog>
    </>
  );
}
