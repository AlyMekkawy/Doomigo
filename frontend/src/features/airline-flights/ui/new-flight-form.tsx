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
  TextField,
  useToast,
  type Airport,
} from "@/src/components/ui";
import { api, redirectingToSignIn } from "@/src/lib/api";
import { focusFirstError } from "@/src/lib/auth";
import {
  ConflictError,
  DomainError,
  ValidationError,
} from "@/src/shared/errors/domain-error";
import { createCreateFlightWithCabinsUseCase } from "../application/create-flight-with-cabins.use-case";
import {
  nextAvailableCabinClass,
  validateCabinDrafts,
  validateFlightFormDraft,
  type CabinFormDraft,
  type CabinFormField,
  type FlightFormDraft,
  type FlightFormField,
} from "../domain/flight-form.rules";
import { flightMinutes } from "../domain/flight-time";
import { CABIN_CLASS_LABELS } from "../domain/flight.rules";
import type { CabinClass } from "../domain/flight.types";
import { createFlightCreateHttpGateway } from "../infrastructure/flight.http-gateway";
import { CabinDraftsSection } from "./cabin-drafts-section";
import { cabinProblems, ErrorSummary, FlightDuration, type Problem } from "./flight-form-parts";
import styles from "./new-flight-form.module.css";

function makeCabinDraft(key: string, cabinClass: CabinClass): CabinFormDraft {
  return {
    key,
    cabinClass,
    capacity: "150",
    price: "",
    freeBagCount: "1",
    maxWeightKgPerBag: "23",
  };
}

const FIRST_CABIN = makeCabinDraft("cabin-1", "ECONOMY");

const FLIGHT_FIELD_LABELS: Record<FlightFormField, string> = {
  flightNumber: "Flight number",
  originAirportId: "Departure airport",
  destinationAirportId: "Arrival airport",
  departureLocal: "Departure (local time)",
  arrivalLocal: "Arrival (local time)",
};

const cabinTitle = (drafts: CabinFormDraft[], key: string) => {
  const idx = drafts.findIndex((d) => d.key === key);
  const cls = drafts[idx]?.cabinClass as CabinClass | undefined;
  return `Cabin ${idx + 1}${cls && cls in CABIN_CLASS_LABELS ? ` · ${CABIN_CLASS_LABELS[cls]}` : ""}`;
};

/** M-11 · New flight creation form (FLT-03, FLT-04, GEN-06). */
export function NewFlightForm() {
  const router = useRouter();
  const { toast } = useToast();
  const nextCabinKey = useRef(2);
  const leaving = useRef(false);
  const summaryRef = useRef<HTMLDivElement>(null);
  const formErrorRef = useRef<HTMLDivElement>(null);

  const [flightNumber, setFlightNumber] = useState("");
  const [originAirport, setOriginAirport] = useState<Airport | null>(null);
  const [destAirport, setDestAirport] = useState<Airport | null>(null);
  const [departureLocal, setDepartureLocal] = useState("");
  const [arrivalLocal, setArrivalLocal] = useState("");
  const [cabins, setCabins] = useState<CabinFormDraft[]>(() => [FIRST_CABIN]);

  const [flightErrors, setFlightErrors] = useState<Partial<Record<FlightFormField, string>>>({});
  const [cabinErrors, setCabinErrors] = useState<
    Record<string, Partial<Record<CabinFormField, string>>>
  >({});
  const [cabinListError, setCabinListError] = useState<string | undefined>();
  const [formError, setFormError] = useState<string | null>(null);
  const [showSummary, setShowSummary] = useState(false);
  const [busy, setBusy] = useState(false);
  const [leaveTo, setLeaveTo] = useState<string | null>(null);

  const createFlightWithCabins = useMemo(
    () => createCreateFlightWithCabinsUseCase(createFlightCreateHttpGateway(api)),
    [],
  );

  const buildDraft = (overrides?: Partial<FlightFormDraft>): FlightFormDraft => ({
    flightNumber,
    originAirportId: originAirport?.iataCode ?? "",
    destinationAirportId: destAirport?.iataCode ?? "",
    departureLocal,
    arrivalLocal,
    originTimeZone: originAirport?.timeZone,
    destinationTimeZone: destAirport?.timeZone,
    ...overrides,
  });

  const dirty = Boolean(
    flightNumber || originAirport || destAirport || departureLocal || arrivalLocal ||
      JSON.stringify(cabins) !== JSON.stringify([FIRST_CABIN]),
  );

  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => {
      if (!leaving.current && !redirectingToSignIn) event.preventDefault();
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  // Any in-app link (sidebar, header, Cancel) would drop the draft with no prompt: beforeunload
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
      if (!busy) setLeaveTo(url.pathname + url.search + url.hash);
    };
    document.addEventListener("click", onClick, true);
    return () => document.removeEventListener("click", onClick, true);
  }, [busy, dirty]);

  const problems: Problem[] = [
    ...(Object.keys(FLIGHT_FIELD_LABELS) as FlightFormField[])
      .filter((f) => flightErrors[f])
      .map((f) => ({ id: f, label: FLIGHT_FIELD_LABELS[f], message: flightErrors[f]! })),
    ...cabins.flatMap((d) => cabinProblems(cabinTitle(cabins, d.key), d.key, cabinErrors[d.key] ?? {})),
  ];

  /** Two or more errors focus the linked summary; one focuses its field. */
  const focusProblems = (form: HTMLFormElement, count: number) => {
    setShowSummary(count >= 2);
    if (count >= 2) requestAnimationFrame(() => summaryRef.current?.focus());
    else focusFirstError(form);
  };

  const validateSingleFlightField = (
    field: FlightFormField,
    overrides?: Partial<FlightFormDraft>,
  ) => {
    const res = validateFlightFormDraft(buildDraft(overrides));
    setFlightErrors((prev) => ({ ...prev, [field]: res.errors[field] }));
  };

  const validateSingleCabinField = (key: string, field: CabinFormField, nextList = cabins) => {
    const res = validateCabinDrafts(nextList);
    setCabinErrors((prev) => ({
      ...prev,
      [key]: { ...prev[key], [field]: res.byKey[key]?.[field] },
    }));
  };

  const handleChangeCabin = (key: string, patch: Partial<CabinFormDraft>) => {
    const updated = cabins.map((c) => (c.key === key ? { ...c, ...patch } : c));
    setCabins(updated);
    const activeErrors = cabinErrors[key];
    if (activeErrors && Object.values(activeErrors).some(Boolean)) {
      const res = validateCabinDrafts(updated);
      setCabinErrors((prev) => ({ ...prev, [key]: res.byKey[key] ?? {} }));
    }
  };

  const handleAddCabin = () => {
    const nextClass = nextAvailableCabinClass(cabins.map((c) => c.cabinClass));
    if (!nextClass) return;
    const key = `cabin-${nextCabinKey.current++}`;
    setCabins((prev) => [...prev, makeCabinDraft(key, nextClass)]);
    setCabinListError(undefined);
  };

  const handleRemoveCabin = (key: string) => {
    if (cabins.length <= 1) return;
    setCabins((prev) => prev.filter((c) => c.key !== key));
    setCabinErrors((prev) => {
      const next = { ...prev };
      delete next[key];
      return next;
    });
  };

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    setFormError(null);

    const flightRes = validateFlightFormDraft(buildDraft());
    const cabinRes = validateCabinDrafts(cabins);

    setFlightErrors(flightRes.errors);
    setCabinErrors(cabinRes.byKey);
    setCabinListError(cabinRes.listError);

    const errorCount =
      Object.values(flightRes.errors).filter(Boolean).length +
      Object.values(cabinRes.byKey).reduce((n, row) => n + Object.values(row).filter(Boolean).length, 0);
    if (!flightRes.value || cabinRes.hasErrors) {
      focusProblems(form, errorCount);
      return;
    }
    setShowSummary(false);

    setBusy(true);
    try {
      const outcome = await createFlightWithCabins({ flight: flightRes.value, cabins: cabinRes.values });
      leaving.current = true;
      if (outcome.status === "partial") {
        // The flight exists now: finish it on Edit flight, which adds cabins, instead of a half state here.
        toast({
          title: `Flight ${outcome.flight.flightNumber} was created`,
          description: `The ${CABIN_CLASS_LABELS[outcome.failedCabinClass]} cabin wasn't added (${outcome.error.message.replace(/\.$/, "")}). Add it again below.`,
          tone: "warning",
        });
        router.push(`/manage/flights/${outcome.flight.id}`);
        return;
      }
      toast({ title: `Flight ${outcome.flight.flightNumber} created`, tone: "success" });
      router.push("/manage/flights");
      router.refresh();
    } catch (err) {
      setBusy(false);
      if (err instanceof ValidationError) {
        const next = {
          flightNumber: err.fieldErrors.flightNumber,
          originAirportId: err.fieldErrors.originAirportId,
          destinationAirportId: err.fieldErrors.destinationAirportId,
          departureLocal: err.fieldErrors.departureLocal,
          arrivalLocal: err.fieldErrors.arrivalLocal,
        };
        setFlightErrors(next);
        const count = Object.values(next).filter(Boolean).length;
        if (count > 0) return focusProblems(form, count);
      }
      if (err instanceof ConflictError && err.code === "FLIGHT_NUMBER_TAKEN") {
        setFlightErrors((prev) => ({ ...prev, flightNumber: err.message }));
        return focusProblems(form, 1);
      }
      setFormError(
        err instanceof DomainError
          ? err.message
          : "The flight couldn't be created. Check your connection and try again.",
      );
      requestAnimationFrame(() => formErrorRef.current?.focus());
    }
  }

  const routeHasErrors = Boolean(
    flightErrors.flightNumber || flightErrors.originAirportId || flightErrors.destinationAirportId,
  );
  const scheduleHasErrors = Boolean(flightErrors.departureLocal || flightErrors.arrivalLocal);
  const cabinErrorCount = problems.length - Object.values(flightErrors).filter(Boolean).length + (cabinListError ? 1 : 0);
  const totalErrors = problems.length + (cabinListError ? 1 : 0);

  const routeStatus: FormSectionStatus = routeHasErrors
    ? "error"
    : flightNumber.trim() && originAirport && destAirport
      ? "complete"
      : "pending";
  const scheduleStatus: FormSectionStatus = scheduleHasErrors
    ? "error"
    : departureLocal && arrivalLocal
      ? "complete"
      : "pending";
  const cabinsStatus: FormSectionStatus =
    cabinErrorCount > 0
      ? "error"
      : cabins.length > 0 && cabins.every((c) => c.capacity.trim() && c.price.trim())
        ? "complete"
        : "pending";

  return (
    <>
      <ManagementFormLayout
        onSubmit={onSubmit}
        aria-label="New flight"
        header={
          <PageHeader
            density="compact"
            title="New flight"
            meta="Departure and arrival times are entered in each airport's local time zone."
          />
        }
        sections={[
          { id: "route", label: "Flight & route", status: routeStatus },
          { id: "schedule", label: "Local schedule", status: scheduleStatus },
          { id: "cabins", label: "Cabins & fares", status: cabinsStatus },
        ]}
        dirty={dirty}
        problems={
          totalErrors > 0
            ? `${totalErrors} ${totalErrors === 1 ? "field needs" : "fields need"} attention`
            : undefined
        }
        actions={
          <>
            <ButtonLink href="/manage/flights" variant="ghost">
              Cancel
            </ButtonLink>
            <Button type="submit" variant="primary" loading={busy} loadingLabel="Creating flight…">
              Create flight
            </Button>
          </>
        }
      >
        {showSummary && problems.length >= 2 ? <ErrorSummary problems={problems} summaryRef={summaryRef} /> : null}

        {formError ? (
          <div ref={formErrorRef} tabIndex={-1} className={styles.summary}>
            <Alert tone="danger" title="The flight couldn't be created">
              {formError}
            </Alert>
          </div>
        ) : null}

        {/* Locked while saving, so nothing typed during the request is lost. */}
        <fieldset disabled={busy} className={styles.fields}>
          <FormSection
            id="route"
            title="Flight & route"
            description="Flight numbers must be unique for your airline on the departure local date."
          >
            <div className={styles.numberRow}>
            <TextField
              id="flightNumber"
              label="Flight number"
              name="flightNumber"
              autoComplete="off"
              spellCheck={false}
              mono
              placeholder="e.g. MS777"
              maxLength={8}
              value={flightNumber}
              error={flightErrors.flightNumber}
              onBlur={() => validateSingleFlightField("flightNumber")}
              onChange={(e) => {
                const val = e.target.value.toUpperCase();
                setFlightNumber(val);
                if (flightErrors.flightNumber) {
                  validateSingleFlightField("flightNumber", { flightNumber: val });
                }
              }}
            />
            </div>
            <AirportPicker
              id="originAirportId"
              label="Departure airport"
              name="originAirportId"
              value={originAirport}
              error={flightErrors.originAirportId}
              onBlur={() => validateSingleFlightField("originAirportId")}
              onChange={(airport) => {
                setOriginAirport(airport);
                if (flightErrors.originAirportId || flightErrors.destinationAirportId) {
                  const res = validateFlightFormDraft(
                    buildDraft({
                      originAirportId: airport?.iataCode ?? "",
                      originTimeZone: airport?.timeZone,
                    }),
                  );
                  setFlightErrors((prev) => ({
                    ...prev,
                    originAirportId: res.errors.originAirportId,
                    destinationAirportId: res.errors.destinationAirportId,
                  }));
                }
              }}
            />
            <AirportPicker
              id="destinationAirportId"
              label="Arrival airport"
              name="destinationAirportId"
              value={destAirport}
              error={flightErrors.destinationAirportId}
              onBlur={() => validateSingleFlightField("destinationAirportId")}
              onChange={(airport) => {
                setDestAirport(airport);
                if (flightErrors.destinationAirportId || flightErrors.originAirportId) {
                  const res = validateFlightFormDraft(
                    buildDraft({
                      destinationAirportId: airport?.iataCode ?? "",
                      destinationTimeZone: airport?.timeZone,
                    }),
                  );
                  setFlightErrors((prev) => ({
                    ...prev,
                    originAirportId: res.errors.originAirportId,
                    destinationAirportId: res.errors.destinationAirportId,
                  }));
                }
              }}
            />
          </FormSection>

          <FormSection
            id="schedule"
            title="Local schedule"
            description="Enter departure and arrival in each airport's own local time."
          >
            <TextField
              id="departureLocal"
              label="Departure (local time)"
              name="departureLocal"
              type="datetime-local"
              autoComplete="off"
              value={departureLocal}
              error={flightErrors.departureLocal}
              help={
                originAirport
                  ? `Local clock at ${originAirport.name} (${originAirport.iataCode}, ${originAirport.timeZone})`
                  : "Pick a departure airport to confirm its time zone."
              }
              onBlur={() => validateSingleFlightField("departureLocal")}
              onChange={(e) => {
                setDepartureLocal(e.target.value);
                if (flightErrors.departureLocal) {
                  validateSingleFlightField("departureLocal", {
                    departureLocal: e.target.value,
                  });
                }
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
              help={
                destAirport
                  ? `Local clock at ${destAirport.name} (${destAirport.iataCode}, ${destAirport.timeZone})`
                  : "Pick an arrival airport to confirm its time zone."
              }
              onBlur={() => validateSingleFlightField("arrivalLocal")}
              onChange={(e) => {
                setArrivalLocal(e.target.value);
                if (flightErrors.arrivalLocal) {
                  validateSingleFlightField("arrivalLocal", {
                    arrivalLocal: e.target.value,
                  });
                }
              }}
            />
            <FlightDuration
              minutes={flightMinutes(departureLocal, originAirport?.timeZone, arrivalLocal, destAirport?.timeZone)}
            />
          </FormSection>

          <CabinDraftsSection
            drafts={cabins}
            listError={cabinListError}
            errorsByKey={cabinErrors}
            onChangeDraft={handleChangeCabin}
            onBlurField={validateSingleCabinField}
            onAddCabin={handleAddCabin}
            onRemoveCabin={handleRemoveCabin}
          />
        </fieldset>
      </ManagementFormLayout>

      <ConfirmDialog
        open={leaveTo !== null}
        onCancel={() => setLeaveTo(null)}
        onConfirm={() => {
          leaving.current = true;
          const to = leaveTo;
          setLeaveTo(null);
          if (to) router.push(to);
        }}
        title="Discard this flight?"
        body="The flight details and cabins you entered won't be saved."
        tone="destructive"
        confirmLabel="Discard flight"
        cancelLabel="Keep editing"
      />
    </>
  );
}
