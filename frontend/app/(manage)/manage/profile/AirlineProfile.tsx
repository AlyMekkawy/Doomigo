"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { ErrorState, LoadingState, NoAccess, SettingsSection } from "@/src/components/layouts";
import { Alert, ImageUploader, TextArea, TextField, useToast } from "@/src/components/ui";
import { api, ApiError } from "@/src/lib/api";
import { useSetProviderName } from "../ManageFrame";
import { AIRLINE_DESCRIPTION_MAX, AIRLINE_NAME_MAX, checkCode, checkDescription, checkName } from "./profile-form";
import {
  ProfileFrame,
  SectionButtons,
  fieldDetails,
  imageError,
  isForbidden,
  saveProblem,
  useFocusFirstInvalid,
  useLeaveWarning,
  type Problem,
} from "./ProfileParts";
import styles from "./Profile.module.css";

type Logo = { id: string; url: string };
/** GET and PATCH /airlines/:id (FLT-01). */
type Airline = { id: string; name: string; code: string; description: string | null; logo: Logo | null };

const DETAILS_ID = "details";
const LOGO_ID = "logo";
const SECTIONS = [
  { id: DETAILS_ID, label: "Details" },
  { id: LOGO_ID, label: "Logo" },
];

type Load = { state: "loading" } | { state: "ready"; airline: Airline } | { state: "error"; error: unknown };

/** M-14 · Airline profile (FLT-01, GEN-08): name, code, description and logo. */
export function AirlineProfile({ airlineId }: { airlineId: string }) {
  const [load, setLoad] = useState<Load>({ state: "loading" });
  const [forbidden, setForbidden] = useState(false);
  const [renamed, setRenamed] = useState<string>(); // the logo's alt text follows a rename

  // The first load starts in "loading"; Retry sets it again before asking.
  const fetchAirline = useCallback(() => {
    api<Airline>(`/airlines/${airlineId}`)
      .then((airline) => setLoad({ state: "ready", airline }))
      .catch((error: unknown) => setLoad({ state: "error", error }));
  }, [airlineId]);

  useEffect(() => fetchAirline(), [fetchAirline]);
  const retry = () => {
    setLoad({ state: "loading" });
    fetchAirline();
  };

  if (forbidden) return <NoAccess description="Only this airline's moderators can change its profile." homeHref="/manage" />;
  if (load.state === "loading") return <LoadingState label="Loading your airline" />;
  if (load.state === "error") {
    // The public airline profile hides a deactivated airline as a 404 (ACC-15).
    return load.error instanceof ApiError && load.error.status === 404 ? (
      <ErrorState title="Your airline is deactivated" description="Its profile can't be changed while it's deactivated. Contact an administrator if this is a mistake." />
    ) : (
      <ErrorState title="Your airline didn't load" description={load.error instanceof ApiError ? load.error.message : undefined} onRetry={retry} />
    );
  }

  return (
    <ProfileFrame title="Airline profile" meta="What travelers see on your flights and in search results." sections={SECTIONS}>
      <DetailsSection airline={load.airline} onForbidden={() => setForbidden(true)} onRenamed={setRenamed} />
      <LogoSection airline={load.airline} name={renamed ?? load.airline.name} onForbidden={() => setForbidden(true)} />
    </ProfileFrame>
  );
}

type Details = { name: string; code: string; description: string };
type DetailsErrors = Partial<Record<keyof Details, string>>;

const detailsOf = (a: Airline): Details => ({ name: a.name, code: a.code, description: a.description ?? "" });

function checkDetails(d: Details): DetailsErrors {
  return { name: checkName(d.name, AIRLINE_NAME_MAX), code: checkCode(d.code), description: checkDescription(d.description, AIRLINE_DESCRIPTION_MAX) };
}

/** Only the fields that changed, as the backend will store them (trimmed, code uppercase). */
function changesOf(draft: Details, saved: Details): Partial<Details> {
  const next = { name: draft.name.trim(), code: draft.code.trim().toUpperCase(), description: draft.description.trim() };
  const out: Partial<Details> = {};
  for (const key of ["name", "code", "description"] as const) if (next[key] !== saved[key]) out[key] = next[key];
  return out;
}

/** FLT-01 · Name, IATA code and description, saved together as JSON. */
function DetailsSection({ airline, onForbidden, onRenamed }: { airline: Airline; onForbidden: () => void; onRenamed: (name: string) => void }) {
  const { toast } = useToast();
  const setProviderName = useSetProviderName();
  const [saved, setSaved] = useState(() => detailsOf(airline));
  const [draft, setDraft] = useState(saved);
  const [submitted, setSubmitted] = useState(false);
  const [serverErrors, setServerErrors] = useState<DetailsErrors>({});
  const [problem, setProblem] = useState<Problem | null>(null);
  const [saving, setSaving] = useState(false);
  const focusInvalid = useFocusFirstInvalid(DETAILS_ID);

  const changes = changesOf(draft, saved);
  const dirty = Object.keys(changes).length > 0;
  useLeaveWarning(DETAILS_ID, dirty);
  const errors = checkDetails(draft);
  // What was typed is checked as you go; an empty required field counts once Save was pressed, and
  // a code only once it has its 2 characters, so the first one typed isn't already an error.
  const typed = (field: keyof Details) => (field === "code" ? draft.code.trim().length >= 2 : draft[field].trim().length > 0);
  const shown = (field: keyof Details) => serverErrors[field] ?? (submitted || typed(field) ? errors[field] : undefined);

  function edit(field: keyof Details, value: string) {
    setDraft((d) => ({ ...d, [field]: value }));
    setServerErrors((e) => ({ ...e, [field]: undefined }));
    setProblem(null);
  }

  function discard() {
    setDraft(saved);
    setSubmitted(false);
    setServerErrors({});
    setProblem(null);
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (saving) return;
    setSubmitted(true);
    setProblem(null);
    if (errors.name || errors.code || errors.description) return focusInvalid();
    setSaving(true);
    try {
      const next = detailsOf(await api<Airline>(`/airlines/${airline.id}`, { method: "PATCH", body: changes }));
      setSaved(next);
      setDraft(next);
      setSubmitted(false);
      if (changes.name) {
        setProviderName(next.name);
        onRenamed(next.name);
      }
      toast({ tone: "success", title: "Airline details saved" });
    } catch (err) {
      if (isForbidden(err)) return onForbidden();
      const fields = fieldDetails(err);
      // The checks above match the backend's, so field errors only show if the two ever disagree.
      const mapped: DetailsErrors = {
        name: fields.name ? checkName("") : undefined,
        code: err instanceof ApiError && err.code === "AIRLINE_CODE_TAKEN" ? `Another airline already uses ${changes.code}. Check your code.` : fields.code ? checkCode("?") : undefined,
        description: fields.description ? checkDescription("x".repeat(AIRLINE_DESCRIPTION_MAX + 1), AIRLINE_DESCRIPTION_MAX) : undefined,
      };
      setServerErrors(mapped);
      if (mapped.name || mapped.code || mapped.description) focusInvalid();
      else setProblem(saveProblem(err, "airline"));
    } finally {
      setSaving(false);
    }
  }

  const length = draft.description.trim().length;
  return (
    <form onSubmit={onSubmit} noValidate>
      <SettingsSection id={DETAILS_ID} title="Details" dirty={dirty} footer={<SectionButtons dirty={dirty} saving={saving} onDiscard={discard} />}>
        <div className={styles.fieldRow}>
          <TextField label="Airline name" autoComplete="organization" value={draft.name} onChange={(e) => edit("name", e.target.value)} error={shown("name")} disabled={saving} />
          <TextField
            label="Airline code"
            help="The 2-character IATA code at the start of your flight numbers."
            mono
            autoComplete="off"
            maxLength={2}
            className={styles.codeField}
            value={draft.code}
            onChange={(e) => edit("code", e.target.value.toUpperCase())}
            error={shown("code")}
            disabled={saving}
          />
        </div>
        <TextArea
          label="Description"
          optional
          rows={5}
          hint={`${length.toLocaleString("en")} / ${AIRLINE_DESCRIPTION_MAX.toLocaleString("en")}`}
          value={draft.description}
          onChange={(e) => edit("description", e.target.value)}
          error={shown("description")}
          disabled={saving}
        />
        {problem ? (
          <Alert tone="danger" title={problem.title}>
            {problem.message}
          </Alert>
        ) : null}
      </SettingsSection>
    </form>
  );
}

/** FLT-01, GEN-08 · One logo. A new one replaces the old; the API has no way to remove it. */
function LogoSection({ airline, name, onForbidden }: { airline: Airline; name: string; onForbidden: () => void }) {
  const { toast } = useToast();
  const [logo, setLogo] = useState(airline.logo);
  const [files, setFiles] = useState<File[]>([]);
  const [error, setError] = useState<string>();
  const [problem, setProblem] = useState<Problem | null>(null);
  const [saving, setSaving] = useState(false);

  const dirty = files.length > 0;
  useLeaveWarning(LOGO_ID, dirty);

  function choose(next: File[]) {
    setFiles(next);
    setError(undefined);
    setProblem(null);
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (saving || !files[0]) return;
    setProblem(null);
    setSaving(true);
    // The uploader stays usable during the upload: only the file that was sent is cleared afterwards.
    const sent = files[0];
    const body = new FormData();
    body.set("logo", sent);
    try {
      const next = await api<Airline>(`/airlines/${airline.id}`, { method: "PATCH", body });
      setLogo(next.logo);
      setFiles((now) => now.filter((f) => f !== sent));
      toast({ tone: "success", title: logo ? "Logo replaced" : "Logo added" });
    } catch (err) {
      if (isForbidden(err)) return onForbidden();
      const message = imageError(err, "logo", 1);
      if (message) setError(message);
      else if (err instanceof ApiError && err.code === "AIRLINE_LOGO_CHANGED") {
        setProblem({ title: "Not saved", message: "The logo was changed somewhere else while this one uploaded. Reload the page to see it, then try again." });
      } else setProblem(saveProblem(err, "airline"));
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={onSubmit} noValidate>
      <SettingsSection
        id={LOGO_ID}
        title="Logo"
        description="Shown next to your flights. A new logo replaces the current one; a logo can be replaced but not removed."
        dirty={dirty}
        footer={<SectionButtons dirty={dirty} saving={saving} onDiscard={() => choose([])} />}
      >
        {logo ? (
          <div className={styles.current}>
            <span className={styles.currentLabel}>Current logo</span>
            {/* eslint-disable-next-line @next/next/no-img-element -- an uploaded file served by the backend, shown as is */}
            <img src={logo.url} alt={`${name} logo`} className={styles.logo} />
          </div>
        ) : null}
        <ImageUploader
          label={logo ? "New logo" : "Logo"}
          help={`${logo ? "" : "No logo yet. "}One JPG or PNG image, up to 5 MB. A square image works best.`}
          value={files}
          onChange={choose}
          max={1}
          error={error}
        />
        {problem ? (
          <Alert tone="danger" title={problem.title}>
            {problem.message}
          </Alert>
        ) : null}
      </SettingsSection>
    </form>
  );
}
