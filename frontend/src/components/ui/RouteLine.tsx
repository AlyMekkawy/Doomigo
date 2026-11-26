import { cx } from "@/src/lib/cx";
import { Icon } from "./Icon";
import styles from "./RouteLine.module.css";

export type RouteLineProps = {
  /** IATA codes. */
  from: string;
  to: string;
  /** Local departure/arrival times, 24h ("08:15"). */
  departs?: string;
  arrives?: string;
  /** e.g. "4h 35m · Direct". */
  summary?: string;
  /** Solid line once the leg has been flown. */
  travelled?: boolean;
  className?: string;
};

/** The flight-path signature for a single leg. */
export function RouteLine({ from, to, departs, arrives, summary, travelled, className }: RouteLineProps) {
  return (
    <div className={cx(styles.route, className)}>
      <div className={styles.end}>
        {departs ? <span className={styles.time}>{departs}</span> : null}
        <span className={styles.code}>{from}</span>
      </div>
      <div className={styles.middle}>
        {summary ? <span className={styles.summary}>{summary}</span> : null}
        <span className={cx(styles.path, travelled && styles.travelled)} aria-hidden="true">
          <Icon name="plane" size={20} className={styles.plane} />
        </span>
      </div>
      <div className={cx(styles.end, styles.right)}>
        {arrives ? <span className={styles.time}>{arrives}</span> : null}
        <span className={styles.code}>{to}</span>
      </div>
      <span className="dg-sr-only">{`From ${from} to ${to}${summary ? `, ${summary}` : ""}`}</span>
    </div>
  );
}
