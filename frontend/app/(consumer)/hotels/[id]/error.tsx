"use client";

import { ErrorState } from "@/src/components/layouts";
import styles from "./hotel.module.css";

/** C-05 · The hotel didn't load (backend or network). Compact: no Wingo on A5 (13-shells-and-layouts). */
export default function HotelError({ retry }: { error: unknown; retry: () => void }) {
  return (
    <div className={styles.page}>
      <ErrorState onRetry={retry} title="We couldn't load this hotel" description="Something went wrong on our side. Please try again in a moment." />
    </div>
  );
}
