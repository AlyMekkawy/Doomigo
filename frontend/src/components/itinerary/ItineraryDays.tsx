import { Card } from "@/src/components/ui/Card";
import { Icon } from "@/src/components/ui/Icon";
import { formatDate, formatDateRange, formatMoney } from "@/src/lib/format";
import { summariseBudget, TRANSPORT_MODE_LABEL, type BudgetCategory, type CityGroup, type ItineraryDay, type TransportCost } from "@/src/lib/itinerary";
import styles from "./ItineraryDays.module.css";

const CATEGORY_LABEL: Record<BudgetCategory, string> = {
  ACCOMMODATION: "Accommodation", FOOD: "Food", LOCAL_TRANSPORT: "Local transport", ACTIVITY: "Activities",
};

export type ItineraryDaysProps = {
  days: ItineraryDay[];
  cityGroups: CityGroup[];
  transportCosts: TransportCost[];
  /** City id → display name; unknown ids fall back to the id. */
  cityNames: Record<string, string>;
  converted?: { currency: string; byCityGroup: { fromDay: number; totalMinor: number }[] } | null;
};

/**
 * Read-only day blocks (C-07, and the planner's preview): days grouped by city on the dashed
 * flight-path timeline (DESIGN signature 3), with the travel between consecutive cities.
 */
export function ItineraryDays({ days, cityGroups, transportCosts, cityNames, converted }: ItineraryDaysProps) {
  const name = (cityId: string) => cityNames[cityId] ?? cityId;
  const byNumber = new Map(days.map((d) => [d.dayNumber, d]));

  return (
    <div className={styles.groups}>
      {cityGroups.map((group, i) => {
        const groupDays = days.filter((d) => d.dayNumber >= group.fromDay && d.dayNumber <= group.toDay);
        const first = byNumber.get(group.fromDay);
        const last = byNumber.get(group.toDay);
        const next = cityGroups[i + 1];
        const transfers = next ? transportCosts.filter((t) => t.fromCityId === group.cityId && t.toCityId === next.cityId) : [];
        const headingId = `city-${i}`;
        // The same maths as the page total, so a city's figure always adds up to it.
        // One converted figure when rates are available (ITN-18), else each currency as entered.
        const subtotal = converted?.byCityGroup.find((g) => g.fromDay === group.fromDay)?.totalMinor;
        const cityTotal = converted
          ? subtotal ? [{ currency: converted.currency, amountMinor: subtotal }] : []
          : summariseBudget({ days: groupDays, transportCosts: [] }).totals;
        return (
          <section key={`${group.cityId}-${group.fromDay}`} aria-labelledby={headingId} className={styles.group}>
            <div className={styles.groupHead}>
              <h2 id={headingId}>{name(group.cityId)}</h2>
              <p>
                {first && last ? (first === last ? formatDate(first.date) : formatDateRange(first.date, last.date)) : null}
                {" · "}{group.dayCount} {group.dayCount === 1 ? "day" : "days"}
                {cityTotal.length ? <> · <span className={styles.cityTotal}>{cityTotal.map((m) => formatMoney(m.amountMinor, m.currency)).join(" + ")}</span> planned</> : null}
              </p>
            </div>

            <ol className={styles.timeline}>
              {groupDays.map((day) => (
                <li key={day.id}>
                  <Card as="article" aria-labelledby={`day-${day.dayNumber}`}>
                    <h3 id={`day-${day.dayNumber}`} className={styles.dayTitle}>
                      Day {day.dayNumber} <span>· {formatDate(day.date)}</span>
                    </h3>
                    {day.activities.length ? (
                      <ul className={styles.activities}>
                        {day.activities.map((a) => (
                          <li key={a.id}>
                            <span className={styles.time}>{a.startTime ?? ""}</span>
                            <span className={styles.what}>
                              <span className={styles.title}>{a.title}</span>
                              {a.description ? <span className={styles.desc}>{a.description}</span> : null}
                            </span>
                            <span className={styles.cost}>{a.cost ? formatMoney(a.cost.amountMinor, a.cost.currency) : null}</span>
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <p className={styles.empty}>Nothing planned for this day yet.</p>
                    )}
                    {day.budgetEntries.length ? (
                      <p className={styles.budgeted}>
                        <span className={styles.budgetedLabel}>Budgeted</span>
                        {day.budgetEntries.map((e) => (
                          <span key={e.id} className={styles.budgetItem}>
                            {CATEGORY_LABEL[e.category]}{e.description ? ` (${e.description})` : ""} <span className={styles.cost}>{formatMoney(e.amountMinor, e.currency)}</span>
                          </span>
                        ))}
                      </p>
                    ) : null}
                    {day.notes ? <p className={styles.notes}>{day.notes}</p> : null}
                  </Card>
                </li>
              ))}
            </ol>

            {transfers.map((t) => (
              <div key={t.id} className={styles.transfer}>
                <div className={styles.route} aria-hidden="true">
                  <span className={styles.place}>{name(t.fromCityId)}</span>
                  <span className={styles.path}><Icon name="plane" size={20} className={styles.plane} /></span>
                  <span className={styles.place}>{name(t.toCityId)}</span>
                </div>
                <p className={styles.transferMeta}>
                  <span className="dg-sr-only">From {name(t.fromCityId)} to {name(t.toCityId)}. </span>
                  <span>{[t.mode ? TRANSPORT_MODE_LABEL[t.mode] : null, t.description].filter(Boolean).join(" · ") || "Travel"}</span>
                  <span className={styles.transferCost}>{formatMoney(t.amountMinor, t.currency)}</span>
                </p>
              </div>
            ))}
          </section>
        );
      })}
    </div>
  );
}
