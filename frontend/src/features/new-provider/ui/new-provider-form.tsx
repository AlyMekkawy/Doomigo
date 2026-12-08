"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { FormSection, ManagementFormLayout, NoAccess, PageHeader, type FormSectionStatus } from "@/src/components/layouts";
import {
  Alert,
  Button,
  ButtonLink,
  CityPicker,
  ConfirmDialog,
  ImageUploader,
  SegmentedControl,
  Select,
  TextArea,
  TextField,
} from "@/src/components/ui";
import { api, ApiError } from "@/src/lib/api";
import { focusFirstError } from "@/src/lib/auth";
import { createCreateProviderUseCase, ProviderDraftInvalidError } from "../application/create-provider.use-case";
import {
  AIRLINE_DESCRIPTION_MAX,
  AIRLINE_LOGO_MAX,
  AIRLINE_NAME_MAX,
  AIRLINE_RULES,
  emptyAirlineDraft,
  emptyHotelDraft,
  HOTEL_PHOTOS_MAX,
  HOTEL_RULES,
  mapAirlineError,
  mapHotelError,
} from "../domain/provider.rules";
import type {
  AirlineDraft,
  AirlineField,
  CreatedProvider,
  FieldErrors,
  HotelDraft,
  HotelField,
  ProviderType,
} from "../domain/provider.types";
import { createProvidersHttpGateway } from "../infrastructure/provider.http-gateway";
import { ProviderCreated } from "./provider-created";
import styles from "./new-provider-form.module.css";

const createProvider = createCreateProviderUseCase(createProvidersHttpGateway(api));

const CANCEL_HREF = "/manage";

const HOTEL_IDS: Record<HotelField, string> = {
  name: "hotel-name",
  address: "hotel-address",
  city: "hotel-city",
  checkInTime: "hotel-check-in",
  checkOutTime: "hotel-check-out",
  starRating: "hotel-stars",
  description: "hotel-description",
  amenities: "hotel-amenities",
  photos: "hotel-photos",
};
const HOTEL_LABELS: Record<HotelField, string> = {
  name: "Hotel name",
  address: "Street address",
  city: "City",
  checkInTime: "Check-in from",
  checkOutTime: "Check-out by",
  starRating: "Star rating",
  description: "Description",
  amenities: "Amenities",
  photos: "Photos",
};
const AIRLINE_IDS: Record<AirlineField, string> = {
  name: "airline-name",
  code: "airline-code",
  description: "airline-description",
  logo: "airline-logo",
};
const AIRLINE_LABELS: Record<AirlineField, string> = {
  name: "Airline name",
  code: "Airline code",
  description: "Description",
  logo: "Logo",
};
/** File fields are a wrapper <div>, not an input, so focusFirstError can't reach them. */
const UPLOAD_FIELDS = new Set<string>(["photos", "logo"]);

const STAR_OPTIONS = [
  { value: "", label: "Not rated" },
  ...[1, 2, 3, 4, 5].map((n) => ({ value: String(n), label: `${n} ${n === 1 ? "star" : "stars"}` })),
];

function isHotelDirty(d: HotelDraft): boolean {
  const empty = emptyHotelDraft();
  return Boolean(
    d.name || d.address || d.city || d.description || d.amenities || d.starRating || d.photos.length ||
      d.checkInTime !== empty.checkInTime || d.checkOutTime !== empty.checkOutTime,
  );
}
const isAirlineDirty = (d: AirlineDraft) => Boolean(d.name || d.code || d.description || d.logo.length);

const status = (bad: boolean, done: boolean): FormSectionStatus => (bad ? "error" : done ? "complete" : "pending");

/**
 * M-06 · Create a hotel (HTL-01) or an airline (FLT-01), with photos or a logo (GEN-08).
 * Each type keeps its own draft, so switching back and forth loses nothing.
 */
export function NewProviderForm({ initialType }: { initialType: ProviderType }) {
  const router = useRouter();
  const summaryRef = useRef<HTMLDivElement>(null);
  const formErrorRef = useRef<HTMLDivElement>(null);
  const leaving = useRef(false);

  const [type, setType] = useState<ProviderType>(initialType);
  const [hotel, setHotel] = useState<HotelDraft>(emptyHotelDraft);
  const [airline, setAirline] = useState<AirlineDraft>(emptyAirlineDraft);
  const [hotelErrors, setHotelErrors] = useState<FieldErrors<HotelField>>({});
  const [airlineErrors, setAirlineErrors] = useState<FieldErrors<AirlineField>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [showSummary, setShowSummary] = useState(false);
  const [busy, setBusy] = useState(false);
  const [forbidden, setForbidden] = useState(false);
  const [leaveTo, setLeaveTo] = useState<string | null>(null); // where a guarded link was going
  const [created, setCreated] = useState<{ provider: CreatedProvider; cityName?: string } | null>(null);

  const dirty = isHotelDirty(hotel) || isAirlineDirty(airline);
  const losesWork = dirty && !created;
  useEffect(() => {
    if (!losesWork && !busy) return;
    const warn = (event: BeforeUnloadEvent) => {
      if (!leaving.current) event.preventDefault();
    };
    // Next.js page changes don't fire beforeunload. Capturing on document runs before React's root
    // listener, so stopping the click here keeps any <Link> (sidebar, header, Cancel) from navigating.
    const guardLinks = (event: globalThis.MouseEvent) => {
      if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return; // new tab: nothing is lost
      const link = event.target instanceof Element ? event.target.closest<HTMLAnchorElement>("a[href]") : null;
      if (!link || link.target === "_blank") return;
      const to = new URL(link.href, location.href);
      if (to.origin !== location.origin || to.pathname === location.pathname) return; // section links and other sites
      event.preventDefault();
      event.stopPropagation();
      if (!busy) setLeaveTo(to.pathname + to.search + to.hash); // mid-save: stay until it settles
    };
    window.addEventListener("beforeunload", warn);
    document.addEventListener("click", guardLinks, true);
    return () => {
      window.removeEventListener("beforeunload", warn);
      document.removeEventListener("click", guardLinks, true);
    };
  }, [losesWork, busy]);

  if (forbidden) {
    return <NoAccess description="Only administrators can add hotels and airlines." homeHref="/manage" />;
  }

  if (created) {
    return (
      <ProviderCreated
        created={created.provider}
        cityName={created.cityName}
        onAddAnother={() => {
          if (created.provider.type === "hotel") setHotel(emptyHotelDraft());
          else setAirline(emptyAirlineDraft());
          setCreated(null);
          requestAnimationFrame(() => document.querySelector<HTMLElement>('#provider-type input:checked')?.focus());
        }}
      />
    );
  }

  // ---- field binding --------------------------------------------------------------------------
  const setHotelField = <K extends keyof HotelDraft>(field: K, value: HotelDraft[K]) => {
    const next = { ...hotel, [field]: value };
    setHotel(next);
    // Once a field shows an error, re-check it as it changes.
    if (hotelErrors[field as HotelField]) {
      setHotelErrors((e) => ({ ...e, [field]: HOTEL_RULES[field as HotelField](next) }));
    }
  };
  const checkHotel = (field: HotelField) => setHotelErrors((e) => ({ ...e, [field]: HOTEL_RULES[field](hotel) }));

  const setAirlineField = <K extends keyof AirlineDraft>(field: K, value: AirlineDraft[K]) => {
    const next = { ...airline, [field]: value };
    setAirline(next);
    if (airlineErrors[field as AirlineField]) {
      setAirlineErrors((e) => ({ ...e, [field]: AIRLINE_RULES[field as AirlineField](next) }));
    }
  };
  const checkAirline = (field: AirlineField) =>
    setAirlineErrors((e) => ({ ...e, [field]: AIRLINE_RULES[field](airline) }));

  // ---- problems for the current type ----------------------------------------------------------
  const problems: Array<{ id: string; label: string; message: string }> =
    type === "hotel"
      ? (Object.keys(hotelErrors) as HotelField[])
          .filter((f) => hotelErrors[f])
          .map((f) => ({ id: HOTEL_IDS[f], label: HOTEL_LABELS[f], message: hotelErrors[f]! }))
      : (Object.keys(airlineErrors) as AirlineField[])
          .filter((f) => airlineErrors[f])
          .map((f) => ({ id: AIRLINE_IDS[f], label: AIRLINE_LABELS[f], message: airlineErrors[f]! }));

  function switchType(next: ProviderType) {
    setType(next);
    setFormError(null);
    setShowSummary(false);
    // Keeps ?type= shareable without re-rendering the page on the server (which could reset both drafts).
    window.history.replaceState(null, "", next === "airline" ? "/manage/providers/new?type=airline" : "/manage/providers/new");
  }

  function showErrors(fields: Record<string, string | undefined>, form: HTMLFormElement, other: string | null) {
    const keys = Object.keys(fields).filter((k) => fields[k]);
    setFormError(other);
    setShowSummary(keys.length >= 2);
    requestAnimationFrame(() => {
      if (keys.length >= 2) summaryRef.current?.focus();
      else if (keys.length === 1 && UPLOAD_FIELDS.has(keys[0])) {
        const box = document.getElementById(type === "hotel" ? HOTEL_IDS.photos : AIRLINE_IDS.logo);
        box?.focus();
        box?.querySelector('[role="alert"]')?.scrollIntoView({ block: "nearest" });
      } else if (keys.length === 1) focusFirstError(form);
      else if (other) formErrorRef.current?.focus();
    });
  }

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = event.currentTarget;
    setFormError(null);
    setBusy(true);
    try {
      const result =
        type === "hotel"
          ? await createProvider({ type: "hotel", draft: hotel })
          : await createProvider({ type: "airline", draft: airline });
      setHotelErrors({});
      setAirlineErrors({});
      setShowSummary(false);
      setCreated({ provider: result, cityName: result.type === "hotel" ? hotel.city?.name : undefined });
    } catch (err) {
      if (err instanceof ProviderDraftInvalidError) {
        if (type === "hotel") setHotelErrors(err.fields as FieldErrors<HotelField>);
        else setAirlineErrors(err.fields as FieldErrors<AirlineField>);
        showErrors(err.fields as Record<string, string>, form, null);
        return;
      }
      const apiError =
        err instanceof ApiError ? err : new ApiError(0, "UNKNOWN_ERROR", "Something went wrong. Please try again.");
      if (apiError.code === "SESSION_EXPIRED") return; // api() is already sending the admin to sign in
      if (apiError.status === 401) return router.replace(`/sign-in?next=${encodeURIComponent(location.pathname + location.search)}`); // any other 401: signed out too
      const mapped = type === "hotel" ? mapHotelError(apiError) : mapAirlineError(apiError);
      if (mapped.forbidden) return setForbidden(true);
      if (type === "hotel") setHotelErrors(mapped.fields as FieldErrors<HotelField>);
      else setAirlineErrors(mapped.fields as FieldErrors<AirlineField>);
      showErrors(mapped.fields as Record<string, string>, form, mapped.formError);
    } finally {
      setBusy(false);
    }
  }

  // ---- section index --------------------------------------------------------------------------
  const sections =
    type === "hotel"
      ? [
          { id: "provider-type", label: "Type", status: "complete" as const },
          {
            id: "hotel-details",
            label: "Details",
            status: status(
              Boolean(hotelErrors.name || hotelErrors.address || hotelErrors.city),
              Boolean(hotel.name.trim() && hotel.address.trim() && hotel.city),
            ),
          },
          {
            id: "hotel-stay",
            label: "Check-in and rating",
            status: status(Boolean(hotelErrors.checkInTime || hotelErrors.checkOutTime || hotelErrors.starRating), true),
          },
          {
            id: "hotel-about",
            label: "About",
            status: status(Boolean(hotelErrors.description || hotelErrors.amenities), Boolean(hotel.description.trim() || hotel.amenities.trim())),
          },
          { id: "hotel-photos-section", label: "Photos", status: status(Boolean(hotelErrors.photos), hotel.photos.length > 0) },
        ]
      : [
          { id: "provider-type", label: "Type", status: "complete" as const },
          {
            id: "airline-details",
            label: "Details",
            status: status(
              Boolean(airlineErrors.name || airlineErrors.code),
              !AIRLINE_RULES.name(airline) && !AIRLINE_RULES.code(airline),
            ),
          },
          { id: "airline-about", label: "About", status: status(Boolean(airlineErrors.description), Boolean(airline.description.trim())) },
          { id: "airline-logo-section", label: "Logo", status: status(Boolean(airlineErrors.logo), airline.logo.length > 0) },
        ];

  const submitLabel = type === "hotel" ? "Create hotel" : "Create airline";

  return (
    <>
      <ManagementFormLayout
        onSubmit={onSubmit}
        aria-label="New provider"
        header={
          <PageHeader
            density="compact"
            title="New provider"
            meta="Add a hotel or an airline. Its moderator account is created separately."
          />
        }
        sections={sections}
        dirty={dirty}
        problems={problems.length ? `${problems.length} ${problems.length === 1 ? "field needs" : "fields need"} attention` : undefined}
        actions={
          <>
            <ButtonLink href={CANCEL_HREF} variant="ghost">Cancel</ButtonLink>
            <Button type="submit" variant="primary" loading={busy} loadingLabel={type === "hotel" ? "Creating hotel…" : "Creating airline…"}>
              {submitLabel}
            </Button>
          </>
        }
      >
        {showSummary && problems.length >= 2 ? (
          <div ref={summaryRef} tabIndex={-1} className={styles.summary}>
            <Alert tone="danger" title={`${problems.length} fields need attention`}>
              <ul className={styles.problemList}>
                {problems.map((p) => (
                  <li key={p.id}>
                    <a href={`#${p.id}`}>{p.label}: {p.message}</a>
                  </li>
                ))}
              </ul>
            </Alert>
          </div>
        ) : null}

        {formError ? (
          <div ref={formErrorRef} tabIndex={-1} className={styles.summary}>
            <Alert tone="danger" title={`The ${type} couldn't be created`}>{formError}</Alert>
          </div>
        ) : null}

        <fieldset disabled={busy} className={styles.fields}>
          <FormSection id="provider-type" title="Provider type" description="The fields below change with the type.">
            <div className={styles.full}>
              <SegmentedControl<ProviderType>
                legend="Provider type"
                name="provider-type"
                options={[
                  { value: "hotel", label: "Hotel" },
                  { value: "airline", label: "Airline" },
                ]}
                value={type}
                onChange={switchType}
              />
            </div>
          </FormSection>

          {type === "hotel" ? (
            <>
              <FormSection id="hotel-details" title="Details" description="How travelers find the hotel.">
                <TextField
                  id={HOTEL_IDS.name}
                  label={HOTEL_LABELS.name}
                  name="name"
                  autoComplete="off"
                  value={hotel.name}
                  error={hotelErrors.name}
                  onChange={(e) => setHotelField("name", e.target.value)}
                  onBlur={() => {
                    if (hotel.name.trim()) checkHotel("name");
                  }}
                />
                <TextField
                  id={HOTEL_IDS.address}
                  label={HOTEL_LABELS.address}
                  name="address"
                  autoComplete="off"
                  value={hotel.address}
                  error={hotelErrors.address}
                  onChange={(e) => setHotelField("address", e.target.value)}
                  onBlur={() => {
                    if (hotel.address.trim()) checkHotel("address");
                  }}
                />
                <CityPicker
                  id={HOTEL_IDS.city}
                  label={HOTEL_LABELS.city}
                  name="city"
                  value={hotel.city}
                  error={hotelErrors.city}
                  help="The country and the hotel's time zone come from the city."
                  onChange={(city) => setHotelField("city", city)}
                />
              </FormSection>

              <FormSection id="hotel-stay" title="Check-in and rating" description="Times are local to the hotel.">
                <TextField
                  id={HOTEL_IDS.checkInTime}
                  label={HOTEL_LABELS.checkInTime}
                  name="checkInTime"
                  type="time"
                  className="dg-tnum"
                  value={hotel.checkInTime}
                  error={hotelErrors.checkInTime}
                  onChange={(e) => setHotelField("checkInTime", e.target.value)}
                  onBlur={() => checkHotel("checkInTime")}
                />
                <TextField
                  id={HOTEL_IDS.checkOutTime}
                  label={HOTEL_LABELS.checkOutTime}
                  name="checkOutTime"
                  type="time"
                  className="dg-tnum"
                  value={hotel.checkOutTime}
                  error={hotelErrors.checkOutTime}
                  onChange={(e) => setHotelField("checkOutTime", e.target.value)}
                  onBlur={() => checkHotel("checkOutTime")}
                />
                <Select
                  id={HOTEL_IDS.starRating}
                  label={HOTEL_LABELS.starRating}
                  name="starRating"
                  optional
                  options={STAR_OPTIONS}
                  value={hotel.starRating}
                  error={hotelErrors.starRating}
                  onChange={(e) => setHotelField("starRating", e.target.value)}
                />
              </FormSection>

              <FormSection id="hotel-about" title="About" description="Optional. Shown on the hotel's page.">
                <div className={styles.full}>
                  <TextArea
                    id={HOTEL_IDS.description}
                    label={HOTEL_LABELS.description}
                    name="description"
                    optional
                    rows={4}
                    value={hotel.description}
                    error={hotelErrors.description}
                    onChange={(e) => setHotelField("description", e.target.value)}
                    className={styles.wideField}
                  />
                  <TextField
                    id={HOTEL_IDS.amenities}
                    label={HOTEL_LABELS.amenities}
                    name="amenities"
                    optional
                    autoComplete="off"
                    help="Separate with commas, like wifi, pool, parking."
                    value={hotel.amenities}
                    error={hotelErrors.amenities}
                    onChange={(e) => setHotelField("amenities", e.target.value)}
                    className={styles.wideField}
                  />
                </div>
              </FormSection>

              <FormSection id="hotel-photos-section" title="Photos" description="Optional. The hotel's moderator can add more later.">
                <div id={HOTEL_IDS.photos} tabIndex={-1} className={styles.full}>
                  <ImageUploader
                    label="Hotel photos"
                    help={`Up to ${HOTEL_PHOTOS_MAX} JPG or PNG photos, 5 MB each.`}
                    value={hotel.photos}
                    onChange={(files) => {
                      setHotelField("photos", files);
                      if (hotelErrors.photos) setHotelErrors((e) => ({ ...e, photos: undefined }));
                    }}
                    max={HOTEL_PHOTOS_MAX}
                    error={hotelErrors.photos}
                  />
                </div>
              </FormSection>
            </>
          ) : (
            <>
              <FormSection id="airline-details" title="Details" description="How travelers see the airline on flights.">
                <TextField
                  id={AIRLINE_IDS.name}
                  label={AIRLINE_LABELS.name}
                  name="name"
                  autoComplete="off"
                  maxLength={AIRLINE_NAME_MAX}
                  value={airline.name}
                  error={airlineErrors.name}
                  onChange={(e) => setAirlineField("name", e.target.value)}
                  onBlur={() => {
                    if (airline.name.trim()) checkAirline("name");
                  }}
                />
                <TextField
                  id={AIRLINE_IDS.code}
                  label={AIRLINE_LABELS.code}
                  name="code"
                  mono
                  autoComplete="off"
                  autoCapitalize="characters"
                  spellCheck={false}
                  maxLength={2}
                  help="The 2-character IATA code, like MS. It must be unique."
                  value={airline.code}
                  error={airlineErrors.code}
                  onChange={(e) => setAirlineField("code", e.target.value.toUpperCase())}
                  onBlur={() => {
                    if (airline.code.trim()) checkAirline("code");
                  }}
                />
              </FormSection>

              <FormSection id="airline-about" title="About" description="Optional. Shown with the airline's flights.">
                <div className={styles.full}>
                  <TextArea
                    id={AIRLINE_IDS.description}
                    label={AIRLINE_LABELS.description}
                    name="description"
                    optional
                    rows={4}
                    maxLength={AIRLINE_DESCRIPTION_MAX}
                    hint={`${airline.description.length}/${AIRLINE_DESCRIPTION_MAX}`}
                    value={airline.description}
                    error={airlineErrors.description}
                    onChange={(e) => setAirlineField("description", e.target.value)}
                    className={styles.wideField}
                  />
                </div>
              </FormSection>

              <FormSection id="airline-logo-section" title="Logo" description="Optional. The airline's moderator can change it later.">
                <div id={AIRLINE_IDS.logo} tabIndex={-1} className={styles.full}>
                  <ImageUploader
                    label="Airline logo"
                    help="One JPG or PNG image, up to 5 MB."
                    value={airline.logo}
                    onChange={(files) => {
                      setAirlineField("logo", files);
                      if (airlineErrors.logo) setAirlineErrors((e) => ({ ...e, logo: undefined }));
                    }}
                    max={AIRLINE_LOGO_MAX}
                    error={airlineErrors.logo}
                  />
                </div>
              </FormSection>
            </>
          )}
        </fieldset>
      </ManagementFormLayout>
      <ConfirmDialog
        open={leaveTo !== null}
        onCancel={() => setLeaveTo(null)}
        onConfirm={() => {
          leaving.current = true;
          setLeaveTo(null);
          if (leaveTo) router.push(leaveTo);
        }}
        title="Discard this provider?"
        body="The details and files you entered won't be saved."
        tone="destructive"
        confirmLabel="Discard provider"
        cancelLabel="Keep editing"
      />
    </>
  );
}
