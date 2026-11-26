import Image from "next/image";
import { cx } from "@/src/lib/cx";
import styles from "./Wingo.module.css";

/** The 12 poses on the expression sheet. Each has ONE job — see .agents/design/08-mascot.md. */
export const WINGO_MOODS = [
  "welcoming", "happy", "thinking", "searching", "confused", "sad",
  "confirmed", "ready", "planning", "managing", "busy", "oops",
] as const;
export type WingoMood = (typeof WINGO_MOODS)[number];

export type WingoProps = {
  mood: WingoMood;
  /** Spot 120–160 · avatar 40. Full-body hero art is <WingoHero>. */
  size?: number;
  /** none: on paper/cards · circle: avatar/icon set · postcard: REQUIRED on sky bands. */
  frame?: "none" | "circle" | "postcard";
  /** Gentle idle bob. Public hero and empty states only; off with reduced motion. */
  animate?: boolean;
  /** Empty (default) when nearby text already says it all. Describe the pose only when it carries meaning. */
  alt?: string;
  priority?: boolean;
  className?: string;
};

export function Wingo({ mood, size = 160, frame = "none", animate = false, alt = "", priority, className }: WingoProps) {
  return (
    <span className={cx(styles.wrap, styles[frame], animate && styles.animate, className)} style={{ width: size, height: size, padding: frame === "postcard" ? Math.round(size * 0.06) : undefined }}>
      <Image src={`/brand/wingo/${mood}.png`} alt={alt} width={480} height={480} sizes={`${size}px`} priority={priority} className={styles.img} />
    </span>
  );
}

export type WingoHeroProps = { height?: number; alt?: string; priority?: boolean; className?: string; caption?: string };

/** Full-body Wingo for public heroes, always in a postcard on sky. */
export function WingoHero({ height = 380, alt = "Wingo the penguin waving", priority, className, caption }: WingoHeroProps) {
  const width = Math.round((height * 417) / 624);
  return (
    <figure className={cx(styles.heroCard, className)}>
      <Image src="/brand/wingo/fullbody.png" alt={alt} width={417} height={624} style={{ width, height }} priority={priority} className={styles.heroImg} />
      {caption ? <figcaption className={styles.caption}>{caption}</figcaption> : null}
    </figure>
  );
}
