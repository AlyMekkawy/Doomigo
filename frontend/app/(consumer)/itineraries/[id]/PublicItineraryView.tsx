import Link from "next/link";
import { ItineraryDays } from "@/src/components/itinerary";
import { PageHeader } from "@/src/components/layouts";
import { Alert, Badge, Card } from "@/src/components/ui";
import { initials, type SessionUser } from "@/src/lib/auth";
import { formatDate, formatDateRange, formatMoney } from "@/src/lib/format";
import { BUDGET_LINE_LABEL, summariseBudget, type BudgetLine, type ConvertedBudget, type PublicItinerary } from "@/src/lib/itinerary";
import { CopyBlock, ItineraryHeaderActions } from "./ItineraryActions";
import styles from "./page.module.css";

// The API's budget categories, as this page names them.
const CONVERTED_LINE: Record<string, BudgetLine> = {
  FOOD: "FOOD", ACCOMMODATION: "ACCOMMODATION", LOCAL_TRANSPORT: "LOCAL_TRANSPORT", ACTIVITY: "ACTIVITIES", TRANSPORT: "TRAVEL",
};

export type PublicItineraryViewProps = {
  /** GET /itineraries/public/:id/budget-summary, or null when rates are unavailable. */
  converted: ConvertedBudget | null;
  itinerary: PublicItinerary;
  viewer: SessionUser | null;
  cityNames: Record<string, string>;
  countries: { code: string; name: string }[];
};

/** C-07 · The page body, kept free of data loading so it renders the same from any source. */
export function PublicItineraryView({ itinerary, viewer, cityNames, countries, converted }: PublicItineraryViewProps) {
  const days = [...itinerary.days].sort((a, b) => a.dayNumber - b.dayNumber);
  const first = days[0]?.date ?? itinerary.startDate;
  const last = days[days.length - 1]?.date ?? itinerary.startDate;
  const countryNames = itinerary.countryIds.map((c) => countries.find((x) => x.code === c)?.name ?? c).join(", ");
  const activityCount = days.reduce((n, d) => n + d.activities.length, 0);
  // ITN-18: every amount converted into one currency and totalled. Without rates, each currency as entered.
  const entered = summariseBudget(itinerary);
  const budget = converted
    ? {
        totals: converted.totalMinor ? [{ currency: converted.currency, amountMinor: converted.totalMinor }] : [],
        lines: converted.byCategory
          .filter((c) => c.amountMinor > 0)
          .map((c) => ({ line: CONVERTED_LINE[c.category], amounts: [{ currency: converted.currency, amountMinor: c.amountMinor }] })),
      }
    : entered;
  // Bars compare lines in the main currency only.
  const main = budget.totals[0]?.currency;
  const mainMax = Math.max(1, ...budget.lines.map((l) => l.amounts.find((a) => a.currency === main)?.amountMinor ?? 0));
  const totalText = budget.totals.length ? budget.totals.map((m) => formatMoney(m.amountMinor, m.currency)).join(" + ") : null;
  const isAuthor = viewer?.id === itinerary.author.id;

  return (
    <div className={styles.page}>
      <PageHeader
        breadcrumbs={[{ label: "Public itineraries", href: "/itineraries" }, { label: itinerary.title }]}
        title={itinerary.title}
        meta={
          <>
            By <Link href={`/authors/${itinerary.author.id}`}>{itinerary.author.name}</Link>
            {" · "}{first === last ? formatDate(first) : formatDateRange(first, last)}
            {countryNames ? ` · ${countryNames}` : ""}
          </>
        }
        actions={<ItineraryHeaderActions itineraryId={itinerary.id} signedIn={Boolean(viewer)} canSave={viewer?.role === "TRAVELER"} isAuthor={isAuthor} />}
      />

      <ul className={styles.glance} aria-label="Trip at a glance">
        <li><Badge icon="calendar">{days.length} {days.length === 1 ? "day" : "days"}</Badge></li>
        <li><Badge icon="pin">{itinerary.cityGroups.length} {itinerary.cityGroups.length === 1 ? "city" : "cities"}</Badge></li>
        <li><Badge>{activityCount} {activityCount === 1 ? "activity" : "activities"}</Badge></li>
      </ul>

      {itinerary.isHidden ? (
        <Alert tone="warning" title="This itinerary is hidden from other travelers.">It was hidden by a moderator. Only its author and admins can open it.</Alert>
      ) : null}
      {itinerary.description ? <p className={styles.description}>{itinerary.description}</p> : null}
      {itinerary.clonedFrom ? (
        <p className={styles.source}>
          Based on <Link href={`/itineraries/${itinerary.clonedFrom.itineraryId}`}>{itinerary.clonedFrom.title}</Link> by {itinerary.clonedFrom.authorName}
        </p>
      ) : null}
      {viewer ? null : <p className={styles.source}>Read it all for free. Sign in to copy it into your own itineraries and change anything you like.</p>}

      <div className={styles.layout}>
        <div className={styles.days}>
          {days.length ? (
            <ItineraryDays converted={converted} days={days} cityGroups={itinerary.cityGroups} transportCosts={itinerary.transportCosts} cityNames={cityNames} />
          ) : (
            <Card><p className={styles.muted}>The author hasn&apos;t added any days yet.</p></Card>
          )}
          {/* Staff accounts have no itineraries of their own, so there's nothing to copy into. */}
          {viewer && viewer.role !== "TRAVELER" ? null : <CopyBlock itineraryId={itinerary.id} here={`/itineraries/${itinerary.id}`} signedIn={Boolean(viewer)} isAuthor={isAuthor} total={totalText} />}
        </div>

        <aside className={styles.aside} aria-label="Trip summary">
          <Card as="section" aria-labelledby="budget-title">
            <h2 id="budget-title" className={styles.cardTitle}>Trip budget</h2>
            {budget.totals.length ? (
              <>
                <p className={styles.total}>{totalText}</p>
                <p className={styles.muted}>
                  {converted
                    ? `Planned by the author, converted to ${converted.currency} at the rates of ${formatDate(converted.rateDate)}.`
                    : "We couldn't convert these amounts just now, so each currency is listed as the author entered it."}
                </p>
                <ul className={styles.lines}>
                  {budget.lines.map((l) => {
                    const inMain = l.amounts.find((a) => a.currency === main)?.amountMinor ?? 0;
                    return (
                      <li key={l.line}>
                        <span className={styles.lineRow}>
                          <span>{BUDGET_LINE_LABEL[l.line]}</span>
                          <span className={styles.amount}>{l.amounts.map((a) => formatMoney(a.amountMinor, a.currency)).join(" + ")}</span>
                        </span>
                        <span className={styles.bar} aria-hidden="true"><span style={{ width: `${Math.round((inMain / mainMax) * 100)}%` }} /></span>
                      </li>
                    );
                  })}
                </ul>
              </>
            ) : (
              <p className={styles.muted}>No costs planned yet.</p>
            )}
          </Card>

          <Card as="section" aria-labelledby="author-title" className={styles.authorCard}>
            <h2 id="author-title" className={styles.cardTitle}>Shared by</h2>
            <div className={styles.author}>
              <span className={styles.avatar} aria-hidden="true">{initials(itinerary.author.name)}</span>
              <span>
                <Link href={`/authors/${itinerary.author.id}`} className={styles.authorName}>{itinerary.author.name}</Link>
                <span className={styles.muted}>Read their stories and other itineraries</span>
              </span>
            </div>
          </Card>
        </aside>
      </div>
    </div>
  );
}
