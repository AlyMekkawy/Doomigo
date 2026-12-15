"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { WorkspaceShell, type SaveStatus, type WorkspacePanel } from "@/src/components/shells/WorkspaceShell";
import { EmptyState, PlaneLoader, Wingo } from "@/src/components/brand";
import { LoadingState, NoAccess } from "@/src/components/layouts";
import {
  Alert,
  AirportPicker,
  Button,
  ButtonLink,
  Card,
  ConfirmDialog,
  CurrencySelect,
  Dialog,
  Icon,
  Tabs,
  useToast,
  type Airport,
  type City,
} from "@/src/components/ui";
import { ApiError, api } from "@/src/lib/api";
import { formatDate, formatMoney } from "@/src/lib/format";
import { DayGroups } from "./DayGroups";
import { PlannerEditor } from "./PlannerEditor";
import {
  dayDescription,
  editorTitle,
  label,
  movedDays,
  type EditorTarget,
  type Summary,
  type Trip,
} from "./planner-model";
import { ActionsMenu } from "./ActionsMenu";
import styles from "./Planner.module.css";

type Failure = { message: string; committed: boolean };
const asError = (error: unknown) =>
  error instanceof Error ? error.message : "Something went wrong. Try again.";

/** What the server page loaded (page.tsx): the trip with its city names, or the error as plain data. */
export type PlannerInitial =
  | { trip: Trip; cities: Record<string, string> | null }
  | { error: { status: number; code: string; message: string } };

/**
 * W-01 · Dynamic SSR + Client Components (docs/RENDERING.md): the trip arrives loaded from the server;
 * every edit after that saves and refetches here, in the browser.
 */
export function Planner({ id, initialCurrency, initial }: { id: string; initialCurrency: string; initial: PlannerInitial }) {
  const query = useSearchParams();
  const currency = query.get("currency") ?? initialCurrency;
  const tab = query.get("tab") === "bookings" ? "bookings" : "budget";
  const panel: WorkspacePanel =
    query.get("panel") === "outline" ? "outline" : query.get("panel") === "context" ? "context" : "canvas";
  const [trip, setTrip] = useState<Trip | null>("trip" in initial ? initial.trip : null);
  const [loadError, setLoadError] = useState<ApiError | null>(() =>
    "error" in initial ? new ApiError(initial.error.status, initial.error.code, initial.error.message) : null,
  );
  const [attempt, setAttempt] = useState(0);
  const [cities, setCities] = useState<Record<string, string>>(("trip" in initial && initial.cities) || {});
  // The countries the server already named cities for; the browser looks cities up only after they change
  // (or when the server's lookup failed).
  const [serverCountries] = useState("trip" in initial && initial.cities ? initial.trip.countryIds.join(",") : null);
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const [status, setStatus] = useState<SaveStatus>("saved");
  const [failure, setFailure] = useState<Failure | null>(null);
  const [editor, setEditor] = useState<EditorTarget | null>(null);
  const [editorDirty, setEditorDirty] = useState(false);
  const [discardEditor, setDiscardEditor] = useState(false);
  const markEditorDirty = useCallback(() => {
    setEditorDirty(true);
    setStatus("unsaved");
  }, []);
  const [remove, setRemove] = useState<{ path: string; title: string; body: string } | null>(null);
  const [removeError, setRemoveError] = useState<string | null>(null);
  const [preview, setPreview] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [justPublished, setJustPublished] = useState(false);
  const [publishError, setPublishError] = useState<string | null>(null);
  const { toast } = useToast();
  const [summary, setSummary] = useState<{ key: string; data?: Summary; error?: ApiError } | null>(null);
  const [revision, setRevision] = useState(0);
  const [pendingDay, setPendingDay] = useState<{ id: string } | null>(null);
  const [currentDayId, setCurrentDayId] = useState<string | null>(null);
  const [origin, setOrigin] = useState<Airport | null>(null);
  const [destination, setDestination] = useState<Airport | null>(null);
  const [dragged, setDragged] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);
  const [slowExport, setSlowExport] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);
  const summaryKey = `${revision}:${currency}`;
  const base = `/itineraries/${id}`;
  const currentDay = trip?.days.find((day) => day.id === currentDayId) ?? trip?.days[0];

  function setQuery(name: string, value: string) {
    const url = new URL(window.location.href);
    if (value) url.searchParams.set(name, value);
    else url.searchParams.delete(name);
    window.history.replaceState(null, "", url.pathname + url.search + url.hash);
  }
  useEffect(() => {
    if (attempt === 0) return; // the server loaded the trip; this runs for "Try again"
    let live = true;
    api<Trip>(base)
      .then((data) => {
        if (live) {
          setTrip(data);
          setLoadError(null);
        }
      })
      .catch((err) => {
        if (live) setLoadError(err instanceof ApiError ? err : new ApiError(0, "UNKNOWN", asError(err)));
      });
    return () => {
      live = false;
    };
  }, [base, attempt]);
  const countries = trip?.countryIds.join(",") ?? "";
  useEffect(() => {
    if (!countries || countries === serverCountries) return;
    let live = true;
    Promise.all(
      countries.split(",").map(async (countryCode) => {
        const all: City[] = [];
        for (let page = 1; ; page++) {
          const result = await api<{ items: City[]; total: number }>("/cities", {
            query: { countryCode, page, limit: 100 },
          });
          all.push(...result.items);
          if (all.length >= result.total || result.items.length === 0) return all;
        }
      }),
    )
      .then((lists) => {
        if (live) setCities(Object.fromEntries(lists.flat().map((city) => [city.id, city.name])));
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [countries, serverCountries]);
  useEffect(() => {
    if (!trip) return;
    let live = true;
    api<Summary>(`${base}/budget-summary`, { query: { currency } })
      .then((data) => {
        if (live) setSummary({ key: summaryKey, data });
      })
      .catch((err) => {
        if (live)
          setSummary({
            key: summaryKey,
            error: err instanceof ApiError ? err : new ApiError(0, "UNKNOWN", asError(err)),
          });
      });
    return () => {
      live = false;
    };
  }, [base, currency, summaryKey, trip]);
  useEffect(() => {
    if (!pendingDay || panel !== "canvas") return;
    const day = document.getElementById(`day-${pendingDay.id}`);
    day?.scrollIntoView({ block: "start" });
    day?.focus({ preventScroll: true });
  }, [pendingDay, panel, trip]);

  useEffect(() => {
    const canvas = document.getElementById("main");
    if (!canvas || !trip || panel !== "canvas") return;
    let frame = 0;
    const update = () => {
      frame = 0;
      const bounds = canvas.getBoundingClientRect();
      if (!bounds.height) return;
      const line = bounds.top + Math.min(120, bounds.height / 3);
      const visible = trip.days.find((day) => {
        const rect = document.getElementById(`day-${day.id}`)?.getBoundingClientRect();
        return rect && rect.bottom > line && rect.top < bounds.bottom;
      });
      if (visible) setCurrentDayId(visible.id);
    };
    const queue = () => {
      if (!frame) frame = requestAnimationFrame(update);
    };
    queue();
    canvas.addEventListener("scroll", queue, { passive: true });
    return () => {
      canvas.removeEventListener("scroll", queue);
      cancelAnimationFrame(frame);
    };
  }, [trip, panel]);

  async function reload() {
    const data = await api<Trip>(base);
    setTrip(data);
    setRevision((r) => r + 1);
    setFailure(null);
  }
  async function commit(operation: () => Promise<void>) {
    if (lock.current) throw new Error("Another change is being saved. Wait, then try again.");
    lock.current = true;
    setBusy(true);
    setStatus("saving");
    setFailure(null);
    try {
      await operation();
      setEditor(null);
      setEditorDirty(false);
      setRemove(null);
      setStatus("saved");
      try {
        await reload();
      } catch {
        setFailure({
          message:
            "Your changes were saved, but the refreshed plan couldn't load. Retry before editing again.",
          committed: true,
        });
      }
    } catch (err) {
      await reload().catch(() => undefined);
      setStatus("error");
      throw err;
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  async function action(path: string, body?: unknown, method = "PATCH") {
    try {
      await commit(async () => {
        await api(path, { method, body });
      });
    } catch (err) {
      setFailure({ message: asError(err), committed: false });
    }
  }
  async function copyLink() {
    try {
      await navigator.clipboard.writeText(`${window.location.origin}/itineraries/${id}`);
      toast({ title: "Link copied", tone: "success" });
    } catch {
      toast({ title: "Couldn't copy the link", description: "Open the public page and copy its address instead.", tone: "warning" });
    }
  }
  function openEditor(target: EditorTarget) {
    if (!busy && !failure?.committed) {
      setEditorDirty(false);
      setEditor(target);
    }
  }
  function closeEditor() {
    setEditor(null);
    setEditorDirty(false);
    setDiscardEditor(false);
    setStatus("saved");
  }
  function jump(dayId: string) {
    setCurrentDayId(dayId);
    setPendingDay({ id: dayId });
    setQuery("panel", "canvas");
  }
  async function exportPdf() {
    setExporting(true);
    setExportError(null);
    const slow = setTimeout(() => setSlowExport(true), 2000); // 07-motion: the plane loader is for waits over 2s
    try {
      const response = await fetch(`/api${base}/pdf`, { credentials: "include" });
      if (!response.ok) {
        const data = await response.json().catch(() => null);
        throw new Error(data?.message ?? "Couldn't export this itinerary. Try again.");
      }
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement("a");
      link.href = url;
      link.download = `itinerary-${id}.pdf`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (err) {
      setExportError(asError(err));
    } finally {
      clearTimeout(slow);
      setSlowExport(false);
      setExporting(false);
    }
  }
  const disabled = busy || !!failure?.committed;
  const tools = trip ? (
    <>
      {/* ITN-20: the state is stated, and the button names what it does. */}
      <span className={styles.visibility} role="status">
        <Icon name={trip.visibility === "PUBLIC" ? "eye" : "lock"} size={16} />
        {trip.visibility === "PUBLIC" ? "Public · anyone can find it" : "Private · only you can see it"}
      </span>
      <Button
        variant="ghost"
        disabled={disabled}
        // Publishing is confirmed first; going private only hides it, so it happens at once.
        onClick={() => (trip.visibility === "PUBLIC" ? void action(base, { visibility: "PRIVATE" }) : setPublishing(true))}
      >
        {trip.visibility === "PUBLIC" ? "Make private" : "Make public"}
      </Button>
      <Button variant="ghost" loading={exporting} loadingLabel="Exporting…" onClick={() => void exportPdf()}>
        Export PDF
      </Button>
      <Button variant="secondary" onClick={() => setPreview(true)}>
        Preview
      </Button>
    </>
  ) : null;
  const shareActions = (
    <>
      <ButtonLink href={`/itineraries/${id}`} variant="secondary">View public page</ButtonLink>
      <Button variant="ghost" onClick={() => void copyLink()}>Copy link</Button>
    </>
  );
  const shareText = "Anyone can find it in Browse itineraries, read it and copy it. Linked bookings and their references stay private.";
  let content;
  if (loadError?.status === 403) content = <NoAccess description="You can only edit your own itineraries." />;
  else if (loadError?.status === 404)
    content = (
      <EmptyState
        title="We can't find that itinerary"
        description="It may have been deleted, or belong to another traveler."
        actions={<ButtonLink href="/trips">My itineraries</ButtonLink>}
      />
    );
  else if (loadError)
    content = (
      <Alert
        tone="danger"
        title="Couldn't load your itinerary"
        action={
          <Button
            onClick={() => {
              setLoadError(null);
              setAttempt(attempt + 1);
            }}
          >
            Try again
          </Button>
        }
      >
        {loadError.message}
      </Alert>
    );
  else if (!trip) content = <LoadingState label="Loading your itinerary" />;
  else
    content = (
      <>
        <div className={styles.row}>
          <h1 className={styles.heading}>{trip.title}</h1>
          <Button variant="ghost" disabled={disabled} onClick={() => openEditor({ kind: "trip" })}>
            Itinerary settings
          </Button>
        </div>
        {slowExport ? (
          <div className={styles.exporting}>
            {/* One Wingo per screen: an itinerary without days already shows one below. */}
            <PlaneLoader message="Building your PDF…" mascot={trip.days.length > 0} />
            <p className={styles.muted}>You can keep editing while you wait.</p>
          </div>
        ) : null}
        {trip.visibility !== "PUBLIC" ? null : justPublished && trip.days.length > 0 && !slowExport ? (
          <Card className={styles.published}>
            <Wingo mood="happy" size={160} />
            <div role="status" className={styles.publishedText}>
              <h2>Your itinerary is public</h2>
              <p>{shareText}</p>
              <div className={styles.actions}>{shareActions}</div>
            </div>
          </Card>
        ) : (
          <div className={styles.notice}>
            <Alert tone="info" title="Share your itinerary" action={shareActions}>
              {shareText}
            </Alert>
          </div>
        )}
        {failure ? (
          <div className={styles.notice}>
            <Alert
              tone="danger"
              title={failure.committed ? "Saved, but not refreshed" : "Couldn't save"}
              action={
                <Button
                  onClick={() =>
                    void reload().catch((err) => setFailure({ ...failure, message: asError(err) }))
                  }
                >
                  Refresh plan
                </Button>
              }
            >
              {failure.message}
            </Alert>
          </div>
        ) : null}
        {exportError ? (
          <Alert
            tone="danger"
            title="Couldn't export PDF"
            action={<Button onClick={() => void exportPdf()}>Try again</Button>}
          >
            {exportError}
          </Alert>
        ) : null}
        {!trip.days.length ? (
          <EmptyState
            scene="noTrips"
            title="Where will your first day take you?"
            description="Add a city to start shaping your itinerary. You can move days later."
            actions={
              <Button
                variant="secondary"
                iconStart="plus"
                disabled={disabled}
                onClick={() => openEditor({ kind: "day" })}
              >
                Add your first day
              </Button>
            }
          />
        ) : null}
        <DayGroups
          converted={summary?.key === summaryKey ? summary.data : null}
          trip={trip}
          cities={cities}
          edit={failure?.committed ? undefined : openEditor}
          remove={(path, title, body) => {
            if (!disabled) {
              setRemoveError(null);
              setRemove({ path, title, body });
            }
          }}
        />
      </>
    );
  const outline = trip ? (
    <div className={styles.outline}>
      <h2>Days</h2>
      <p className={styles.muted}>
        {trip.days.length} of 60 days · {formatDate(trip.startDate)}
      </p>
      {trip.cityGroups.map((group) => (
        <section key={`${group.cityId}:${group.fromDay}`}>
          <h3>{cities[group.cityId] ?? group.cityId}</h3>
          {trip.days
            .filter((day) => day.dayNumber >= group.fromDay && day.dayNumber <= group.toDay)
            .map((day) => {
              const index = trip.days.indexOf(day);
              return (
                <div
                  key={day.id}
                  className={styles.outlineItem}
                  draggable={!disabled}
                  onDragStart={(event) => {
                    event.dataTransfer.setData("text/plain", day.id);
                    event.dataTransfer.effectAllowed = "move";
                    setDragged(day.id);
                  }}
                  onDragEnd={() => setDragged(null)}
                  onDragOver={(event) => {
                    if (dragged) event.preventDefault();
                  }}
                  onDrop={(event) => {
                    event.preventDefault();
                    const from = event.dataTransfer.getData("text/plain");
                    if (!disabled && dragged && from !== day.id)
                      void action(`${base}/days/reorder`, { dayIds: movedDays(trip.days, from, day.id) });
                    setDragged(null);
                  }}
                >
                  <a
                    href={`#day-${day.id}`}
                    aria-current={currentDay?.id === day.id ? "step" : undefined}
                    onClick={(event) => {
                      event.preventDefault();
                      jump(day.id);
                    }}
                  >
                    Day {day.dayNumber} · {formatDate(day.date)}
                    <span className={styles.outlineDescription}>{dayDescription(day)}</span>
                  </a>
                  <ActionsMenu
                    compact
                    label={"Reorder options for day " + day.dayNumber}
                    disabled={disabled}
                    items={[
                      {
                        label: "Move up",
                        disabled: index === 0,
                        onSelect: () =>
                          void action(base + "/days/reorder", {
                            dayIds: movedDays(trip.days, day.id, trip.days[index - 1].id),
                          }),
                      },
                      {
                        label: "Move down",
                        disabled: index === trip.days.length - 1,
                        onSelect: () =>
                          void action(base + "/days/reorder", {
                            dayIds: movedDays(trip.days, day.id, trip.days[index + 1].id),
                          }),
                      },
                    ]}
                  />
                </div>
              );
            })}
        </section>
      ))}
      <Button
        className={styles.desktopAddDay}
        variant="primary"
        iconStart="plus"
        disabled={disabled || trip.days.length >= 60}
        onClick={() => openEditor({ kind: "day" })}
      >
        Add day
      </Button>
    </div>
  ) : undefined;
  const currentSummary = summary?.key === summaryKey ? summary : null;
  const budgetPanel = trip ? (
    <div className={styles.stack}>
      <CurrencySelect
        name="displayCurrency"
        label="Show budget in"
        value={currency || currentSummary?.data?.currency || trip.displayCurrency}
        onChange={(event) => setQuery("currency", event.target.value)}
      />
      {!currentSummary ? (
        <LoadingState label="Calculating budget" />
      ) : currentSummary.error ? (
        <Alert
          tone="warning"
          title="Budget conversion unavailable"
          action={<Button onClick={() => setRevision(revision + 1)}>Retry budget</Button>}
        >
          {currentSummary.error.message} Your original amounts remain on each day.
        </Alert>
      ) : currentSummary.data ? (
        <>
          <div className={styles.total + " dg-tnum"}>
            {formatMoney(currentSummary.data.totalMinor, currentSummary.data.currency)}
          </div>
          <p className={styles.muted}>
            Rates: {formatDate(currentSummary.data.rateDate)}
            {currentSummary.data.stale ? " · last cached rates" : ""}. Booking prices stay in their original
            currency.
          </p>
          <h3>By category</h3>
          <dl className={styles.breakdown}>
            {currentSummary.data.byCategory.map((line) => (
              <div key={line.category}>
                <dt>{label(line.category)}</dt>
                <dd>{formatMoney(line.amountMinor, currentSummary.data!.currency)}</dd>
              </div>
            ))}
          </dl>
          <h3>By day</h3>
          <dl className={styles.breakdown}>
            {currentSummary.data.byDay.map((line) => (
              <div key={line.dayId}>
                <dt>Day {line.dayNumber}</dt>
                <dd>{formatMoney(line.totalMinor, currentSummary.data!.currency)}</dd>
              </div>
            ))}
          </dl>
        </>
      ) : null}
      <Button
        variant="secondary"
        disabled={disabled || !trip.days.length}
        onClick={() => openEditor({ kind: "transport" })}
      >
        Add transport cost
      </Button>
    </div>
  ) : null;
  const bookingsPanel = trip ? (
    <div className={styles.stack}>
      {trip.linkedBookings.length ? (
        trip.linkedBookings.map((booking) => (
          <div key={booking.id} className={styles.booking}>
            <ButtonLink
              variant="ghost"
              href={`/bookings/${booking.bookingType === "HOTEL" ? "hotel" : "flight"}/${booking.bookingId}`}
            >
              {booking.label}
            </ButtonLink>
            <p translate="no">{booking.bookingReference ?? "No reference"}</p>
            <p>
              {label(booking.status)} · {formatDate(booking.date)}
            </p>
            <p className="dg-tnum">{formatMoney(booking.totalMinor, booking.currency)}</p>
            {!booking.dayId ? (
              <p className={styles.muted}>Outside this itinerary’s dates; not included in its budget.</p>
            ) : null}
            <Button
              variant="ghost"
              disabled={disabled}
              onClick={() => {
                setRemoveError(null);
                setRemove({
                  path: `${base}/bookings/${booking.id}`,
                  title: "Unlink this booking?",
                  body: "The booking stays active. Only its link to this itinerary is removed.",
                });
              }}
            >
              Unlink booking
            </Button>
          </div>
        ))
      ) : (
        <p>No linked bookings yet. Link a confirmed or completed flight or stay.</p>
      )}
      <Button variant="secondary" disabled={disabled} onClick={() => openEditor({ kind: "booking" })}>
        Link existing booking
      </Button>
      {trip.days.length ? (
        <>
          <h3>Flights to {cities[trip.days[0].cityId] ?? trip.days[0].cityId}</h3>
          <AirportPicker name="originAirport" label="From airport" value={origin} onChange={setOrigin} />
          <AirportPicker
            name="destinationAirport"
            label="Airport in your first city"
            value={destination}
            onChange={setDestination}
          />
          {origin && destination?.city.id === trip.days[0].cityId ? (
            <ButtonLink
              href={`/flights?${new URLSearchParams({ from: origin.iataCode, to: destination.iataCode, depart: trip.startDate, ret: trip.days[trip.days.length - 1].date, adults: "1" })}`}
            >
              Find flights
            </ButtonLink>
          ) : (
            <p className={styles.muted}>
              Choose your origin and a destination airport in the first city. Flight dates will be prefilled;
              you can change passengers and one-way/return there.
            </p>
          )}
        </>
      ) : null}
    </div>
  ) : null;
  const context = trip ? (
    <>
      <div className={styles.mobileTools}>{tools}</div>
      <Tabs
        label="Itinerary details"
        value={tab}
        onChange={(value) => setQuery("tab", value)}
        tabs={[
          { id: "budget", label: "Budget", content: budgetPanel },
          { id: "bookings", label: "Bookings", content: bookingsPanel },
        ]}
      />
    </>
  ) : undefined;
  return (
    <>
      <WorkspaceShell
        kind="Itinerary"
        title={trip?.title ?? "Your itinerary"}
        backHref="/trips"
        backLabel="My itineraries"
        saveStatus={status}
        saveErrorLabel="Couldn't save"
        savedAgo={trip && status === "saved" ? "up to date" : undefined}
        actions={tools}
        outline={outline}
        outlineLabel="Days"
        context={context}
        contextLabel="Budget & bookings"
        activePanel={panel}
        onPanelChange={(value) => setQuery("panel", value)}
        mobileActions={
          trip ? (
            <>
              <Button
                variant="primary"
                disabled={disabled || ((!currentDay || panel === "outline") && trip.days.length >= 60)}
                onClick={() =>
                  openEditor(
                    currentDay && panel !== "outline"
                      ? { kind: "activity", day: currentDay }
                      : { kind: "day" },
                  )
                }
              >
                {currentDay && panel !== "outline" ? `Add activity · Day ${currentDay.dayNumber}` : "Add day"}
              </Button>
              <Button variant="ghost" onClick={() => setQuery("panel", "context")}>
                Itinerary tools
              </Button>
            </>
          ) : undefined
        }
      >
        {content}
      </WorkspaceShell>
      <Dialog
        open={editor !== null && !discardEditor}
        onClose={() => {
          if (!busy) {
            if (editorDirty) setDiscardEditor(true);
            else closeEditor();
          }
        }}
        dismissible={!busy}
        title={editor ? editorTitle(editor) : ""}
      >
        {editor && trip ? (
          <PlannerEditor
            target={editor}
            trip={trip}
            cities={cities}
            busy={busy}
            commit={commit}
            onDirty={markEditorDirty}
          />
        ) : null}
      </Dialog>
      <ConfirmDialog
        open={discardEditor}
        onCancel={() => setDiscardEditor(false)}
        onConfirm={closeEditor}
        title="Discard unsaved changes?"
        body="Changes you haven't saved will be lost. Changes already saved, including uploaded photos, will remain."
        confirmLabel="Discard changes"
        cancelLabel="Keep editing"
      />
      <ConfirmDialog
        open={remove !== null}
        onCancel={() => setRemove(null)}
        title={remove?.title ?? "Delete?"}
        body={remove?.body}
        confirmLabel={remove?.path.includes("/bookings/") ? "Unlink booking" : "Delete"}
        error={removeError}
        onConfirm={async () => {
          if (!remove) return;
          try {
            await commit(async () => {
              await api(remove.path, { method: "DELETE" });
            });
          } catch (err) {
            setRemoveError(asError(err));
          }
        }}
      />
      <ConfirmDialog
        open={publishing}
        onCancel={() => {
          setPublishing(false);
          setPublishError(null);
        }}
        title={`Make “${trip?.title ?? "this itinerary"}” public?`}
        body="Anyone can find it in Browse itineraries, read it and copy it into their own. Linked bookings and their references stay private. You can make it private again at any time."
        confirmLabel="Make public"
        cancelLabel="Keep private"
        busyLabel="Making public…"
        error={publishError}
        onConfirm={async () => {
          try {
            await commit(async () => {
              await api(base, { method: "PATCH", body: { visibility: "PUBLIC" } });
            });
            setPublishing(false);
            setJustPublished(true);
          } catch (err) {
            setPublishError(asError(err));
          }
        }}
      />
      <Dialog open={preview} onClose={() => setPreview(false)} title="Itinerary preview" size="md">
        {trip ? (
          <div className={styles.preview}>
            <h2>{trip.title}</h2>
            <DayGroups trip={trip} cities={cities} converted={summary?.key === summaryKey ? summary.data : null} />
          </div>
        ) : null}
      </Dialog>
    </>
  );
}
