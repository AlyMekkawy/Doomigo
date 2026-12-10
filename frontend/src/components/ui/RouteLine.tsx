"use client";

import { cx } from "@/src/lib/cx";
import { AirportName, airportText, useAirports } from "./AirportName";
import { Icon } from "./Icon";
import styles from "./RouteLine.module.css";

export type RouteLineProps = {
  /** IATA codes; shown as airport names (code in small type) once loaded. */
  from: string;
  to: string;
  /** Local departure/arrival times, 24h ("08:15"). */
  departs?: string;
  arrives?: string;
  /** Days after departure that it lands, by local dates: shows "+1" so 00:44 isn't read as the same day. */
  arrivesDaysLater?: number;
  /** e.g. "4h 35m · Direct". */
  summary?: string;
  /** Solid line once the leg has been flown. */
  travelled?: boolean;
  className?: string;
};

/** The flight-path signature for a single leg. */
export function RouteLine({ from, to, departs, arrives, arrivesDaysLater = 0, summary, travelled, className }: RouteLineProps) {
  const airports = useAirports();
  const later = arrivesDaysLater > 0 ? `, arriving ${arrivesDaysLater === 1 ? "the next day" : `${arrivesDaysLater} days later`}` : "";
  return (
    <div className={cx(styles.route, className)}>
      <div className={styles.end}>
        {departs ? <span className={styles.time}>{departs}</span> : null}
        <span className={styles.place}><AirportName code={from} /></span>
      </div>
      <div className={styles.middle}>
        {summary ? <span className={styles.summary}>{summary}</span> : null}
        <span className={cx(styles.path, travelled && styles.travelled)} aria-hidden="true">
          <Icon name="plane" size={20} className={styles.plane} />
        </span>
      </div>
      <div className={cx(styles.end, styles.right)}>
        {arrives ? <span className={styles.time}>{arrives}{later ? <sup className={styles.later} aria-hidden="true">+{arrivesDaysLater}</sup> : null}</span> : null}
        <span className={styles.place}><AirportName code={to} /></span>
      </div>
      <span className="dg-sr-only">{`From ${airportText(airports, from)} to ${airportText(airports, to)}${summary ? `, ${summary}` : ""}${later}`}</span>
    </div>
  );
}
