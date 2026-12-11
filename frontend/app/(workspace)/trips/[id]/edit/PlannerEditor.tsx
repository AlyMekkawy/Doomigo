"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import Image from "next/image";
import {
  Alert,
  Button,
  Checkbox,
  CityPicker,
  ConfirmDialog,
  CountrySelect,
  CurrencySelect,
  ImageUploader,
  Select,
  TextArea,
  TextField,
  type City,
} from "@/src/components/ui";
import { api, fieldErrors } from "@/src/lib/api";
import { focusFirstError } from "@/src/lib/auth";
import {
  amountMinor,
  CATEGORIES,
  decimalAmount,
  label,
  MODES,
  transportDefaults,
  type EditorTarget,
  type Trip,
} from "./planner-model";
import styles from "./Planner.module.css";

type Candidate = { id: string; bookingReference: string | null; status: string };
export function PlannerEditor({
  target,
  trip,
  cities,
  busy,
  commit,
  onDirty,
}: {
  target: EditorTarget;
  trip: Trip;
  cities: Record<string, string>;
  busy: boolean;
  commit: (operation: () => Promise<void>) => Promise<void>;
  onDirty: () => void;
}) {
  const { kind, day, activity, budget, transport } = target;
  const existingCost = activity?.cost ?? budget ?? transport;
  const journey = transportDefaults(trip);
  const [draft, setDraft] = useState({
    title: kind === "trip" ? trip.title : (activity?.title ?? ""),
    notes: day?.notes ?? "",
    description: activity?.description ?? budget?.description ?? transport?.description ?? "",
    startDate: trip.startDate,
    startTime: activity?.startTime ?? "",
    amount: existingCost ? decimalAmount(existingCost) : "",
    currency: existingCost?.currency ?? trip.displayCurrency,
    category: budget?.category ?? "FOOD",
    mode: transport?.mode ?? "TRAIN",
    fromCityId: transport?.fromCityId ?? journey.fromCityId,
    toCityId: transport?.toCityId ?? journey.toCityId,
    dayId: transport?.dayId ?? journey.dayId,
    bookingType: "HOTEL",
    bookingId: "",
  });
  const [countryIds, setCountryIds] = useState(trip.countryIds);
  const [country, setCountry] = useState(trip.countryIds[0] ?? "");
  const [city, setCity] = useState<City | null>(
    day ? { id: day.cityId, name: cities[day.cityId] ?? day.cityId, countryCode: country } : null,
  );
  const [files, setFiles] = useState<File[]>([]);
  const [images, setImages] = useState(activity?.images ?? []);
  const [removed, setRemoved] = useState<string[]>([]);
  const [confirmPhotos, setConfirmPhotos] = useState(false);
  const createdActivity = useRef<string | null>(activity?.id ?? null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const form = useRef<HTMLFormElement>(null);
  const [group, setGroup] = useState("UPCOMING");
  const [page, setPage] = useState(1);
  const [candidates, setCandidates] = useState<{
    key: string;
    items: Candidate[];
    total: number;
    error?: string;
  } | null>(null);
  const candidateKey = `${draft.bookingType}:${group}:${page}`;
  const set = (key: keyof typeof draft, value: string) => {
    markDirty();
    setDraft((d) => ({ ...d, [key]: value }));
    setErrors((e) => ({ ...e, [key]: "" }));
  };
  const dirty = useRef(false);
  const markDirty = () => {
    dirty.current = true;
    onDirty();
  };
  useEffect(() => {
    const leave = (event: BeforeUnloadEvent) => {
      if (dirty.current) {
        event.preventDefault();
      }
    };
    window.addEventListener("beforeunload", leave);
    return () => {
      window.removeEventListener("beforeunload", leave);
    };
  }, [onDirty]);
  useEffect(() => {
    if (kind !== "booking") return;
    let live = true;
    api<{ items: Candidate[]; total: number }>(
      draft.bookingType === "HOTEL" ? "/hotel-bookings" : "/flight-bookings",
      { query: { group, page, limit: 10 } },
    )
      .then((data) => {
        if (live) setCandidates({ key: candidateKey, ...data });
      })
      .catch(() => {
        if (live)
          setCandidates({
            key: candidateKey,
            items: [],
            total: 0,
            error: "Couldn't load bookings. Change the filter to try again.",
          });
      });
    return () => {
      live = false;
    };
  }, [kind, draft.bookingType, group, page, candidateKey]);

  async function save() {
    setError(null);
    setErrors({});
    try {
      const base = `/itineraries/${trip.id}`;
      const money = () => ({
        amountMinor: amountMinor(draft.amount, draft.currency),
        currency: draft.currency,
      });
      let path = base,
        body: Record<string, unknown> = {},
        method = "POST";
      if (kind === "trip") {
        method = "PATCH";
        body = { title: draft.title.trim(), countryIds, startDate: draft.startDate };
      }
      if (kind === "day") {
        if (!city) {
          setErrors({ cityId: "Choose a city in one of your itinerary's countries." });
          requestAnimationFrame(() => focusFirstError(form.current));
          return;
        }
        path = `${base}/days${day ? `/${day.id}` : ""}`;
        method = day ? "PATCH" : "POST";
        body = { cityId: city.id, notes: draft.notes };
      }
      if (kind === "activity") {
        path = createdActivity.current
          ? `/activities/${createdActivity.current}`
          : `${base}/days/${day!.id}/activities`;
        method = createdActivity.current ? "PATCH" : "POST";
        body = {
          title: draft.title.trim(),
          description: draft.description,
          ...(draft.startTime
            ? { startTime: draft.startTime }
            : createdActivity.current
              ? { startTime: null }
              : {}),
          ...(draft.amount ? { cost: money() } : createdActivity.current ? { cost: null } : {}),
        };
      }
      if (kind === "budget") {
        path = budget ? `/budgets/${budget.id}` : `${base}/days/${day!.id}/budgets`;
        method = budget ? "PATCH" : "POST";
        body = { category: draft.category, description: draft.description, ...money() };
      }
      if (kind === "transport") {
        path = transport ? `/transport-costs/${transport.id}` : `${base}/transport-costs`;
        method = transport ? "PATCH" : "POST";
        body = {
          fromCityId: draft.fromCityId,
          toCityId: draft.toCityId,
          dayId: draft.dayId,
          mode: draft.mode,
          description: draft.description,
          ...money(),
        };
      }
      if (kind === "booking") {
        path = `${base}/bookings`;
        body = { bookingType: draft.bookingType, bookingId: draft.bookingId };
      }
      await commit(async () => {
        let result = await api<Trip>(path, { method, body });
        if (kind !== "activity") return;
        if (!createdActivity.current) {
          const oldIds = new Set(day!.activities.map((a) => a.id));
          createdActivity.current =
            result.days.find((d) => d.id === day!.id)?.activities.find((a) => !oldIds.has(a.id))?.id ?? null;
        }
        const activityId = createdActivity.current;
        if (!activityId)
          throw new Error(
            "The activity was saved, but its photos couldn't be attached. Reopen it to add photos.",
          );
        for (const imageId of removed) {
          await api(`/activities/${activityId}/images/${imageId}`, { method: "DELETE" });
          setImages((current) => current.filter((image) => image.id !== imageId));
          setRemoved((current) => current.filter((id) => id !== imageId));
        }
        for (let index = 0; index < files.length; index++) {
          const data = new FormData();
          data.set("file", files[index]);
          result = await api<Trip>(`/activities/${activityId}/images`, { body: data });
          setImages(result.days.flatMap((d) => d.activities).find((a) => a.id === activityId)?.images ?? []);
          setFiles(files.slice(index + 1));
        }
      });
      dirty.current = false;
    } catch (err) {
      const fields = fieldErrors(err);
      if (err instanceof RangeError) fields.amount = err.message;
      setErrors(fields);
      setError(err instanceof Error ? err.message : "Couldn't save. Try again.");
      requestAnimationFrame(() => focusFirstError(form.current));
    }
  }
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (removed.length) setConfirmPhotos(true);
    else void save();
  };
  const errorFor = (name: string) =>
    errors[name] || (name === "amount" ? errors.amountMinor || errors["cost.amountMinor"] : undefined);
  const options = (ids: string[]) => [...new Set(ids)].map((id) => ({ value: id, label: cities[id] ?? id }));
  const bookingsReady = candidates?.key === candidateKey;

  return (
    <>
      <form ref={form} className={styles.form} onSubmit={submit}>
        <fieldset className={styles.formFields} disabled={busy}>
          {error ? (
            <Alert tone="danger" title="Couldn't save">
              {error} Your other changes are kept here. Try saving again.
            </Alert>
          ) : null}
          {kind === "trip" || kind === "activity" ? (
            <TextField
              name="title"
              label={kind === "trip" ? "Itinerary title" : "Activity name"}
              autoComplete="off"
              maxLength={100}
              value={draft.title}
              error={errors.title}
              onChange={(e) => set("title", e.target.value)}
            />
          ) : null}
          {kind === "trip" ? (
            <>
              <TextField
                name="startDate"
                label="Start date"
                type="date"
                autoComplete="off"
                value={draft.startDate}
                error={errors.startDate}
                onChange={(e) => set("startDate", e.target.value)}
              />
              <CountrySelect
                label="Add country"
                optional
                value=""
                onChange={(e) => {
                  if (e.target.value && !countryIds.includes(e.target.value)) {
                    markDirty();
                    setCountryIds([...countryIds, e.target.value]);
                  }
                }}
                error={errors.countryIds}
              />
              <div className={styles.actions}>
                {countryIds.map((code) => (
                  <Button
                    key={code}
                    variant="ghost"
                    onClick={() => {
                      markDirty();
                      setCountryIds(countryIds.filter((id) => id !== code));
                    }}
                    aria-label={`Remove country ${code}`}
                  >
                    {code} ×
                  </Button>
                ))}
              </div>
            </>
          ) : null}
          {kind === "day" ? (
            <>
              <Select
                name="countryCode"
                label="Country"
                value={country}
                options={trip.countryIds.map((value) => ({ value, label: value }))}
                onChange={(e) => {
                  markDirty();
                  setCountry(e.target.value);
                  setCity(null);
                }}
              />
              <CityPicker
                name="cityId"
                label="City"
                countryCode={country}
                value={city}
                error={errors.cityId}
                onChange={(value) => {
                  markDirty();
                  setCity(value);
                  setErrors((e) => ({ ...e, cityId: "" }));
                }}
              />
              <TextArea
                name="notes"
                label="Day note"
                optional
                maxLength={2000}
                rows={3}
                value={draft.notes}
                error={errors.notes}
                onChange={(e) => set("notes", e.target.value)}
              />
            </>
          ) : null}
          {kind === "activity" ? (
            <TextField
              name="startTime"
              label="Local time"
              optional
              type="time"
              autoComplete="off"
              value={draft.startTime}
              error={errors.startTime}
              onChange={(e) => set("startTime", e.target.value)}
            />
          ) : null}
          {kind === "budget" ? (
            <Select
              name="category"
              label="Category"
              value={draft.category}
              error={errors.category}
              options={CATEGORIES.map((value) => ({ value, label: label(value) }))}
              onChange={(e) => set("category", e.target.value)}
            />
          ) : null}
          {kind === "transport" ? (
            <>
              <Select
                name="fromCityId"
                label="From city"
                value={draft.fromCityId}
                options={options(trip.days.map((d) => d.cityId))}
                error={errors.fromCityId}
                onChange={(e) => set("fromCityId", e.target.value)}
              />
              <Select
                name="toCityId"
                label="To city"
                value={draft.toCityId}
                options={options(trip.days.map((d) => d.cityId))}
                error={errors.toCityId}
                onChange={(e) => set("toCityId", e.target.value)}
              />
              <Select
                name="dayId"
                label="Travel day"
                value={draft.dayId}
                options={trip.days.map((d) => ({ value: d.id, label: `Day ${d.dayNumber} · ${d.date}` }))}
                error={errors.dayId}
                onChange={(e) => set("dayId", e.target.value)}
              />
              <Select
                name="mode"
                label="Transport"
                value={draft.mode}
                options={MODES.map((value) => ({ value, label: label(value) }))}
                error={errors.mode}
                onChange={(e) => set("mode", e.target.value)}
              />
            </>
          ) : null}
          {["activity", "budget", "transport"].includes(kind) ? (
            <>
              <TextArea
                name="description"
                label="Description"
                optional
                maxLength={kind === "activity" ? 2000 : 500}
                rows={3}
                value={draft.description}
                error={errors.description}
                onChange={(e) => set("description", e.target.value)}
              />
              <div className={styles.twoColumns}>
                <TextField
                  name="amount"
                  label="Amount"
                  optional={kind === "activity"}
                  autoComplete="off"
                  inputMode="decimal"
                  value={draft.amount}
                  error={errorFor("amount")}
                  onChange={(e) => set("amount", e.target.value)}
                />
                <CurrencySelect
                  name="currency"
                  label="Currency"
                  value={draft.currency}
                  error={errors.currency || errors["cost.currency"]}
                  onChange={(e) => set("currency", e.target.value)}
                />
              </div>
            </>
          ) : null}
          {kind === "activity" ? (
            <>
              <div className={styles.images}>
                {images.map((image) => (
                  <div key={image.id}>
                    <Image
                      src={image.url}
                      alt="Existing activity photo"
                      width={120}
                      height={88}
                      unoptimized
                    />
                    <Checkbox
                      label="Remove photo on save"
                      checked={removed.includes(image.id)}
                      onChange={(e) => {
                        markDirty();
                        setRemoved(
                          e.target.checked ? [...removed, image.id] : removed.filter((id) => id !== image.id),
                        );
                      }}
                    />
                  </div>
                ))}
              </div>
              <ImageUploader
                label="Activity photos"
                value={files}
                onChange={(value) => {
                  markDirty();
                  setFiles(value);
                }}
                max={Math.max(0, 5 - images.length + removed.length)}
                error={errors.file || errors.images}
              />
            </>
          ) : null}
          {kind === "booking" ? (
            <>
              <Select
                name="bookingType"
                label="Booking type"
                value={draft.bookingType}
                options={[
                  { value: "HOTEL", label: "Hotel" },
                  { value: "FLIGHT", label: "Flight" },
                ]}
                onChange={(e) => {
                  set("bookingType", e.target.value);
                  set("bookingId", "");
                  setPage(1);
                }}
              />
              <Select
                label="Show bookings"
                value={group}
                options={[
                  { value: "UPCOMING", label: "Upcoming" },
                  { value: "PAST", label: "Past" },
                ]}
                onChange={(e) => {
                  setGroup(e.target.value);
                  setPage(1);
                  set("bookingId", "");
                }}
              />
              <Select
                name="bookingId"
                label="Your confirmed or completed booking"
                value={draft.bookingId}
                options={
                  bookingsReady
                    ? candidates.items
                        .filter(
                          (booking) =>
                            ["CONFIRMED", "COMPLETED"].includes(booking.status) &&
                            !trip.linkedBookings.some((link) => link.bookingId === booking.id),
                        )
                        .map((booking) => ({
                          value: booking.id,
                          label: booking.bookingReference ?? booking.id,
                        }))
                    : []
                }
                placeholder={!bookingsReady ? "Loading bookings…" : "Choose a booking"}
                error={errors.bookingId || candidates?.error}
                onChange={(e) => set("bookingId", e.target.value)}
              />
              <p className={styles.muted}>
                Its flight departure or hotel check-in must fall on one of your itinerary days. Pending and
                cancelled bookings can?t be linked.
              </p>
              <div className={styles.actions}>
                <Button
                  variant="ghost"
                  disabled={page <= 1}
                  onClick={() => {
                    setPage(page - 1);
                    set("bookingId", "");
                  }}
                >
                  Previous
                </Button>
                <span>Page {page}</span>
                <Button
                  variant="ghost"
                  disabled={!bookingsReady || page * 10 >= candidates.total}
                  onClick={() => {
                    setPage(page + 1);
                    set("bookingId", "");
                  }}
                >
                  Next
                </Button>
              </div>
            </>
          ) : null}
          <Button type="submit" variant="strong" loading={busy} loadingLabel="Saving…">
            {kind === "booking" ? "Link booking" : "Save changes"}
          </Button>
        </fieldset>
      </form>
      <ConfirmDialog
        open={confirmPhotos}
        onCancel={() => setConfirmPhotos(false)}
        title="Remove the selected photos?"
        body="They will be permanently removed when these changes are saved."
        confirmLabel="Save and remove photos"
        onConfirm={async () => {
          setConfirmPhotos(false);
          await save();
        }}
      />
    </>
  );
}
