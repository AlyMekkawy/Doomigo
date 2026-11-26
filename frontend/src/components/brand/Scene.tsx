import Image from "next/image";
import { cx } from "@/src/lib/cx";
import { Icon } from "@/src/components/ui/Icon";
import { Wingo, type WingoMood } from "./Wingo";
import styles from "./Scene.module.css";

/** Scenes used by EmptyState / StatusState. "paymentDeclined" deliberately has no mascot. */
export const SCENE_MOODS = {
  noTrips: "planning", noResults: "searching", wishlist: "thinking", notFound: "confused",
  offline: "oops", serverError: "oops", booked: "confirmed", saved: "happy", checkedIn: "ready",
  emptyQueue: "managing", working: "busy", goodbye: "sad", welcome: "welcoming",
} as const satisfies Record<string, WingoMood>;
export type SceneName = keyof typeof SCENE_MOODS | "paymentDeclined";

/** Spot illustration: pose on paper with a strip of the landscape. 4:3. */
export function Scene({ scene, width = 320, className }: { scene: SceneName; width?: number; className?: string }) {
  return (
    <div className={cx(styles.scene, className)} style={{ width, height: Math.round(width * 0.75) }} aria-hidden="true">
      <Image src="/brand/landscape.jpg" alt="" width={2880} height={1040} sizes={`${width}px`} className={styles.strip} />
      {scene === "paymentDeclined" ? (
        <span className={styles.card}>
          <Icon name="card" size={32} />
          <span className={styles.x}><Icon name="close" size={16} /></span>
        </span>
      ) : (
        <Wingo mood={SCENE_MOODS[scene]} size={Math.round(width * 0.56)} className={styles.wingo} />
      )}
    </div>
  );
}
