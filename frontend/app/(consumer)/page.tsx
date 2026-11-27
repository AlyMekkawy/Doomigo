import type { Metadata } from "next";
import { Fragment } from "react";
import { Badge, ButtonLink, Icon, RouteLine, TicketCard } from "@/src/components/ui";
import styles from "./home.module.css";

export const metadata: Metadata = {
  title: "Doomigo | Your next trip, coming together",
  description: "Find flights and hotels, plan day-by-day itineraries and budgets, and explore travel stories with Doomigo.",
};

// Illustrative only (labelled "Sample plan" on the page): shows what an itinerary looks like before sign-up.
// The flight leaves on the evening of Day 2, so Cairo gets 1 hotel night and Luxor 2.
const sampleTrip: { city: string; stay: string; days: { day: number; items: [time: string, what: string][] }[] }[] = [
  { city: "Cairo", stay: "Hotel in Garden City · 1 night", days: [
    { day: 1, items: [["09:00", "Egyptian Museum"], ["19:30", "Dinner by the Nile in Zamalek"]] },
    { day: 2, items: [["08:00", "Pyramids of Giza"], ["16:00", "Khan el-Khalili bazaar"]] },
  ] },
  { city: "Luxor", stay: "Hotel on the East Bank · 2 nights", days: [
    { day: 3, items: [["06:00", "Hot-air balloon over the West Bank"], ["10:30", "Valley of the Kings"]] },
    { day: 4, items: [["09:00", "Karnak Temple"]] },
  ] },
];

export default function Home() {
  return (
    <div className={styles.content}>
      <section aria-labelledby="planning-title" className={styles.planning}>
        <div className={styles.sectionHeading}>
          <h2 id="planning-title">A little structure.<br />Room to wander.</h2>
          <p>Group your days by city, keep a budget in view, link your bookings, and export the whole plan as a PDF.</p>
          <ButtonLink href="/register" variant="secondary">Start your own plan</ButtonLink>
        </div>

        <article aria-labelledby="trip-title" className={styles.trip}>
          <header className={styles.tripHead}>
            <h3 id="trip-title">Cairo &amp; Luxor <span>· 4 days</span></h3>
            <Badge>Sample plan</Badge>
          </header>
          {sampleTrip.map((stop, i) => (
            <Fragment key={stop.city}>
              {i > 0 ? (
                <TicketCard className={styles.flight} stub={<><span className={styles.stubLabel}>Linked</span><span className={styles.stubValue}>Seat 14A</span></>}>
                  <RouteLine from="CAI" to="LXR" summary="Day 2 · 18:45 · 1h 05m · Direct" />
                </TicketCard>
              ) : null}
              <div className={styles.city}>
                <h4>{stop.city}</h4>
                <p className={styles.stay}><Icon name="hotel" size={16} />{stop.stay}</p>
                <ol className={styles.days}>
                  {stop.days.map((d) => (
                    <li key={d.day}>
                      <span className={styles.dayLabel}>Day {d.day}</span>
                      <ul>{d.items.map(([time, what]) => <li key={time}><time>{time}</time>{what}</li>)}</ul>
                    </li>
                  ))}
                </ol>
              </div>
            </Fragment>
          ))}
          <footer className={styles.budget}><span>Total: flight, 3 hotel nights and activities</span><strong>EGP 18,400</strong></footer>
        </article>
      </section>
    </div>
  );
}
