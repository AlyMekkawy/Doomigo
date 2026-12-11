import Image from "next/image";
import Link from "next/link";
import { Fragment, type ReactNode } from "react";
import { Button, ButtonLink } from "@/src/components/ui";
import { formatDate, formatMoney } from "@/src/lib/format";
import {
  addDays,
  hotelHref,
  label,
  transportBoundary,
  type Transport,
  type Trip,
  type EditorTarget,
} from "./planner-model";
import styles from "./Planner.module.css";
import { ActionsMenu } from "./ActionsMenu";

/** Shared day-group content; omit editing callbacks for the public itinerary/preview. */
export function DayGroups({
  trip,
  cities,
  edit,
  remove,
  beforeDay,
  converted,
}: {
  trip: Omit<Trip, "linkedBookings"> & { linkedBookings?: Trip["linkedBookings"] };
  /** ITN-18: the converted budget; without it each currency is shown as entered. */
  converted?: { currency: string; byCityGroup: { fromDay: number; totalMinor: number }[] } | null;
  cities: Record<string, string>;
  edit?: (target: EditorTarget) => void;
  remove?: (path: string, title: string, body: string) => void;
  beforeDay?: (id: string) => ReactNode;
}) {
  const transportItem = (cost: Transport) => (
    <div key={cost.id} className={styles.transport}>
      <p>
        {label(cost.mode ?? "OTHER")} · {cities[cost.fromCityId] ?? cost.fromCityId} →{" "}
        {cities[cost.toCityId] ?? cost.toCityId}
      </p>
      {cost.description ? <p className={styles.prose}>{cost.description}</p> : null}
      <p className="dg-tnum">{formatMoney(cost.amountMinor, cost.currency)}</p>
      {edit ? (
        <ActionsMenu
          label={
            "Options for transport from " +
            (cities[cost.fromCityId] ?? cost.fromCityId) +
            " to " +
            (cities[cost.toCityId] ?? cost.toCityId)
          }
          items={[
            { label: "Edit transport", onSelect: () => edit({ kind: "transport", transport: cost }) },
            {
              label: "Delete transport",
              onSelect: () =>
                remove?.(
                  "/transport-costs/" + cost.id,
                  "Delete transport cost?",
                  "This transport entry will be removed from your budget.",
                ),
            },
          ]}
        />
      ) : null}
    </div>
  );
  const unassigned = trip.transportCosts.filter((cost) => transportBoundary(trip, cost) === null);
  return (
    <div className={styles.groups}>
      {trip.cityGroups.map((group) => {
        const days = trip.days.filter(
          (day) => day.dayNumber >= group.fromDay && day.dayNumber <= group.toDay,
        );
        const hotels = edit
          ? (trip.linkedBookings ?? []).filter(
              (link) => link.bookingType === "HOTEL" && days.some((day) => day.id === link.dayId),
            )
          : [];
        return (
          <Fragment key={group.fromDay}>
            <section
              className={styles.group}
              key={`${group.cityId}:${group.fromDay}`}
              aria-label={`${cities[group.cityId] ?? group.cityId}, days ${group.fromDay} to ${group.toDay}`}
            >
              <header className={styles.groupHeader}>
                <h2>{cities[group.cityId] ?? group.cityId}</h2>
                <p>
                  {group.dayCount} {group.dayCount === 1 ? "day" : "days"} ·{" "}
                  {formatDate(addDays(trip.startDate, group.fromDay - 1))} to{" "}
                  {formatDate(addDays(trip.startDate, group.toDay - 1))}
                </p>
                <p className="dg-tnum">
                  {(converted
                    ? [{ currency: converted.currency, amountMinor: converted.byCityGroup.find((g) => g.fromDay === group.fromDay)?.totalMinor ?? 0 }]
                    : group.budgetSubtotals)
                    .map((money) => formatMoney(money.amountMinor, money.currency))
                    .join(" · ") || "No planned costs yet"}
                </p>
                {hotels.map((booking) => (
                  <Link
                    className={styles.booking}
                    key={booking.id}
                    href={`/bookings/hotel/${booking.bookingId}`}
                  >
                    {booking.label} · {formatMoney(booking.totalMinor, booking.currency)}
                  </Link>
                ))}
                {edit && !hotels.length ? (
                  <ButtonLink
                    href={hotelHref({ ...trip, linkedBookings: trip.linkedBookings ?? [] }, group)}
                    variant="ghost"
                  >
                    Find hotels · these dates
                  </ButtonLink>
                ) : null}
              </header>
              {days.map((day) => (
                <section
                  id={`day-${day.id}`}
                  key={day.id}
                  className={styles.day}
                  tabIndex={-1}
                  aria-labelledby={`day-title-${day.id}`}
                >
                  <div className={styles.row}>
                    <h3 id={`day-title-${day.id}`}>
                      Day {day.dayNumber} <span>{formatDate(day.date)}</span>
                    </h3>
                    {beforeDay?.(day.id)}
                    {edit ? (
                      <ActionsMenu
                        label={"Options for day " + day.dayNumber}
                        items={[
                          { label: "Edit day", onSelect: () => edit({ kind: "day", day }) },
                          {
                            label: "Delete day",
                            onSelect: () =>
                              remove?.(
                                "/itineraries/" + trip.id + "/days/" + day.id,
                                "Delete day " + day.dayNumber + "?",
                                "Its activities, images and budget entries will be deleted. Later days move forward by one date.",
                              ),
                          },
                        ]}
                      />
                    ) : null}
                  </div>

                  {day.notes ? <p className={styles.prose}>{day.notes}</p> : null}
                  {!day.activities.length ? (
                    <p className={styles.muted}>Leave room for something good, or add your first activity.</p>
                  ) : null}
                  <ol className={styles.activities}>
                    {day.activities.map((activity) => (
                      <li key={activity.id} className={styles.activity}>
                        <div className={styles.row}>
                          <div>
                            <span className={styles.time}>{activity.startTime ?? "Any time"}</span>
                            <h4>{activity.title}</h4>
                          </div>
                          {activity.cost ? (
                            <span className="dg-tnum">
                              {formatMoney(activity.cost.amountMinor, activity.cost.currency)}
                            </span>
                          ) : null}
                          {edit ? (
                            <ActionsMenu
                              label={"Options for " + activity.title + " on day " + day.dayNumber}
                              items={[
                                {
                                  label: "Edit activity",
                                  onSelect: () => edit({ kind: "activity", day, activity }),
                                },
                                {
                                  label: "Delete activity",
                                  onSelect: () =>
                                    remove?.(
                                      "/activities/" + activity.id,
                                      "Delete " + activity.title + "?",
                                      "This activity, its cost and its photos will be removed.",
                                    ),
                                },
                              ]}
                            />
                          ) : null}
                        </div>
                        {activity.description ? <p className={styles.prose}>{activity.description}</p> : null}
                        {activity.images.length ? (
                          <div className={styles.images}>
                            {activity.images.map((image) => (
                              <a href={image.url} key={image.id} target="_blank" rel="noreferrer">
                                <Image
                                  src={image.url}
                                  alt={`${activity.title}, trip photo`}
                                  width={120}
                                  height={88}
                                  unoptimized
                                />
                              </a>
                            ))}
                          </div>
                        ) : null}
                      </li>
                    ))}
                  </ol>
                  <ul className={styles.entries}>
                    {day.budgetEntries.map((entry) => (
                      <li key={entry.id}>
                        <span>
                          {entry.description || label(entry.category)} ·{" "}
                          <span className="dg-tnum">{formatMoney(entry.amountMinor, entry.currency)}</span>
                        </span>
                        {edit ? (
                          <ActionsMenu
                            label={
                              "Options for " +
                              (entry.description || label(entry.category)) +
                              " expense on day " +
                              day.dayNumber
                            }
                            items={[
                              {
                                label: "Edit expense",
                                onSelect: () => edit({ kind: "budget", day, budget: entry }),
                              },
                              {
                                label: "Delete expense",
                                onSelect: () =>
                                  remove?.(
                                    "/budgets/" + entry.id,
                                    "Delete this expense?",
                                    "This amount will be removed from your budget.",
                                  ),
                              },
                            ]}
                          />
                        ) : null}
                      </li>
                    ))}
                  </ul>
                  {edit ? (
                    <div className={styles.actions}>
                      <Button
                        variant="secondary"
                        iconStart="plus"
                        onClick={() => edit({ kind: "activity", day })}
                      >
                        Add activity
                      </Button>
                      <Button variant="ghost" onClick={() => edit({ kind: "budget", day })}>
                        Add expense
                      </Button>
                    </div>
                  ) : null}
                </section>
              ))}
            </section>
            {trip.transportCosts
              .filter((cost) => transportBoundary(trip, cost) === group.fromDay)
              .map(transportItem)}
          </Fragment>
        );
      })}
      {unassigned.length ? (
        <section aria-label="Other transport costs">
          <h2>Other transport costs</h2>
          <p className={styles.muted}>
            These entries are not assigned to a journey between consecutive city groups. Edit their cities and
            day, or remove them.
          </p>
          {unassigned.map(transportItem)}
        </section>
      ) : null}
    </div>
  );
}
