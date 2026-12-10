"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { EmptyState } from "@/src/components/brand";
import { ErrorState, LoadingState, StepLayout } from "@/src/components/layouts";
import { TransactionShell, TransactionSummary } from "@/src/components/shells";
import { Alert, Button, ButtonLink, Card, Checkbox, Icon, RouteName, routeText, useAirports, type IconName } from "@/src/components/ui";
import type { Airport } from "@/src/components/ui";
import { api, ApiError } from "@/src/lib/api";
import { formatDate, formatLocalTime, formatMoney, formatTime } from "@/src/lib/format";
import { HoldTimer, useHoldRemaining } from "./HoldTimer";
import {
  CABIN_LABEL, cancellationLines, DIRECTION_LABEL, guestsLabel, plural, priceLineLabel, roomTypeLabel, TYPE_LABEL,
  type BookingType, type FlightBooking, type FlightPolicies, type HotelBooking, type HotelPolicies, type Review,
} from "./review";
import styles from "./ReviewStep.module.css";

export type Target = { type: BookingType; bookingId: string };

const STEPS = { flight: ["Passengers", "Seats", "Review", "Payment"], hotel: ["Rooms", "Review", "Payment"] };
const REVIEW_INDEX = { flight: 2, hotel: 1 };
const FORM_ID = "review-form";
const ACCEPT_ID = "accept-policies";
const ACCEPT_ERROR = "Tick the box to accept the policies before paying.";
const NOTICE_ID = "review-notice";

const viewerZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

/**
 * The booking and its policies, in parallel. Both answer 404 with the same NOT_FOUND code, so which
 * request failed tells them apart: a found booking whose policies 404 (e.g. an older reservation
 * whose hotel was removed) is POLICIES_UNAVAILABLE, not a missing booking.
 */
async function loadReview({ type, bookingId }: Target): Promise<Review> {
  const [booking, policies] = await Promise.allSettled([
    api<FlightBooking | HotelBooking>(`/${type}-bookings/${bookingId}`),
    api<FlightPolicies | HotelPolicies>(`/bookings/${type}/${bookingId}/policies`),
  ]);
  if (booking.status === "rejected") throw booking.reason;
  if (policies.status === "rejected") {
    const err = policies.reason;
    if (err instanceof ApiError && err.status === 404) throw new ApiError(404, "POLICIES_UNAVAILABLE", "The policies can't be found.");
    throw err;
  }
  return { type, booking: booking.value, policies: policies.value } as Review;
}

/** A state that replaces the review inside the checkout shell. No mascot here (08-mascot). */
function StateScreen({ type, icon, title, description, href, action }: { type: BookingType; icon: IconName; title: string; description: string; href: string; action: string }) {
  return (
    <TransactionShell steps={STEPS[type]} current={REVIEW_INDEX[type]}>
      <EmptyState compact icon={icon} headingLevel={1} title={title} description={description} actions={<ButtonLink href={href} variant="primary">{action}</ButtonLink>} />
    </TransactionShell>
  );
}

function NotFound({ type }: { type: BookingType }) {
  return <StateScreen type={type} icon="search" title="We can't find that booking" description="Check the link, or look for it in your bookings." href="/bookings" action="My bookings" />;
}

function Expired({ type }: { type: BookingType }) {
  const flight = type === "flight";
  // The form (and its timer) just vanished: move focus to the new content so it's read out.
  useEffect(() => {
    document.getElementById("main")?.focus();
  }, []);
  return (
    <StateScreen
      type={type}
      icon="hourglass"
      title="This hold has ended"
      description={`Your ${flight ? "seats" : "rooms"} are no longer held, and you haven't paid for this booking. Search again to start over.`}
      href={flight ? "/flights" : "/hotels"}
      action={flight ? "Search flights" : "Search hotels"}
    />
  );
}

/** T-03 · Review and policies (FLT-21, HTL-16, PAY-02). `target` is null for a malformed URL; `type` is still the URL's. */
export function ReviewStep({ target, type }: { target: Target | null; type: BookingType }) {
  if (!target) return <NotFound type={type} />;
  return <LoadedReview key={`${target.type}/${target.bookingId}`} type={target.type} bookingId={target.bookingId} />;
}

function LoadedReview({ type, bookingId }: Target) {
  const router = useRouter();
  const [review, setReview] = useState<Review | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [version, setVersion] = useState(0);
  // A new load would cancel the one in flight; on a slow network the hold re-check (every 5s) would
  // then cancel itself forever. So a reload asked for during a load is skipped.
  const loading = useRef(false);
  const reload = useCallback(() => {
    if (!loading.current) setVersion((v) => v + 1);
  }, []);

  useEffect(() => {
    let live = true;
    loading.current = true;
    loadReview({ type, bookingId })
      .finally(() => {
        if (live) loading.current = false;
      })
      .then((result) => {
        if (!live) return;
        setReview(result);
        setError(null);
      })
      .catch((err: unknown) => {
        if (!live) return;
        const failure = err instanceof ApiError ? err : new ApiError(0, "UNKNOWN_ERROR", "Something went wrong.");
        if (failure.code === "UNAUTHENTICATED") return router.replace(`/sign-in?next=${encodeURIComponent(`/book/${type}/${bookingId}/review`)}`);
        if (failure.code !== "SESSION_EXPIRED") setError(failure);
      });
    return () => {
      live = false;
    };
  }, [type, bookingId, version, router]);

  if (error?.code === "POLICIES_UNAVAILABLE") {
    return (
      <StateScreen
        type={type}
        icon="error"
        title="This booking can't be finished"
        description={`Its ${type === "flight" ? "airline" : "hotel"} is no longer available, so its policies can't be shown and it can't be paid. Nothing has been charged, and the hold ends on its own.`}
        href={type === "flight" ? "/flights" : "/hotels"}
        action={type === "flight" ? "Search flights" : "Search hotels"}
      />
    );
  }
  if (error?.status === 404) return <NotFound type={type} />;
  // A failed re-check keeps what's already on screen; only a first load shows the error.
  if (!review) {
    return (
      <TransactionShell steps={STEPS[type]} current={REVIEW_INDEX[type]}>
        {error ? (
          <ErrorState
            title="We couldn't load your booking"
            description={error.code === "NETWORK_ERROR" ? error.message : "Please try again in a moment."}
            onRetry={() => {
              setError(null);
              reload();
            }}
          />
        ) : (
          <LoadingState label="Loading your booking" />
        )}
      </TransactionShell>
    );
  }

  const { status } = review.booking;
  if (status === "EXPIRED") return <Expired type={type} />;
  if (status === "PENDING_PAYMENT" && !review.booking.holdExpiresAt) {
    // Unpaid, but with no deadline (older data): never call it paid, and don't take payment blind.
    return (
      <StateScreen
        type={type}
        icon="error"
        title="This booking can't be paid here"
        description="We can't tell how long it's held, so we won't take payment for it. Nothing has been charged."
        href={`/bookings/${type}/${bookingId}`}
        action="View booking"
      />
    );
  }
  if (status !== "PENDING_PAYMENT" || !review.booking.holdExpiresAt) {
    const cancelled = status === "CANCELLED";
    return (
      <StateScreen
        type={type}
        icon={cancelled ? "close" : "success"}
        title={cancelled ? "This booking was cancelled" : "This booking is already paid"}
        description={cancelled ? "There's nothing to pay. Open the booking for the details." : "There's nothing more to pay. Open the booking for your reference and details."}
        href={`/bookings/${type}/${bookingId}`}
        action="View booking"
      />
    );
  }

  return <ReviewForm review={review} bookingId={bookingId} holdExpiresAt={review.booking.holdExpiresAt} onRecheck={reload} />;
}

function ReviewForm({ review, bookingId, holdExpiresAt, onRecheck }: { review: Review; bookingId: string; holdExpiresAt: string; onRecheck: () => void }) {
  const router = useRouter();
  const { type, policies, booking } = review;
  const what = type === "flight" ? "seats" : "rooms";
  const remaining = useHoldRemaining(holdExpiresAt, onRecheck);
  const airports = useAirports();

  const [ticked, setTicked] = useState(false);
  const [acceptError, setAcceptError] = useState(false);
  const [notice, setNotice] = useState<{ tone: "danger" | "warning"; title: string; body?: string; verify?: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const [holdEnded, setHoldEnded] = useState(false);
  const submitting = useRef(false);

  useEffect(() => {
    if (notice) document.getElementById(NOTICE_ID)?.focus();
  }, [notice]);

  if (holdEnded) return <Expired type={type} />;

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting.current) return;
    setNotice(null);
    if (!policies.accepted && !ticked) {
      // One error: go straight to the checkbox, whose message is linked to it (09: the summary is for two or more).
      setAcceptError(true);
      requestAnimationFrame(() => document.getElementById(ACCEPT_ID)?.focus());
      return;
    }
    submitting.current = true;
    setBusy(true);
    const payment = `/pay/${type}/${bookingId}`;
    if (policies.accepted) return router.push(payment);
    let leaving = false;
    try {
      await api(`/bookings/${type}/${bookingId}/accept-policies`, { body: { accepted: true } });
      router.push(payment);
      leaving = true; // stay busy until payment replaces this page
    } catch (caught) {
      // Anything unexpected gets the generic notice below instead of leaving the button stuck.
      const err = caught instanceof ApiError ? caught : new ApiError(0, "UNKNOWN_ERROR", "Something went wrong.");
      switch (err.code) {
        case "HOLD_EXPIRED":
          setHoldEnded(true);
          break;
        case "INVALID_STATE_TRANSITION":
        case "NOT_FOUND":
          onRecheck(); // the booking changed: show what it is now
          break;
        case "UNAUTHENTICATED":
          router.replace(`/sign-in?next=${encodeURIComponent(`/book/${type}/${bookingId}/review`)}`);
          break;
        case "SESSION_EXPIRED":
          break; // api() is already sending the traveler to sign in
        case "EMAIL_NOT_VERIFIED":
          setNotice({ tone: "warning", title: "Verify your email to continue.", body: `Your ${what} stay held until the timer ends.`, verify: true });
          break;
        default:
          setNotice({ tone: "danger", title: "We couldn't save your acceptance.", body: "Nothing has been charged. Check your connection and press Continue to payment again." });
      }
    } finally {
      if (!leaving) {
        submitting.current = false;
        setBusy(false);
      }
    }
  }

  const money = (minor: number) => formatMoney(minor, booking.price.currency);
  const total = money(booking.price.totalMinor);
  const summary = summaryOf(review, money, airports);
  const until = formatTime(holdExpiresAt, viewerZone());
  const actionProps = { type: "submit" as const, variant: "primary" as const, loading: busy, loadingLabel: "Continuing…" };
  // Flights go back to seats. Hotels have no Back: the hotel page would offer the same rooms, which this
  // hold now blocks (HTL-18), and the API can't release a hold. The guidance says so instead.
  const back = review.type === "flight" ? `/book/flight/${bookingId}/seats` : undefined;
  const guidance =
    review.type === "flight"
      ? "Check the details and read the policies. You won't be charged on this page."
      : `Check the details and read the policies. You won't be charged on this page. These rooms stay held until ${until}; to choose different rooms, let this hold end.`;

  return (
    <TransactionShell
      steps={STEPS[type]}
      current={REVIEW_INDEX[type]}
      summary={<TransactionSummary title={summary.title} meta={summary.meta} lines={summary.lines} total={total} />}
      summaryLine={`${summary.title} · ${summary.meta}`}
      mobileTotal={total}
      // Shorter here: at 320px the full label pushes the total onto two lines.
      mobileAction={<Button {...actionProps} form={FORM_ID}>Continue</Button>}
      status={<HoldTimer remaining={remaining} what={what} />}
      backHref={back}
      guardExit
      exitMessage={`Leaving doesn't release your ${what}. They stay held until ${until}, and you'll need this page's link to finish booking.`}
    >
      <StepLayout
        id={FORM_ID}
        title="Review your booking"
        guidance={guidance}
        backHref={back}
        primaryAction={<Button {...actionProps}>Continue to payment</Button>}
        onSubmit={onSubmit}
      >
        {review.type === "flight" ? (
          <>
            <FlightDetails booking={review.booking} total={total} />
            <FlightPolicyBlock
              policies={review.policies}
              roundTrip={review.booking.segments.length === 2}
              outboundAirlineId={review.booking.segments[0].flight.airline.id}
              money={money}
            />
          </>
        ) : (
          <>
            <StayDetails booking={review.booking} policies={review.policies} money={money} total={total} />
            <HotelPolicyBlock policies={review.policies} money={money} />
          </>
        )}

        <div className={styles.accept}>
          <Checkbox
            id={ACCEPT_ID}
            checked={policies.accepted || ticked}
            disabled={policies.accepted}
            onChange={(e) => {
              setTicked(e.target.checked);
              setNotice(null);
            }}
            aria-invalid={acceptError && !ticked ? true : undefined}
            aria-describedby={acceptError && !ticked ? `${ACCEPT_ID}-error` : undefined}
            label={
              type === "flight"
                ? "I've read and accept the cancellation and baggage policies"
                : "I've read and accept the cancellation policy and the check-in and check-out times"
            }
          />
          {policies.policyAcceptedAt ? (
            <p className={styles.note}>
              Accepted on {formatDate(policies.policyAcceptedAt, viewerZone())} at {formatTime(policies.policyAcceptedAt, viewerZone())}.
            </p>
          ) : null}
          {acceptError && !ticked ? (
            <p id={`${ACCEPT_ID}-error`} className={styles.error}>
              <Icon name="error" size={16} />
              {ACCEPT_ERROR}
            </p>
          ) : null}
          {/* A fixed deadline beside the decision: the live countdown sits in the shell's status. */}
          <p className={styles.note}>
            Your {what} are held until <strong className="dg-tnum">{until}</strong> your time.
          </p>
          {/* Beside the decision and the button, and focused when it appears: that's where the traveler is looking. */}
          {notice ? (
            <div id={NOTICE_ID} tabIndex={-1} className={styles.notice}>
              <Alert tone={notice.tone} title={notice.title} action={notice.verify ? <Link href="/verify-email">Verify email</Link> : undefined}>
                {notice.body}
              </Alert>
            </div>
          ) : null}
        </div>
      </StepLayout>
    </TransactionShell>
  );
}

function summaryOf(review: Review, money: (minor: number) => string, airports: Map<string, Airport> | null) {
  if (review.type === "flight") {
    const { segments, passengers, price } = review.booking;
    const roundTrip = segments.length === 2;
    const [{ flight }] = segments;
    return {
      title: roundTrip ? `${routeText(airports, flight.originAirportId, flight.destinationAirportId)}, return` : routeText(airports, flight.originAirportId, flight.destinationAirportId),
      meta: `${formatDate(flight.departure.local)} · ${plural(passengers.length, "passenger")}`,
      lines: price.lines.map((line) => ({ label: priceLineLabel(line, roundTrip), value: money(line.totalMinor) })),
    };
  }
  const { hotel, rooms, nightCount, checkInDate } = review.booking;
  return {
    title: hotel.name ?? "Your stay",
    meta: `${formatDate(checkInDate)} · ${plural(nightCount, "night")}`,
    lines: rooms.map((room) => ({ label: `Room ${room.roomNumber} · ${plural(nightCount, "night")}`, value: money(room.subtotalMinor) })),
  };
}

type Row = { label: string; value: ReactNode };

/** A read-only block. Not the shared ReviewSection: a held booking has nothing to "Edit". */
function Block({ title, children }: { title: string; children: ReactNode }) {
  return (
    <Card as="section" className={styles.block}>
      <h2>{title}</h2>
      {children}
    </Card>
  );
}

function Rows({ rows }: { rows: Row[] }) {
  return (
    <dl className={styles.rows}>
      {rows.map((row) => (
        <div key={row.label}>
          <dt>{row.label}</dt>
          <dd>{row.value}</dd>
        </div>
      ))}
    </dl>
  );
}

function TotalRow({ total }: { total: string }) {
  return (
    <p className={styles.total}>
      <span>Total</span>
      <strong className="dg-tnum">{total}</strong>
    </p>
  );
}

function FlightDetails({ booking, total }: { booking: FlightBooking; total: string }) {
  const roundTrip = booking.segments.length === 2;
  const time = ({ local }: { local: string }, airport: string) => `${formatDate(local)}, ${formatLocalTime(local)} (${airport} time)`;
  return (
    <>
      <Block title={roundTrip ? "Your flights" : "Your flight"}>
        {booking.segments.map(({ direction, flight, cabin }) => (
          <div key={direction} className={styles.part}>
            <h3>
              {roundTrip ? `${DIRECTION_LABEL[direction]}: ` : ""}
              <RouteName from={flight.originAirportId} to={flight.destinationAirportId} />
            </h3>
            <Rows
              rows={[
                { label: "Flight", value: <><span className="dg-mono">{flight.flightNumber}</span> · {flight.airline.name}</> },
                { label: "Departs", value: time(flight.departure, flight.originAirportId) },
                { label: "Arrives", value: time(flight.arrival, flight.destinationAirportId) },
                { label: "Cabin", value: CABIN_LABEL[cabin.cabinClass] ?? "Cabin" },
              ]}
            />
          </div>
        ))}
      </Block>
      <Block title="Passengers">
        {booking.passengers.map((passenger, i) => (
          <div key={i} className={styles.part}>
            <h3>{passenger.fullName}</h3>
            <Rows
              rows={[
                { label: "Ticket", value: TYPE_LABEL[passenger.passengerType] },
                { label: "Date of birth", value: formatDate(passenger.dateOfBirth) },
                { label: "Passport or ID", value: <span className="dg-mono">{passenger.documentNumber}</span> },
                {
                  label: "Extra bags",
                  value: passenger.extraBags.length
                    ? passenger.extraBags
                        .map((b) => `${plural(b.count, "bag")} of ${b.weightKgPerBag} kg${roundTrip ? ` (${DIRECTION_LABEL[b.direction].toLowerCase()})` : ""}`)
                        .join(", ")
                    : "None",
                },
              ]}
            />
          </div>
        ))}
        <TotalRow total={total} />
      </Block>
    </>
  );
}

function StayDetails({ booking, policies, money, total }: { booking: HotelBooking; policies: HotelPolicies; money: (minor: number) => string; total: string }) {
  return (
    <>
      <Block title="Your stay">
        <Rows
          rows={[
            { label: "Hotel", value: booking.hotel.name ?? "Name unavailable" },
            { label: "Check-in", value: `${formatDate(booking.checkInDate)}, from ${policies.hotel.checkInTime}` },
            { label: "Check-out", value: `${formatDate(booking.checkOutDate)}, by ${policies.hotel.checkOutTime}` },
            { label: "Length", value: plural(booking.nightCount, "night") },
          ]}
        />
      </Block>
      <Block title="Rooms and guests">
        {booking.rooms.map((room) => (
          <div key={room.roomId} className={styles.part}>
            <h3>Room {room.roomNumber} · {roomTypeLabel(room.roomType)}</h3>
            <Rows
              rows={[
                { label: "Guests", value: guestsLabel(room.adults, room.childAges) },
                { label: "Price per night", value: money(room.pricePerNightMinor) },
                { label: `For ${plural(booking.nightCount, "night")}`, value: money(room.subtotalMinor) },
              ]}
            />
          </div>
        ))}
        <TotalRow total={total} />
      </Block>
    </>
  );
}

function Lines({ lines }: { lines: string[] }) {
  // Static lists whose lines can repeat (two tiers, two airlines with one name): key by position.
  return <ul className={styles.list}>{lines.map((line, i) => <li key={i}>{line}</li>)}</ul>;
}

function FlightPolicyBlock({ policies, roundTrip, outboundAirlineId, money }: { policies: FlightPolicies; roundTrip: boolean; outboundAirlineId: string; money: (minor: number) => string }) {
  // Only the outbound airline's tiers ever apply (a round trip is cancelled as a whole); showing a
  // second airline's table would promise refunds that never happen.
  const governing = policies.airlines.find((a) => a.airlineId === outboundAirlineId) ?? policies.airlines[0];
  return (
    <>
      <Block title="Cancellation policy">
        {roundTrip ? <p>A round trip is cancelled as a whole, using the outbound airline&apos;s policy.</p> : null}
        <p>You can&apos;t cancel after the {roundTrip ? "outbound flight" : "flight"} departs.</p>
        {governing ? (
          <div className={styles.part}>
            <h3>{governing.airlineName}</h3>
            <Lines
              lines={cancellationLines(
                governing.cancellation.refundable,
                governing.cancellation.tiers.map((t) => ({ days: t.daysBeforeDeparture, refundPercent: t.refundPercent, flatFeeMinor: t.flatFeeMinor ?? 0 })),
                "departure",
                money,
              )}
            />
          </div>
        ) : null}
      </Block>
      <Block title="Baggage policy">
        <div className={styles.part}>
          <h3>Free baggage, per passenger</h3>
          <Lines
            lines={policies.freeBaggage.map((bag) => {
              const flight = `${roundTrip ? `${DIRECTION_LABEL[bag.direction]} ` : ""}${bag.flightNumber}`;
              if (bag.freeBagCount === null || bag.maxWeightKgPerBag === null) return `${flight}: the allowance isn't available right now.`;
              return bag.freeBagCount === 0 ? `${flight}: no free bags.` : `${flight}: ${plural(bag.freeBagCount, "free bag")}, up to ${bag.maxWeightKgPerBag} kg each.`;
            })}
          />
        </div>
        <div className={styles.part}>
          <h3>Extra bags</h3>
          <Lines
            lines={policies.airlines.map(({ airlineName, baggage }) =>
              baggage.extraBagPriceMinor === null || baggage.maxExtraBagsPerPassenger === 0
                ? `${airlineName}: no extra bags.`
                : `${airlineName}: up to ${baggage.maxExtraBagsPerPassenger} per passenger, ${money(baggage.extraBagPriceMinor)} each.`,
            )}
          />
        </div>
      </Block>
    </>
  );
}

function HotelPolicyBlock({ policies, money }: { policies: HotelPolicies; money: (minor: number) => string }) {
  const { cancellation, checkInTime, checkOutTime, houseRules } = policies.hotel;
  return (
    <>
      <Block title="Cancellation policy">
        <p>You can cancel only before the check-in date, and only the whole reservation.</p>
        <Lines
          lines={cancellationLines(
            cancellation.refundable,
            cancellation.tiers.map((t) => ({ days: t.daysBeforeCheckIn, refundPercent: t.refundPercent, flatFeeMinor: t.flatFeeMinor ?? 0 })),
            "check-in",
            money,
          )}
        />
      </Block>
      <Block title="Check-in and check-out">
        <Rows
          rows={[
            { label: "Check-in from", value: checkInTime },
            { label: "Check-out by", value: checkOutTime },
          ]}
        />
        {houseRules ? (
          <div className={styles.part}>
            <h3>House rules</h3>
            <p className={styles.rules}>{houseRules}</p>
          </div>
        ) : null}
      </Block>
    </>
  );
}
