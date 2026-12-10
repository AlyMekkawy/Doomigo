"use client";

import { useRouter } from "next/navigation";
import { Fragment, useCallback, useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { EmptyState } from "@/src/components/brand";
import { ErrorState, LoadingState } from "@/src/components/layouts";
import { TransactionShell } from "@/src/components/shells";
import { ButtonLink, Icon, RouteName, routeText, Tabs, useAirports, useToast, type Airport, type IconName } from "@/src/components/ui";
import {
  aisleAfter, initials, nextWithoutSeat, partySeats, seatExists, seatLabel, seated, seatOf, seatSide,
  type Direction, type SeatsView,
} from "@/src/features/seat-selection/domain/seat-map";
import { api, ApiError } from "@/src/lib/api";
import { formatDate, formatLocalTime, formatMoney, formatTime } from "@/src/lib/format";
import { HoldTimer, useHoldRemaining } from "../../../[type]/[bookingId]/review/HoldTimer";
import { ageOn } from "../../passengers/booking";
import { CABIN_LABEL, plural, type FlightBooking } from "../../../[type]/[bookingId]/review/review";
import styles from "./SeatStep.module.css";

const STEPS = ["Passengers", "Seats", "Review", "Payment"];
const CURRENT = 1;
// A confirmed booking comes here from its details page: there is nothing to pay, so no checkout steps.
const CHANGE_STEPS = ["Change seats"];
// Your party's seats, in passenger order (02-color: scarf tints carry midnight text at ≥5:1).
const TINTS = [styles.tint0, styles.tint1, styles.tint2];

type Loaded = { booking: FlightBooking; view: SeatsView };

const viewerZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

/** A state that replaces the step inside the checkout shell. No mascot here (08-mascot). */
function StateScreen({ icon, title, description, href, action }: { icon: IconName; title: string; description: string; href: string; action: string }) {
  // The step (and its timer) just vanished: move focus to the new content so it's read out.
  useEffect(() => {
    document.getElementById("main")?.focus({ preventScroll: true });
  }, []);
  return (
    <TransactionShell steps={STEPS} current={CURRENT}>
      <EmptyState compact icon={icon} headingLevel={1} title={title} description={description} actions={<ButtonLink href={href} variant="primary">{action}</ButtonLink>} />
    </TransactionShell>
  );
}

const NotFound = () => <StateScreen icon="search" title="We can't find that booking" description="Check the link, or look for it in your bookings." href="/bookings" action="My bookings" />;
const Expired = () => (
  <StateScreen icon="hourglass" title="This hold has ended" description="Your seats are no longer held, and you haven't paid for this booking. Search again to start over." href="/flights" action="Search flights" />
);

/** T-02 · Choose seats (FLT-28). `bookingId` is null for a malformed URL. */
export function SeatStep({ bookingId }: { bookingId: string | null }) {
  if (!bookingId) return <NotFound />;
  return <LoadedSeats key={bookingId} bookingId={bookingId} />;
}

function LoadedSeats({ bookingId }: { bookingId: string }) {
  const router = useRouter();
  const [data, setData] = useState<Loaded | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [version, setVersion] = useState(0);
  // As on review: a reload asked for during a load is skipped, so the 5s hold re-check can't cancel itself forever.
  const loading = useRef(false);
  const reload = useCallback(() => {
    if (!loading.current) setVersion((v) => v + 1);
  }, []);

  useEffect(() => {
    let live = true;
    loading.current = true;
    Promise.all([api<FlightBooking>(`/flight-bookings/${bookingId}`), api<SeatsView>(`/flight-bookings/${bookingId}/seats`)])
      .finally(() => {
        if (live) loading.current = false;
      })
      .then(([booking, view]) => {
        if (!live) return;
        setData({ booking, view });
        setError(null);
      })
      .catch((err: unknown) => {
        if (!live) return;
        const failure = err instanceof ApiError ? err : new ApiError(0, "UNKNOWN_ERROR", "Something went wrong.");
        if (failure.code === "UNAUTHENTICATED") return router.replace(`/sign-in?next=${encodeURIComponent(`/book/flight/${bookingId}/seats`)}`);
        if (failure.code !== "SESSION_EXPIRED") setError(failure);
      });
    return () => {
      live = false;
    };
  }, [bookingId, version, router]);

  if (error?.status === 404) return <NotFound />;
  // A failed re-check keeps what's already on screen; only a first load shows the error.
  if (!data) {
    return (
      <TransactionShell steps={STEPS} current={CURRENT} wide>
        {error ? (
          <ErrorState
            title="We couldn't load your seats"
            description={error.code === "NETWORK_ERROR" ? error.message : "Please try again in a moment."}
            onRetry={() => {
              setError(null);
              reload();
            }}
          />
        ) : (
          <LoadingState label="Loading the seat map" />
        )}
      </TransactionShell>
    );
  }

  const { status, holdExpiresAt } = data.booking;
  if (status === "EXPIRED") return <Expired />;
  // FLT-28: a confirmed booking changes seats until each flight departs; it has no hold to count down.
  const paid = status === "CONFIRMED";
  if (!paid && (status !== "PENDING_PAYMENT" || !holdExpiresAt)) {
    const cancelled = status === "CANCELLED";
    return (
      <StateScreen
        icon={cancelled ? "close" : status === "PENDING_PAYMENT" ? "error" : "success"}
        title={cancelled ? "This booking was cancelled" : status === "PENDING_PAYMENT" ? "This booking can't continue here" : "This booking is already paid"}
        description={
          cancelled
            ? "There are no seats to choose. Open the booking for the details."
            : status === "PENDING_PAYMENT"
              ? "We can't tell how long it's held, so it can't go on to payment. Nothing has been charged."
              : "Open the booking for your reference and details."
        }
        href={`/bookings/flight/${bookingId}`}
        action="View booking"
      />
    );
  }

  return (
    <SeatPicker
      bookingId={bookingId}
      booking={data.booking}
      view={data.view}
      holdExpiresAt={paid ? null : holdExpiresAt}
      onView={(view) => setData((d) => (d ? { ...d, view } : d))}
      onRecheck={reload}
    />
  );
}

type PickerProps = {
  bookingId: string;
  booking: FlightBooking;
  view: SeatsView;
  /** Null for a confirmed booking: no hold, no checkout steps after this one. */
  holdExpiresAt: string | null;
  onView: (view: SeatsView) => void;
  onRecheck: () => void;
};

/** Its own component so the hold's countdown hook only runs while there is a hold. */
function HeldTimer({ holdExpiresAt, onRecheck }: { holdExpiresAt: string; onRecheck: () => void }) {
  return <HoldTimer compact remaining={useHoldRemaining(holdExpiresAt, onRecheck)} what="seats" className={styles.hold} />;
}

function SeatPicker({ bookingId, booking, view, holdExpiresAt, onView, onRecheck }: PickerProps) {
  const router = useRouter();
  const { toast } = useToast();
  const airports = useAirports();
  const people = seated(view);
  const [direction, setDirection] = useState<Direction>(view.segments[0]?.direction ?? "OUTBOUND");
  const [who, setWho] = useState<string | null>(() => people.find((p) => !seatOf(p, direction))?.id ?? people[0]?.id ?? null);
  const [saving, setSaving] = useState<string | null>(null);
  const [holdEnded, setHoldEnded] = useState(false);
  const [said, setSaid] = useState("");

  if (holdEnded) return <Expired />;

  const roundTrip = view.segments.length === 2;
  const tint = (passengerId: string) => TINTS[Math.max(0, people.findIndex((p) => p.id === passengerId)) % TINTS.length];
  const segmentOf = (d: Direction) => booking.segments.find((s) => s.direction === d);
  const route = (d: Direction) => {
    const s = segmentOf(d);
    return s ? <RouteName from={s.flight.originAirportId} to={s.flight.destinationAirportId} /> : d === "OUTBOUND" ? "Outbound" : "Return";
  };

  async function refreshSeats() {
    try {
      onView(await api<SeatsView>(`/flight-bookings/${bookingId}/seats`));
    } catch {
      onRecheck();
    }
  }

  async function choose(seat: string, passengerId: string, d: Direction, undo = false) {
    if (saving) return;
    const person = people.find((p) => p.id === passengerId);
    const name = person?.fullName ?? "Passenger";
    const before = person ? seatOf(person, d) : null;
    setSaving(seat);
    setSaid("");
    try {
      const next = await api<SeatsView>(`/flight-bookings/${bookingId}/seat`, { method: "PATCH", body: { passengerId, direction: d, seat } });
      onView(next);
      if (undo) return setSaid(`${name} is back in seat ${seat}.`);
      // A move is easy to make by accident (pick a party seat, then a free one), so it's said out loud and can be undone.
      if (before) {
        toast({ title: `${name} moved to ${seat}`, description: `Seat ${before} is free again.`, action: { label: "Undo", onAction: () => void choose(before, passengerId, d, true) }, duration: 8000 });
        return;
      }
      const after = nextWithoutSeat(next, d, passengerId);
      if (after) setWho(after);
      setSaid(`${name} is in seat ${seat}.${after ? ` Next: ${next.passengers.find((p) => p.id === after)?.fullName}.` : ""}`);
    } catch (caught) {
      const err = caught instanceof ApiError ? caught : new ApiError(0, "UNKNOWN_ERROR", "Something went wrong.");
      const retry = { label: "Retry", onAction: () => void choose(seat, passengerId, d, undo) };
      switch (err.code) {
        case "SEAT_TAKEN":
          await refreshSeats();
          toast({ tone: "warning", title: `Seat ${seat} was just taken`, description: "The map is up to date. Pick another seat." });
          break;
        case "HOLD_EXPIRED":
          setHoldEnded(true);
          break;
        case "CONFLICT":
          toast({ tone: "danger", title: "We couldn't save that seat", description: "The booking was busy for a moment. Nothing changed.", action: retry });
          break;
        case "FLIGHT_NOT_BOOKABLE":
          toast({ tone: "danger", title: "Seats can't be changed on this flight", description: `It has departed or is no longer scheduled.${holdExpiresAt ? " Continue to review to see your booking." : ""}` });
          break;
        case "INVALID_STATE_TRANSITION":
        case "NOT_FOUND":
          onRecheck(); // the booking changed: show what it is now
          break;
        case "EMAIL_NOT_VERIFIED":
          toast({ tone: "warning", title: "Verify your email to choose seats", description: holdExpiresAt ? "Your seats stay held until the timer ends. Seats are optional; you can also continue without them." : "Your booking and current seats are unchanged." });
          break;
        case "UNAUTHENTICATED":
          router.replace(`/sign-in?next=${encodeURIComponent(`/book/flight/${bookingId}/seats`)}`);
          break;
        case "SESSION_EXPIRED":
          break; // api() is already sending the traveler to sign in
        case "VALIDATION_FAILED":
          await refreshSeats();
          toast({ tone: "danger", title: `Seat ${seat} can't be chosen`, description: "The map is up to date. Pick another seat." });
          break;
        default:
          toast({ tone: "danger", title: "We couldn't save that seat", description: "Check your connection. Your other seats are unchanged.", action: retry });
      }
    } finally {
      setSaving(null);
    }
  }

  const need = people.length * view.segments.length;
  const have = people.reduce((n, p) => n + p.seats.length, 0);
  const infants = view.passengers.length - people.length;
  const total = formatMoney(booking.price.totalMinor, booking.price.currency);
  const details = `/bookings/flight/${bookingId}`;
  // Children's ages on the first departure. The seats view has no birth dates; the booking lists the same passengers in the same order.
  const firstDeparture = booking.segments[0]?.flight.departure.local.slice(0, 10);
  const ageOf = (id: string) => {
    const i = view.passengers.findIndex((p) => p.id === id);
    const b = booking.passengers[i];
    return b && firstDeparture && b.fullName === view.passengers[i].fullName ? ageOn(b.dateOfBirth.slice(0, 10), firstDeparture) : undefined;
  };

  const panel = (d: Direction) => {
    const segment = view.segments.find((s) => s.direction === d);
    if (!segment) return null;
    return (
      <SeatMap
        segment={segment}
        flightLine={flightLine(segmentOf(d), airports)}
        view={view}
        who={who}
        saving={saving}
        tint={tint}
        onChoose={(seat) => who && void choose(seat, who, d)}
        onPickPassenger={setWho}
      >
        <Passengers view={view} direction={d} who={who} onPick={setWho} tint={tint} ageOf={ageOf} />
      </SeatMap>
    );
  };

  return (
    <TransactionShell
      steps={holdExpiresAt ? STEPS : CHANGE_STEPS}
      current={holdExpiresAt ? CURRENT : 0}
      wide
      guardExit={Boolean(holdExpiresAt)}
      exitMessage={holdExpiresAt ? `Leaving doesn't release your seats. They stay held until ${formatTime(holdExpiresAt, viewerZone())}, and you can finish from My bookings.` : undefined}
    >
      <div className={styles.page}>
        <div className={styles.head}>
          <div className={styles.titles}>
            <h1 className={styles.title}>Choose your seats</h1>
            <p className={styles.lead}>
              {holdExpiresAt
                ? "Seats are free and optional. You can skip this step and change seats later, until each flight departs."
                : "Seats are free. Each pick is saved at once, and you can change it until the flight departs."}
            </p>
          </div>
        </div>

        {roundTrip ? (
          <Tabs
            label="Flight"
            value={direction}
            onChange={(id) => {
              const d = id as Direction;
              setDirection(d);
              // On the other flight, start with whoever still needs a seat there.
              setWho((current) => people.find((p) => !seatOf(p, d))?.id ?? current);
            }}
            className={styles.tabs}
            tabs={view.segments.map((s) => ({
              id: s.direction,
              label: (
                <span className={styles.tabLabel}>
                  <span>{route(s.direction)}</span>
                  <span className={styles.tabWhen}>{tabWhen(segmentOf(s.direction))}</span>
                </span>
              ),
              content: panel(s.direction),
            }))}
          />
        ) : (
          panel(direction)
        )}

        <p role="status" className="dg-sr-only">{said}</p>

        <div className={styles.bar}>
          {holdExpiresAt ? (
            <>
              {/* The booking stays held: My bookings offers "Continue to payment", so going back loses nothing. */}
              <ButtonLink href="/bookings" variant="ghost" iconStart="chevronLeft" className={styles.back} aria-label="Back to My bookings">
                <span className={styles.more}>My bookings</span>
              </ButtonLink>
              <HeldTimer holdExpiresAt={holdExpiresAt} onRecheck={onRecheck} />
            </>
          ) : null}
          <p className={styles.progress}>
            <strong>{have} of {need} seats<span className={styles.more}> chosen</span>{roundTrip ? " · both flights" : ""}</strong>
            <span className={styles.more}>. {have < need ? (holdExpiresAt ? "You can continue without them." : "Seats are optional.") : "Everyone has a seat."}</span>
          </p>
          {holdExpiresAt ? (
            <span className={styles.total}>
              <span>
                Total<span className={styles.more}> · {plural(people.length, "traveller")}{infants ? `, ${plural(infants, "infant")}` : ""}</span>
              </span>
              <strong>{total}</strong>
            </span>
          ) : null}
          {holdExpiresAt ? (
            <ButtonLink href={`/book/flight/${bookingId}/review`} variant="primary" className={styles.next}>
              Continue<span className={styles.more}> to review</span>
            </ButtonLink>
          ) : (
            <ButtonLink href={details} variant="primary" className={styles.next}>
              Done<span className={styles.more}>, back to booking</span>
            </ButtonLink>
          )}
        </div>
      </div>
    </TransactionShell>
  );
}

/** "Tue 3 Mar · 09:10" in the departure airport's time (GEN-06). */
function tabWhen(segment: FlightBooking["segments"][number] | undefined): string {
  if (!segment) return "";
  const { departure } = segment.flight;
  return `${formatDate(departure.local)} · ${formatLocalTime(departure.local)}`;
}

/** "EgyptAir MS 799 · Tue 3 Mar 2026 · 🇪🇬 Cairo International Airport (CAI) → 🇫🇷 Charles de Gaulle Airport (CDG) · 09:10 → 13:55 (local times)". */
function flightLine(segment: FlightBooking["segments"][number] | undefined, airports: Map<string, Airport> | null): string {
  if (!segment) return "";
  const { flight } = segment;
  return `${flight.airline.name} ${flight.flightNumber} · ${formatDate(flight.departure.local)} · ${routeText(airports, flight.originAirportId, flight.destinationAirportId)} · ${formatLocalTime(flight.departure.local)} → ${formatLocalTime(flight.arrival.local)} (local times)`;
}

type PassengersProps = { view: SeatsView; direction: Direction; who: string | null; onPick: (id: string) => void; tint: (id: string) => string; ageOf: (id: string) => number | undefined };

/** "Choosing for": one chip per passenger, right above the map so the person being seated stays in view. */
function Passengers({ view, direction, who, onPick, tint, ageOf }: PassengersProps) {
  const type = (p: SeatsView["passengers"][number]) => {
    const age = ageOf(p.id);
    return p.passengerType === "CHILD" && age !== undefined ? `Child, ${age}` : p.passengerType === "CHILD" ? "Child" : "Adult";
  };
  return (
    <div role="group" aria-labelledby="who-title" className={styles.people}>
      <h3 id="who-title" className={styles.whoTitle}>Choosing for</h3>
      <div className={styles.chips}>
        {view.passengers.map((p) =>
          p.passengerType === "INFANT" ? (
            <div key={p.id} className={`${styles.person} ${styles.lap}`}>
              <span className={styles.dot} aria-hidden="true">{initials(p.fullName)}</span>
              <span className={styles.personText}>
                <span className={styles.personName}>{p.fullName}</span>
                <span className={styles.personType}>Infant · on a lap, no seat</span>
              </span>
            </div>
          ) : (
            <button key={p.id} type="button" className={styles.person} aria-pressed={who === p.id} onClick={() => onPick(p.id)}>
              <span className={`${styles.dot} ${tint(p.id)}`} aria-hidden="true">{initials(p.fullName)}</span>
              <span className={styles.personText}>
                <span className={styles.personName}>{p.fullName}</span>
                <span className={styles.personType}>
                  {type(p)} · {seatOf(p, direction) ? <span className={styles.personSeat}>{seatOf(p, direction)}</span> : "no seat yet"}
                </span>
              </span>
            </button>
          ),
        )}
      </div>
    </div>
  );
}

type MapProps = {
  segment: SeatsView["segments"][number];
  flightLine: string;
  view: SeatsView;
  who: string | null;
  saving: string | null;
  tint: (id: string) => string;
  onChoose: (seat: string) => void;
  onPickPassenger: (id: string) => void;
  children: ReactNode;
};

/**
 * The cabin seen from above, nose on the left: one line per seat letter, one column per row number,
 * the aisle (with the row numbers) between the two halves. A grid with one Tab stop: arrow keys move
 * along a row (←/→) and across letters (↑/↓); Home/End jump to the first/last row.
 */
function SeatMap({ segment, flightLine, view, who, saving, tint, onChoose, onPickPassenger, children }: MapProps) {
  const { cabin, direction } = segment;
  const letters = cabin.seatLetters;
  const owners = partySeats(view, direction);
  const taken = new Set(segment.takenSeats);
  const mine = who ? view.passengers.find((p) => p.id === who) : undefined;
  const mySeat = mine ? seatOf(mine, direction) : null;
  const rows = Array.from({ length: cabin.rowCount }, (_, i) => i + 1);
  const firstFree = (() => {
    for (const r of rows) for (let li = 0; li < letters.length; li++) if (seatExists(cabin, r, li) && !taken.has(`${r}${letters[li]}`)) return `${r}${letters[li]}`;
    return `1${letters[0]}`;
  })();
  const [active, setActive] = useState<string | null>(null);
  const current = active ?? mySeat ?? firstFree;
  const grid = useRef<HTMLDivElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  // Long cabins don't fit even on desktop: say there are later rows, and offer a way there without a sideways wheel.
  const [later, setLater] = useState(false);
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const measure = () => setLater(el.scrollLeft + el.clientWidth < el.scrollWidth - 1);
    measure();
    const resize = new ResizeObserver(measure);
    resize.observe(el);
    el.addEventListener("scroll", measure, { passive: true });
    return () => {
      resize.disconnect();
      el.removeEventListener("scroll", measure);
    };
  }, []);
  const partyInitials = seated(view)[0] ? initials(seated(view)[0].fullName) : null;
  const cabinName = `${CABIN_LABEL[cabin.cabinClass] ?? "Cabin"} · ${plural(cabin.capacity, "seat")}`;

  const move = (to: string) => {
    setActive(to);
    const seat = grid.current?.querySelector<HTMLButtonElement>(`[data-seat="${to}"]`);
    // "nearest" honours the page's scroll padding, so the seat never lands under the sticky bar (2.4.11).
    seat?.focus({ preventScroll: true });
    seat?.scrollIntoView({ block: "nearest", inline: "nearest" });
  };

  function onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    const m = /^(\d+)([A-Z])$/.exec(current);
    if (!m) return;
    let row = Number(m[1]);
    let li = letters.indexOf(m[2]);
    const step = (dr: number, dl: number) => {
      const r = row + dr;
      const l = li + dl;
      if (l < 0 || l >= letters.length || !seatExists(cabin, r, l)) return false;
      row = r;
      li = l;
      return true;
    };
    if (e.key === "ArrowRight") step(1, 0);
    else if (e.key === "ArrowLeft") step(-1, 0);
    else if (e.key === "ArrowDown") step(0, 1);
    else if (e.key === "ArrowUp") step(0, -1);
    else if (e.key === "Home") row = 1;
    else if (e.key === "End") while (seatExists(cabin, row + 1, li)) row += 1;
    else return;
    e.preventDefault();
    move(`${row}${letters[li]}`);
  }

  return (
    <section aria-labelledby="map-title" className={styles.mapCard}>
      <div className={styles.mapHead}>
        <div className={styles.mapTitles}>
          <h2 id="map-title" className={styles.h2}>{cabinName}</h2>
          <span className={styles.flightLine}>{flightLine}</span>
        </div>
        <ul aria-label="Legend" className={styles.legend}>
          <li><span className={`${styles.swatch} ${styles.free}`} aria-hidden="true" />Free</li>
          <li><span className={`${styles.swatch} ${styles.taken}`} aria-hidden="true"><Icon name="close" size={16} /></span>Taken</li>
          <li><span className={`${styles.swatch} ${styles.party} ${TINTS[0]}`} aria-hidden="true">{partyInitials}</span>Your party</li>
        </ul>
      </div>
      {children}
      {/* The map scrolls sideways inside its card (09: tables and maps scroll, pages don't). */}
      <div className={`${styles.scrollWrap} ${later ? styles.hasLater : ""}`}>
      <button
        type="button"
        className={styles.later}
        onClick={() => scroller.current?.scrollBy({ left: scroller.current.clientWidth * 0.8, behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" })}
      >
        Later rows <Icon name="chevronRight" size={16} />
      </button>
      <div ref={scroller} className={styles.scroll}>
        <div className={styles.plane}>
          <div className={styles.nose} aria-hidden="true"><span>Front</span></div>
          <div ref={grid} role="grid" aria-label={`Seat map, ${cabinName}. Arrow keys move between seats.`} className={styles.cabin} onKeyDown={onKeyDown}>
            {[...letters].map((letter, li) => (
              <Fragment key={letter}>
                <div role="row" className={styles.line}>
                  <span className={styles.letter} aria-hidden="true">{letter}</span>
                  {rows.map((row) => {
                    const seat = `${row}${letter}`;
                    if (!seatExists(cabin, row, li)) return <span key={seat} className={styles.gap} aria-hidden="true" />;
                    const owner = owners.get(seat);
                    const isTaken = !owner && taken.has(seat);
                    const isMine = owner?.id === who;
                    const label = seatLabel(seat, seatSide(letters, li), owner?.fullName ?? null, isTaken);
                    return (
                      <span key={seat} role="gridcell">
                        <button
                          type="button"
                          data-seat={seat}
                          tabIndex={seat === current ? 0 : -1}
                          // A party seat picks its passenger rather than toggling, so the label says that (no aria-pressed).
                          aria-label={owner && !isMine ? `${label}. Select to choose for ${owner.fullName}` : label}
                          // Taken seats stay focusable so arrow keys and screen readers still reach and name them.
                          aria-disabled={isTaken || undefined}
                          aria-busy={saving === seat || undefined}
                          className={[styles.seat, isTaken && styles.taken, owner && styles.party, owner && tint(owner.id), isMine && styles.mine, saving === seat && styles.saving].filter(Boolean).join(" ")}
                          onFocus={() => setActive(seat)}
                          onClick={() => {
                            if (isTaken || saving) return;
                            if (owner) return onPickPassenger(owner.id); // a party seat selects its passenger
                            onChoose(seat);
                          }}
                        >
                          {isTaken ? <Icon name="close" size={16} /> : owner ? initials(owner.fullName) : null}
                        </button>
                      </span>
                    );
                  })}
                </div>
                {li === aisleAfter(letters) ? (
                  <div className={styles.aisle} aria-hidden="true">
                    {rows.map((row) => <span key={row}>{row}</span>)}
                  </div>
                ) : null}
              </Fragment>
            ))}
          </div>
          <div className={styles.tail} aria-hidden="true" />
        </div>
      </div>
      </div>
      <p className={styles.hint}>
        {who ? "Pick a passenger, then a free seat. A new seat for someone already seated moves them, and you can undo it. " : "Every passenger is on a lap, so there are no seats to choose. "}
        {letters[0]} and {letters[letters.length - 1]} are window seats; {letters[aisleAfter(letters)]} and {letters[aisleAfter(letters) + 1]} are on the aisle.
      </p>
    </section>
  );
}
