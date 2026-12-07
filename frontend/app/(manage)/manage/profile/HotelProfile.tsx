"use client";

import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { ErrorState, LoadingState, NoAccess, SettingsSection } from "@/src/components/layouts";
import { Alert, CityPicker, Select, TextArea, TextField, useToast, type City } from "@/src/components/ui";
import { api, ApiError } from "@/src/lib/api";
import { useSetProviderName } from "../ManageFrame";
import { HotelAmenities } from "./HotelAmenities";
import { HotelPhotos } from "./HotelPhotos";
import { MAX_STARS, MIN_STARS, checkAddress, checkName } from "./profile-form";
import { ProfileFrame, SectionButtons, fieldDetails, isForbidden, saveProblem, useFocusFirstInvalid, useLeaveWarning, type Problem } from "./ProfileParts";
import styles from "./Profile.module.css";

export type HotelImage = { id: string; url: string };
/** The parts of GET and PATCH /hotels/:id this page reads (HTL-01). */
export type Hotel = {
  id: string;
  name: string;
  address: string;
  cityId: string;
  countryCode: string | null;
  description: string | null;
  starRating: number | null;
  amenities: string[];
  images: HotelImage[];
  timeZone: string;
};

const DETAILS_ID = "details";
const SECTIONS = [
  { id: DETAILS_ID, label: "Details" },
  { id: "amenities", label: "Amenities" },
  { id: "photos", label: "Photos" },
];

/**
 * The hotel's city as the picker shows it. GET /cities has no lookup by id, so this pages through
 * the hotel's country (a few pages at most).
 * shortcut: a city past 500 in its country, or a hotel with no country, shows "Current city"; ask the backend lead for GET /cities/:id or the city name on the hotel.
 */
const unnamedCity = (id: string, countryCode: string | null): City => ({ id, name: "Current city", countryCode: countryCode ?? "" });

async function findCity(id: string, countryCode: string | null): Promise<City> {
  const fallback = unnamedCity(id, countryCode);
  if (!countryCode) return fallback; // paging every city in the world would cost 5 requests and still miss
  for (let page = 1; page <= 5; page++) {
    const res = await api<{ items: City[]; total: number }>("/cities", { query: { countryCode: countryCode ?? undefined, page, limit: 100 } });
    const hit = res.items.find((c) => c.id === id);
    if (hit) return hit;
    if (page * 100 >= res.total) break;
  }
  return fallback;
}

type Load = { state: "loading" } | { state: "ready"; hotel: Hotel; city: City } | { state: "error"; error: unknown };

/** M-14 · Hotel profile (HTL-01, GEN-08): details, amenities and photos. */
export function HotelProfile({ hotelId }: { hotelId: string }) {
  const [load, setLoad] = useState<Load>({ state: "loading" });
  const [forbidden, setForbidden] = useState(false);
  const [renamed, setRenamed] = useState<string>(); // the photos' alt text follows a rename

  // The first load starts in "loading"; Retry sets it again before asking.
  const fetchHotel = useCallback(() => {
    api<Hotel>(`/hotels/${hotelId}`)
      .then(async (hotel) => {
        const city = await findCity(hotel.cityId, hotel.countryCode).catch(() => unnamedCity(hotel.cityId, hotel.countryCode));
        setLoad({ state: "ready", hotel, city });
      })
      .catch((error: unknown) => setLoad({ state: "error", error }));
  }, [hotelId]);

  useEffect(() => fetchHotel(), [fetchHotel]);
  const retry = () => {
    setLoad({ state: "loading" });
    fetchHotel();
  };

  if (forbidden) return <NoAccess description="Only this hotel's moderators can change its profile." homeHref="/manage" />;
  if (load.state === "loading") return <LoadingState label="Loading your hotel" />;
  if (load.state === "error") {
    // The public hotel page hides a deactivated hotel as a 404 (ACC-15).
    return load.error instanceof ApiError && load.error.status === 404 ? (
      <ErrorState title="Your hotel is deactivated" description="Its profile can't be changed while it's deactivated. Contact an administrator if this is a mistake." />
    ) : (
      <ErrorState title="Your hotel didn't load" description={load.error instanceof ApiError ? load.error.message : undefined} onRetry={retry} />
    );
  }

  const onForbidden = () => setForbidden(true);
  return (
    <ProfileFrame title="Hotel profile" meta="What travelers see on your hotel's page and in search results." sections={SECTIONS}>
      <DetailsSection hotel={load.hotel} city={load.city} onForbidden={onForbidden} onRenamed={setRenamed} />
      <HotelAmenities hotelId={hotelId} initial={load.hotel.amenities} onForbidden={onForbidden} />
      <HotelPhotos hotelId={hotelId} hotelName={renamed ?? load.hotel.name} initial={load.hotel.images} onForbidden={onForbidden} />
    </ProfileFrame>
  );
}

type Details = { name: string; address: string; city: City | null; stars: string; description: string };
type DetailsErrors = { name?: string; address?: string; city?: string; timeZone?: string; stars?: string; description?: string };

const detailsOf = (h: Hotel, city: City): Details => ({
  name: h.name,
  address: h.address,
  city,
  stars: h.starRating ? String(h.starRating) : "",
  description: h.description ?? "",
});

/** Only the fields that changed, as the backend stores them. The city is sent only when it changed: sending it resets the time zone. */
function changesOf(draft: Details, saved: Details, timeZone: string) {
  const out: { name?: string; address?: string; cityId?: string; timeZone?: string; starRating?: number; description?: string } = {};
  if (draft.name.trim() !== saved.name) out.name = draft.name.trim();
  if (draft.address.trim() !== saved.address) out.address = draft.address.trim();
  if (draft.city && draft.city.id !== saved.city?.id) {
    out.cityId = draft.city.id;
    if (timeZone) out.timeZone = timeZone;
  }
  if (draft.stars && draft.stars !== saved.stars) out.starRating = Number(draft.stars);
  if (draft.description.trim() !== saved.description) out.description = draft.description.trim();
  return out;
}

const STAR_OPTIONS = Array.from({ length: MAX_STARS - MIN_STARS + 1 }, (_, i) => {
  const n = MIN_STARS + i;
  return { value: String(n), label: `${n} ${n === 1 ? "star" : "stars"}` };
});

/** HTL-01 · Name, address, city, star class and description, saved together as JSON. */
function DetailsSection({ hotel, city, onForbidden, onRenamed }: { hotel: Hotel; city: City; onForbidden: () => void; onRenamed: (name: string) => void }) {
  const { toast } = useToast();
  const setProviderName = useSetProviderName();
  const [saved, setSaved] = useState(() => detailsOf(hotel, city));
  const [draft, setDraft] = useState(saved);
  const [timeZone, setTimeZone] = useState(hotel.timeZone);
  // Only when the server says the chosen city has no time zone of its own.
  const [askZone, setAskZone] = useState(false);
  const [zone, setZone] = useState("");
  const [submitted, setSubmitted] = useState(false);
  const [serverErrors, setServerErrors] = useState<DetailsErrors>({});
  const [problem, setProblem] = useState<Problem | null>(null);
  const [saving, setSaving] = useState(false);
  const focusInvalid = useFocusFirstInvalid(DETAILS_ID);
  const zones = useMemo(() => (askZone ? Intl.supportedValuesOf("timeZone").map((z) => ({ value: z, label: z.replace(/_/g, " ") })) : []), [askZone]);

  const changes = changesOf(draft, saved, askZone ? zone : "");
  const dirty = Object.keys(changes).length > 0;
  useLeaveWarning(DETAILS_ID, dirty);
  const errors: DetailsErrors = {
    name: checkName(draft.name),
    address: checkAddress(draft.address),
    city: draft.city ? undefined : "Choose the city the hotel is in.",
    timeZone: askZone && !zone ? "Choose the hotel's time zone." : undefined,
  };
  const shown = (field: keyof DetailsErrors) => serverErrors[field] ?? (submitted ? errors[field] : undefined);

  function edit<K extends keyof Details>(field: K, value: Details[K]) {
    setDraft((d) => ({ ...d, [field]: value }));
    setServerErrors((e) => ({ ...e, [field]: undefined }));
    setProblem(null);
    if (field === "city") {
      setAskZone(false);
      setZone("");
    }
  }

  function discard() {
    setDraft(saved);
    setAskZone(false);
    setZone("");
    setSubmitted(false);
    setServerErrors({});
    setProblem(null);
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (saving) return;
    setSubmitted(true);
    setProblem(null);
    if (Object.values(errors).some(Boolean)) return focusInvalid();
    setSaving(true);
    try {
      const res = await api<Hotel>(`/hotels/${hotel.id}`, { method: "PATCH", body: changes });
      const sentCity = draft.city;
      const next = detailsOf(res, sentCity ?? city);
      setSaved(next);
      // The city picker can't be disabled, so a city picked during the save stays as an unsaved change.
      setDraft((now) => (now.city?.id === sentCity?.id ? next : { ...next, city: now.city }));
      setTimeZone(res.timeZone);
      setAskZone(false);
      setZone("");
      setSubmitted(false);
      if (changes.name) {
        setProviderName(res.name);
        onRenamed(res.name);
      }
      toast({
        tone: "success",
        title: "Hotel details saved",
        description: changes.cityId && res.timeZone !== timeZone ? `Times now follow ${res.timeZone.replace(/_/g, " ")}.` : undefined,
      });
    } catch (err) {
      if (isForbidden(err)) return onForbidden();
      const fields = fieldDetails(err);
      // The checks above match the backend's, so most of these only show if the two ever disagree.
      const mapped: DetailsErrors = {
        name: fields.name ? checkName("") : undefined,
        address: fields.address ? checkAddress("") : undefined,
        city: fields.cityId ? "This city isn't in our list any more. Choose another one." : undefined,
        stars: fields.starRating ? `Choose from ${MIN_STARS} to ${MAX_STARS} stars.` : undefined,
        description: fields.description ? "Check the description and try again." : undefined,
      };
      if (fields.timeZone) {
        // The city has no time zone on record: ask for one and keep the rest as it is.
        setAskZone(true);
        mapped.timeZone = askZone ? "Choose a time zone from the list." : "We don't know this city's time zone. Choose the hotel's time zone.";
      }
      setServerErrors(mapped);
      if (Object.values(mapped).some(Boolean)) focusInvalid();
      else setProblem(saveProblem(err, "hotel"));
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={onSubmit} noValidate>
      <SettingsSection id={DETAILS_ID} title="Details" dirty={dirty} footer={<SectionButtons dirty={dirty} saving={saving} onDiscard={discard} />}>
        <TextField label="Hotel name" autoComplete="organization" value={draft.name} onChange={(e) => edit("name", e.target.value)} error={shown("name")} disabled={saving} />
        <TextField label="Street address" autoComplete="street-address" value={draft.address} onChange={(e) => edit("address", e.target.value)} error={shown("address")} disabled={saving} />
        <div className={styles.fieldRow}>
          <CityPicker
            label="City"
            help={`The hotel's times follow its city's time zone, now ${timeZone.replace(/_/g, " ")}.`}
            value={draft.city}
            onChange={(c) => edit("city", c)}
            error={shown("city")}
          />
          <Select
            label="Star rating"
            optional
            // A rating can't be removed (the PATCH has no way to), so "Not rated" is only offered before one is set.
            placeholder={saved.stars ? undefined : "Not rated"}
            options={STAR_OPTIONS}
            value={draft.stars}
            onChange={(e) => edit("stars", e.target.value)}
            error={shown("stars")}
            help={saved.stars ? "A star rating can be changed but not removed." : undefined}
            disabled={saving}
          />
        </div>
        {askZone ? (
          <Select label="Time zone" placeholder="Choose a time zone" options={zones} value={zone} onChange={(e) => { setZone(e.target.value); setServerErrors((s) => ({ ...s, timeZone: undefined })); }} error={shown("timeZone")} disabled={saving} />
        ) : null}
        <TextArea label="Description" optional rows={5} value={draft.description} onChange={(e) => edit("description", e.target.value)} error={shown("description")} disabled={saving} />
        {problem ? (
          <Alert tone="danger" title={problem.title}>
            {problem.message}
          </Alert>
        ) : null}
      </SettingsSection>
    </form>
  );
}
