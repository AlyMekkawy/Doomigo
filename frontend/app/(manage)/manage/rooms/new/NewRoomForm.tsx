"use client";

import { useRouter } from "next/navigation";
import { useRef, useState, type ChangeEvent, type FormEvent } from "react";
import { FormSection, ManagementFormLayout, NoAccess, PageHeader, type FormSectionStatus } from "@/src/components/layouts";
import { Alert, Button, ButtonLink, DateRangePicker, IconButton, ImageUploader, NumberStepper, TextField, useToast } from "@/src/components/ui";
import { api, ApiError, fieldErrors } from "@/src/lib/api";
import { focusFirstError } from "@/src/lib/auth";
import { formatMoney } from "@/src/lib/format";
import { findOverlaps, MAX_RANGE_NIGHTS, parsePriceMinor, rangeNights, type DraftRange } from "./room-form";
import styles from "./NewRoomForm.module.css";

/** POST /api/hotels/:id/rooms response (the fields this page reads). */
type CreatedRoom = {
  id: string;
  roomNumber: string;
  roomType: string;
  bedCount: number;
  maxOccupancy: number;
  basePriceMinor: number;
  currency: string;
  images: Array<{ id: string; url: string }>;
};

type TextKey = "roomNumber" | "roomType" | "price";
type RangeErrors = { start?: string; end?: string };

const FIELD_IDS: Record<TextKey | "photos", string> = {
  roomNumber: "room-number",
  roomType: "room-type",
  price: "room-price",
  photos: "photos",
};
const FIELD_LABELS: Record<TextKey | "photos", string> = {
  roomNumber: "Room number or name",
  roomType: "Room type",
  price: "Price per night",
  photos: "Photos",
};

const RULES: Record<TextKey, (v: string) => string | undefined> = {
  roomNumber: (v) => (v.trim() ? undefined : "Enter the room number or name."),
  roomType: (v) => (v.trim() ? undefined : "Enter the room type, like Double or Suite."),
  price: (v) => {
    if (!v.trim()) return "Enter the price per night.";
    const minor = parsePriceMinor(v);
    if (minor === null) return "Enter a price like 1250 or 1250.50.";
    return minor < 1 ? "Enter a price above 0." : undefined;
  },
};

function checkRanges(ranges: DraftRange[]): Record<number, RangeErrors> {
  const overlaps = findOverlaps(ranges);
  const out: Record<number, RangeErrors> = {};
  for (const r of ranges) {
    const e: RangeErrors = {};
    if (!r.start) e.start = "Choose the first night.";
    if (!r.end) e.end = "Choose the last night.";
    else if (r.start && rangeNights(r.start, r.end) > MAX_RANGE_NIGHTS) e.end = `Keep a range to ${MAX_RANGE_NIGHTS} nights or fewer.`;
    else if (overlaps.has(r.key)) e.end = `This range shares nights with range ${overlaps.get(r.key)}. Change the dates so they don't overlap.`;
    if (e.start || e.end) out[r.key] = e;
  }
  return out;
}

/** Copy for a failed POST …/availability, saying what to do next. */
function rangeFailure(err: unknown): RangeErrors {
  if (!(err instanceof ApiError)) return { end: "We couldn't open these dates. Try again." };
  if (err.code === "AVAILABILITY_OVERLAP") return { end: "Some of these nights are already open for this room. Choose other dates." };
  const fields = fieldErrors(err);
  if (fields.startDate || fields.endDate) return { start: fields.startDate, end: fields.endDate };
  return { end: err.message };
}

/**
 * M-16 · Create a room (HTL-03) with optional photos (GEN-08) and bookable date ranges (HTL-04).
 * The room is created first; each range is then opened in turn. If a range fails, the room is kept and
 * only the remaining ranges are retried, so the room is never created twice.
 */
export function NewRoomForm({ hotelId }: { hotelId: string }) {
  const router = useRouter();
  const { toast } = useToast();
  const summaryRef = useRef<HTMLDivElement>(null);
  const nextKey = useRef(1);

  const [values, setValues] = useState<Record<TextKey, string>>({ roomNumber: "", roomType: "", price: "" });
  const [beds, setBeds] = useState(1);
  const [guests, setGuests] = useState(2);
  const [photos, setPhotos] = useState<File[]>([]);
  const [ranges, setRanges] = useState<DraftRange[]>([]);

  const [errors, setErrors] = useState<Partial<Record<TextKey | "photos", string>>>({});
  const [rangeErrors, setRangeErrors] = useState<Record<number, RangeErrors>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [showSummary, setShowSummary] = useState(false);
  const [busy, setBusy] = useState(false);
  const [forbidden, setForbidden] = useState(false);
  const [created, setCreated] = useState<CreatedRoom | null>(null);
  const [openedNights, setOpenedNights] = useState(0);

  if (forbidden) return <NoAccess description="Only the moderator of this hotel can add rooms to it." homeHref="/manage" />;

  const check = (field: TextKey, value: string) => setErrors((e) => ({ ...e, [field]: RULES[field](value) }));
  const bind = (field: TextKey) => ({
    id: FIELD_IDS[field],
    value: values[field],
    error: errors[field],
    onBlur: () => check(field, values[field]),
    onChange: (e: ChangeEvent<HTMLInputElement>) => {
      setValues((v) => ({ ...v, [field]: e.target.value }));
      if (errors[field]) check(field, e.target.value);
    },
  });

  function updateRange(key: number, next: { start: string; end: string }) {
    const list = ranges.map((r) => (r.key === key ? { ...r, ...next } : r));
    setRanges(list);
    // Once a range has an error, re-check them all as the dates change (an overlap involves two rows).
    if (Object.keys(rangeErrors).length) setRangeErrors(checkRanges(list));
  }
  function addRange() {
    setRanges((list) => [...list, { key: nextKey.current++, start: "", end: "" }]);
  }
  function removeRange(key: number) {
    const list = ranges.filter((r) => r.key !== key);
    setRanges(list);
    if (Object.keys(rangeErrors).length) setRangeErrors(checkRanges(list));
  }

  const fieldProblems = (Object.keys(errors) as Array<TextKey | "photos">).filter((k) => errors[k]);
  const rangeProblems = ranges.filter((r) => rangeErrors[r.key]);
  const problemCount = fieldProblems.length + rangeProblems.length;
  const dirty = created
    ? ranges.length > 0
    : Boolean(values.roomNumber || values.roomType || values.price || photos.length || ranges.length || beds !== 1 || guests !== 2);

  function finish(room: CreatedRoom, nights: number) {
    const price = `${formatMoney(room.basePriceMinor, room.currency)} a night`;
    toast({
      tone: "success",
      title: `Room ${room.roomNumber} added`,
      description: nights ? `${price} · ${nights} ${nights === 1 ? "night" : "nights"} open for booking` : price,
    });
    router.push("/manage/rooms");
  }

  function showCreateError(err: ApiError, form: HTMLFormElement) {
    if (err.status === 403) return setForbidden(true);
    if (err.code === "FILE_TOO_LARGE") {
      setErrors({ photos: "One of the photos is larger than 5 MB. Remove it and try again." });
      return setFormError(null);
    }
    if (err.code === "IMAGE_LIMIT_REACHED") {
      setErrors({ photos: "Add at most 5 photos." });
      return setFormError(null);
    }
    const fields = fieldErrors(err);
    const mapped: Partial<Record<TextKey | "photos", string>> = {};
    if (err.code === "ROOM_NUMBER_TAKEN") mapped.roomNumber = "This number is already used in your hotel. Choose another one.";
    else if (fields.roomNumber) mapped.roomNumber = fields.roomNumber;
    if (fields.roomType) mapped.roomType = fields.roomType;
    if (fields.basePriceMinor) mapped.price = fields.basePriceMinor;
    if (fields.photos) mapped.photos = fields.photos;
    // Beds and guests come from bounded steppers, so a server error there can only be shown above the form.
    const other = fields.bedCount ?? fields.maxOccupancy;
    if (Object.keys(mapped).length) {
      setErrors(mapped);
      setFormError(other ?? null);
      return focusFirstError(form);
    }
    setFormError(other ?? err.message);
  }

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = event.currentTarget;
    setFormError(null);

    const foundFields = created
      ? {}
      : { roomNumber: RULES.roomNumber(values.roomNumber), roomType: RULES.roomType(values.roomType), price: RULES.price(values.price) };
    const foundRanges = checkRanges(ranges);
    setErrors(foundFields);
    setRangeErrors(foundRanges);
    const count = Object.values(foundFields).filter(Boolean).length + Object.keys(foundRanges).length;
    setShowSummary(count >= 2);
    if (count >= 2) {
      requestAnimationFrame(() => summaryRef.current?.focus());
      return;
    }
    if (count === 1) return focusFirstError(form);

    setBusy(true);
    let room = created;
    if (!room) {
      const body = new FormData();
      body.set("roomNumber", values.roomNumber.trim());
      body.set("roomType", values.roomType.trim());
      body.set("bedCount", String(beds));
      body.set("maxOccupancy", String(guests));
      body.set("basePriceMinor", String(parsePriceMinor(values.price)));
      for (const file of photos) body.append("photos", file);
      try {
        room = await api<CreatedRoom>(`/hotels/${hotelId}/rooms`, { body });
        setCreated(room);
      } catch (err) {
        setBusy(false);
        if (!(err instanceof ApiError)) throw err;
        return showCreateError(err, form);
      }
    }

    let nights = openedNights;
    let left = ranges;
    for (const range of ranges) {
      try {
        const res = await api<{ nightCount: number }>(`/hotels/${hotelId}/rooms/${room.id}/availability`, {
          body: { startDate: range.start, endDate: range.end },
        });
        nights += res.nightCount;
        left = left.filter((r) => r.key !== range.key);
      } catch (err) {
        setBusy(false);
        setRanges(left);
        setOpenedNights(nights);
        setRangeErrors({ [range.key]: rangeFailure(err) });
        return focusFirstError(form);
      }
    }
    finish(room, nights);
  }

  const status = (bad: boolean, done: boolean): FormSectionStatus => (bad ? "error" : done ? "complete" : "pending");
  const sections = [
    ...(created
      ? [{ id: "room", label: "Room", status: "complete" as const }]
      : [
          { id: "room", label: "Room", status: status(Boolean(errors.roomNumber || errors.roomType), Boolean(values.roomNumber.trim() && values.roomType.trim())) },
          { id: "capacity", label: "Beds and guests", status: "complete" as const },
          { id: "price", label: "Price", status: status(Boolean(errors.price), !RULES.price(values.price)) },
          { id: "photos-section", label: "Photos", status: status(Boolean(errors.photos), photos.length > 0) },
        ]),
    { id: "dates", label: "Bookable dates", status: status(rangeProblems.length > 0, ranges.length > 0 && ranges.every((r) => r.start && r.end)) },
  ];

  return (
    <ManagementFormLayout
      onSubmit={onSubmit}
      aria-label="New room"
      header={
        <PageHeader
          density="compact"
          title="New room"
          breadcrumbs={[{ label: "Rooms & availability", href: "/manage/rooms" }, { label: "New room" }]}
          meta="Add a room guests can book. You can open more dates or change the price later."
        />
      }
      sections={sections}
      dirty={dirty}
      problems={problemCount ? `${problemCount} ${problemCount === 1 ? "field needs" : "fields need"} attention` : undefined}
      actions={
        created ? (
          <>
            <Button variant="ghost" onClick={() => finish(created, openedNights)} disabled={busy}>Skip for now</Button>
            <Button type="submit" variant="primary" loading={busy} loadingLabel="Adding dates…">Add dates</Button>
          </>
        ) : (
          <>
            <ButtonLink href="/manage/rooms" variant="ghost">Cancel</ButtonLink>
            <Button type="submit" variant="primary" loading={busy} loadingLabel="Creating room…">Create room</Button>
          </>
        )
      }
    >
      {showSummary && problemCount >= 2 ? (
        <div ref={summaryRef} tabIndex={-1} className={styles.summary}>
          <Alert tone="danger" title={`${problemCount} fields need attention`}>
            <ul className={styles.problemList}>
              {fieldProblems.map((k) => (
                <li key={k}><a href={`#${FIELD_IDS[k]}`}>{FIELD_LABELS[k]}: {errors[k]}</a></li>
              ))}
              {rangeProblems.map((r) => (
                <li key={r.key}>
                  <a href={`#range-${r.key}`}>Date range {ranges.indexOf(r) + 1}: {rangeErrors[r.key]?.start ?? rangeErrors[r.key]?.end}</a>
                </li>
              ))}
            </ul>
          </Alert>
        </div>
      ) : null}

      {formError ? <Alert tone="danger" title="The room couldn't be saved">{formError}</Alert> : null}

      {created ? (
        <>
          <Alert tone="info" title={`Room ${created.roomNumber} was created`}>
            Some dates couldn&apos;t be opened. Fix them below and choose Add dates, or skip them for now and open dates later.
          </Alert>
          <FormSection id="room" title="Room">
            <dl className={styles.summaryList}>
              <div><dt>Room</dt><dd>{created.roomNumber}</dd></div>
              <div><dt>Type</dt><dd>{created.roomType}</dd></div>
              <div><dt>Beds</dt><dd className="dg-tnum">{created.bedCount}</dd></div>
              <div><dt>Most guests</dt><dd className="dg-tnum">{created.maxOccupancy}</dd></div>
              <div><dt>Price per night</dt><dd className="dg-tnum">{formatMoney(created.basePriceMinor, created.currency)}</dd></div>
              <div><dt>Photos</dt><dd className="dg-tnum">{created.images.length}</dd></div>
            </dl>
          </FormSection>
        </>
      ) : (
        <>
          <FormSection id="room" title="Room" description="How the room is known in your hotel and to guests.">
            <TextField label={FIELD_LABELS.roomNumber} name="roomNumber" autoComplete="off" help="Must be unique in your hotel, like 101 or Garden suite." {...bind("roomNumber")} />
            <TextField label={FIELD_LABELS.roomType} name="roomType" autoComplete="off" help="For example Double, Twin or Suite." {...bind("roomType")} />
          </FormSection>

          <FormSection id="capacity" title="Beds and guests">
            <NumberStepper label="Beds" value={beds} onChange={setBeds} min={1} />
            <NumberStepper label="Most guests" value={guests} onChange={setGuests} min={1} help="Adults and children together." />
          </FormSection>

          <FormSection id="price" title="Price">
            <TextField
              label={FIELD_LABELS.price}
              name="price"
              inputMode="decimal"
              autoComplete="off"
              className="dg-tnum"
              help="In the booking currency, which every room uses. Each night you open below starts at this price."
              {...bind("price")}
            />
          </FormSection>

          <FormSection id="photos-section" title="Photos" description="Optional. Guests see them when they choose a room.">
            <div id={FIELD_IDS.photos} tabIndex={-1} className={styles.full}>
              <ImageUploader
                label="Room photos"
                help="Up to 5 JPG or PNG photos, 5 MB each."
                value={photos}
                onChange={(files) => {
                  setPhotos(files);
                  if (errors.photos) setErrors((e) => ({ ...e, photos: undefined }));
                }}
                max={5}
                error={errors.photos}
              />
            </div>
          </FormSection>
        </>
      )}

      <FormSection
        id="dates"
        title="Bookable dates"
        description={created ? "Open the nights guests can book this room." : "Optional. Open the nights guests can book this room. You can add more later."}
      >
        <div className={styles.full}>
          {ranges.length ? (
            <ol className={styles.ranges}>
              {ranges.map((r, i) => (
                <li key={r.key} id={`range-${r.key}`} className={styles.range}>
                  <DateRangePicker
                    legend={`Date range ${i + 1}`}
                    startLabel="First night"
                    endLabel="Last night"
                    value={{ start: r.start, end: r.end }}
                    onChange={(next) => updateRange(r.key, next)}
                    errors={rangeErrors[r.key]}
                    className={styles.picker}
                  />
                  <IconButton icon="close" label={`Remove date range ${i + 1}`} onClick={() => removeRange(r.key)} className={styles.remove} />
                </li>
              ))}
            </ol>
          ) : (
            <p className={styles.empty}>No dates yet. Until you open some, guests can&apos;t book this room.</p>
          )}
          <Button iconStart="plus" onClick={addRange}>Add date range</Button>
        </div>
      </FormSection>
    </ManagementFormLayout>
  );
}
