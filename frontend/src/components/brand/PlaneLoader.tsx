import { cx } from "@/src/lib/cx";
import { Icon } from "@/src/components/ui/Icon";
import { Wingo } from "./Wingo";
import styles from "./PlaneLoader.module.css";

export type PlaneLoaderProps = {
  /** Say what is happening: "Confirming your payment…", "Building your PDF…". Required. */
  message: string;
  /** Wingo "busy" in the middle. Turn off inside payment steps (no mascot in checkout). */
  mascot?: boolean;
  size?: "md" | "lg";
  className?: string;
};

/** For waits over 2s or of unknown length. Never full-screen. Under 2s: <Spinner> or skeletons. */
export function PlaneLoader({ message, mascot = true, size = "lg", className }: PlaneLoaderProps) {
  return (
    <div role="status" className={cx(styles.loader, styles[size], className)}>
      <div className={styles.orbit} aria-hidden="true">
        <span className={styles.ring} />
        <span className={styles.spinner}><Icon name="plane" size={24} className={styles.plane} /></span>
        {mascot ? <Wingo mood="busy" frame="circle" size={size === "lg" ? 112 : 64} className={styles.center} /> : null}
      </div>
      <p className={styles.message}>{message}</p>
    </div>
  );
}
