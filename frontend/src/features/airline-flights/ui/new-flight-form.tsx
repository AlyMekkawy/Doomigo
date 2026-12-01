"use client";

import { useRouter } from "next/navigation";
import { useMemo, useRef, useState, type FormEvent } from "react";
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
  TextField,
  useToast,
  type Airport,
} from "@/src/components/ui";
import { api } from "@/src/lib/api";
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
import type { AirlineFlight, CabinClass } from "../domain/flight.types";
import { createFlightCreateHttpGateway } from "../infrastructure/flight.http-gateway";
import { CabinDraftsSection } from "./cabin-drafts-section";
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

function countCabinErrors(
  byKey: Record<string, Partial<Record<CabinFormField, string>>>,
): number {
  return Object.values(byKey).reduce(
    (sum, row) => sum + Object.values(row).filter(Boolean).length,
    0,
  );
}

/** M-11 · New flight creation form (FLT-03, FLT-04, GEN-06). */
export function NewFlightForm() {
  const router = useRouter();
  const { toast } = useToast();
  const nextCabinKey = useRef(2);
  const summaryRef = useRef<HTMLDivElement>(null);

  const [flightNumber, setFlightNumber] = useState("");
  const [originAirport, setOriginAirport] = useState<Airport | null>(null);
  const [destAirport, setDestAirport] = useState<Airport | null>(null);
  const [departureLocal, setDepartureLocal] = useState("");
  const [arrivalLocal, setArrivalLocal] = useState("");
  const [cabins, setCabins] = useState<CabinFormDraft[]>(() => [
    makeCabinDraft("cabin-1", "ECONOMY"),
  ]);

  const [flightErrors, setFlightErrors] = useState<Partial<Record<FlightFormField, string>>>({});
  const [cabinErrors, setCabinErrors] = useState<
    Record<string, Partial<Record<CabinFormField, string>>>
  >({});
  const [cabinListError, setCabinListError] = useState<string | undefined>();
  const [formError, setFormError] = useState<string | null>(null);
  const [createdFlight, setCreatedFlight] = useState<AirlineFlight | null>(null);
  const [busy, setBusy] = useState(false);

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

    const flightRes = createdFlight
      ? { errors: {}, value: undefined }
      : validateFlightFormDraft(buildDraft());
    const cabinRes = validateCabinDrafts(cabins);

    setFlightErrors(flightRes.errors);
    setCabinErrors(cabinRes.byKey);
    setCabinListError(cabinRes.listError);

    const hasFlightErrors = Object.values(flightRes.errors).some(Boolean);
    if ((!createdFlight && (hasFlightErrors || !flightRes.value)) || cabinRes.hasErrors) {
      focusFirstError(form);
      return;
    }

    setBusy(true);
    try {
      const outcome = await createFlightWithCabins({
        flight: flightRes.value ?? {
          flightNumber: createdFlight!.flightNumber,
          originAirportId: createdFlight!.originAirportId,
          destinationAirportId: createdFlight!.destinationAirportId,
          departureLocal: createdFlight!.departureLocal,
          arrivalLocal: createdFlight!.arrivalLocal,
        },
        cabins: cabinRes.values,
        createdFlight,
      });

      if (outcome.status === "partial") {
        setCreatedFlight(outcome.flight);
        const remainingKeys = new Set(outcome.remainingCabins.map((c) => c.cabinClass));
        setCabins((prev) => prev.filter((d) => remainingKeys.has(d.cabinClass as CabinClass)));
        if (outcome.error instanceof ValidationError) {
          const failingDraft = cabins.find((d) => d.cabinClass === outcome.failedCabinClass);
          if (failingDraft) {
            setCabinErrors((prev) => ({
              ...prev,
              [failingDraft.key]: outcome.error instanceof ValidationError
                ? {
                    capacity: outcome.error.fieldErrors.capacity,
                    price: outcome.error.fieldErrors.priceMinor,
                    freeBagCount: outcome.error.fieldErrors.freeBagCount,
                    maxWeightKgPerBag: outcome.error.fieldErrors.maxWeightKgPerBag,
                    cabinClass: outcome.error.fieldErrors.cabinClass,
                  }
                : {},
            }));
          }
        }
        setFormError(
          `Flight ${outcome.flight.flightNumber} was created, but adding the ${outcome.failedCabinClass} cabin failed: ${outcome.error.message}`,
        );
        setBusy(false);
        return;
      }

      toast({
        title: `Flight ${outcome.flight.flightNumber} created`,
        tone: "success",
      });
      router.push("/manage/flights");
      router.refresh();
    } catch (err) {
      setBusy(false);
      if (err instanceof ValidationError) {
        setFlightErrors({
          flightNumber: err.fieldErrors.flightNumber,
          originAirportId: err.fieldErrors.originAirportId,
          destinationAirportId: err.fieldErrors.destinationAirportId,
          departureLocal: err.fieldErrors.departureLocal,
          arrivalLocal: err.fieldErrors.arrivalLocal,
        });
        setFormError(err.message);
        focusFirstError(form);
        return;
      }
      if (err instanceof ConflictError && err.code === "FLIGHT_NUMBER_TAKEN") {
        setFlightErrors((prev) => ({ ...prev, flightNumber: err.message }));
        setFormError(err.message);
        focusFirstError(form);
        return;
      }
      setFormError(
        err instanceof DomainError
          ? err.message
          : "Something went wrong while creating the flight. Please try again.",
      );
    }
  }

  const routeHasErrors = Boolean(
    flightErrors.flightNumber || flightErrors.originAirportId || flightErrors.destinationAirportId,
  );
  const scheduleHasErrors = Boolean(flightErrors.departureLocal || flightErrors.arrivalLocal);
  const cabinErrorCount = countCabinErrors(cabinErrors) + (cabinListError ? 1 : 0);
  const totalErrors =
    Object.values(flightErrors).filter(Boolean).length + cabinErrorCount;

  const routeStatus: FormSectionStatus = createdFlight
    ? "complete"
    : routeHasErrors
      ? "error"
      : flightNumber.trim() && originAirport && destAirport
        ? "complete"
        : "pending";
  const scheduleStatus: FormSectionStatus = createdFlight
    ? "complete"
    : scheduleHasErrors
      ? "error"
      : departureLocal && arrivalLocal
        ? "complete"
        : "pending";
  const cabinsStatus: FormSectionStatus =
    cabinErrorCount > 0 ? "error" : cabins.length > 0 ? "complete" : "pending";

  const dirty = Boolean(
    flightNumber || originAirport || destAirport || departureLocal || arrivalLocal || createdFlight,
  );

  return (
    <ManagementFormLayout
      onSubmit={onSubmit}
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
            {createdFlight ? "Back to flights" : "Cancel"}
          </ButtonLink>
          <Button
            type="submit"
            variant="primary"
            loading={busy}
            loadingLabel={createdFlight ? "Adding cabins…" : "Creating flight…"}
          >
            {createdFlight ? "Add remaining cabins" : "Create flight"}
          </Button>
        </>
      }
    >
      {formError ? (
        <div ref={summaryRef} tabIndex={-1}>
          <Alert tone="danger" title="Could not complete flight creation">
            {formError}
          </Alert>
        </div>
      ) : null}

      {createdFlight ? (
        <FormSection
          id="route"
          title="Flight saved"
          description="This flight schedule is saved. Fix the remaining cabin details below and submit again."
        >
          <dl className={styles.lockedSummary}>
            <div className={styles.lockedItem}>
              <dt>Flight</dt>
              <dd className="dg-mono">{createdFlight.flightNumber}</dd>
            </div>
            <div className={styles.lockedItem}>
              <dt>Route</dt>
              <dd className="dg-mono">
                {createdFlight.originAirportId} → {createdFlight.destinationAirportId}
              </dd>
            </div>
            <div className={styles.lockedItem}>
              <dt>Departure ({createdFlight.originTimeZone})</dt>
              <dd className="dg-mono">{createdFlight.departureLocal}</dd>
            </div>
            <div className={styles.lockedItem}>
              <dt>Arrival ({createdFlight.destinationTimeZone})</dt>
              <dd className="dg-mono">{createdFlight.arrivalLocal}</dd>
            </div>
          </dl>
        </FormSection>
      ) : (
        <>
          <FormSection
            id="route"
            title="Flight & route"
            description="Flight numbers must be unique for your airline on the departure local date."
          >
            <div className={styles.fullRow}>
              <TextField
                label="Flight number"
                name="flightNumber"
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
              label="Departure (local time)"
              name="departureLocal"
              type="datetime-local"
              value={departureLocal}
              error={flightErrors.departureLocal}
              help={
                originAirport
                  ? `Local clock in ${originAirport.iataCode} (${originAirport.timeZone})`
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
              label="Arrival (local time)"
              name="arrivalLocal"
              type="datetime-local"
              value={arrivalLocal}
              error={flightErrors.arrivalLocal}
              help={
                destAirport
                  ? `Local clock in ${destAirport.iataCode} (${destAirport.timeZone})`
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
          </FormSection>
        </>
      )}

      <CabinDraftsSection
        drafts={cabins}
        listError={cabinListError}
        errorsByKey={cabinErrors}
        onChangeDraft={handleChangeCabin}
        onBlurField={validateSingleCabinField}
        onAddCabin={handleAddCabin}
        onRemoveCabin={handleRemoveCabin}
      />
    </ManagementFormLayout>
  );
}
