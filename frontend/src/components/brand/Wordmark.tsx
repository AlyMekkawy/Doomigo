import Image from "next/image";
import Link from "next/link";
import { cx } from "@/src/lib/cx";
import styles from "./Wordmark.module.css";

/** The Doomigo logo. An image asset — never retype, recolour or stretch it. On sky it sits in a paper tag. */
export function Wordmark({ height = 32, onSky = false, href = "/", className }: { height?: number; onSky?: boolean; href?: string | null; className?: string }) {
  const width = Math.round((height * 400) / 120);
  const img = <Image src="/brand/wordmark.png" alt="Doomigo" width={400} height={120} style={{ width, height }} priority />;
  const cls = cx(styles.mark, onSky && styles.onSky, className);
  return href ? <Link href={href} className={cls} aria-label="Doomigo home">{img}</Link> : <span className={cls}>{img}</span>;
}
