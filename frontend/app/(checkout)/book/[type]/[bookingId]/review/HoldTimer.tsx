"use client";

import { useEffect, useRef, useState } from "react";
import { Icon } from "@/src/components/ui";
import { formatCountdown } from "./review";
import styles from "./ReviewStep.module.css";

const RECHECK_MS = 5_000;

/**
 * Time left on the hold, ticking each second. Once it reaches zero, `onElapsed` asks the server
 * what really happened, and asks again every few seconds while the booking still shows as held
 * (this device's clock may run ahead). The page never declares the hold expired by itself.
 */
export function useHoldRemaining(holdExpiresAt: string, onElapsed: () => void): number {
  const [now, setNow] = useState(() => Date.now());
  const callback = useRef(onElapsed);
  const lastAsked = useRef(0);
  useEffect(() => {
    callback.current = onElapsed;
  });

  useEffect(() => {
    const deadline = new Date(holdExpiresAt).getTime();
    const tick = () => {
      const time = Date.now();
      setNow(time);
      if (time >= deadline && time - lastAsked.current >= RECHECK_MS) {
        lastAsked.current = time;
        callback.current();
      }
    };
    tick();
    const interval = window.setInterval(tick, 1000);
    return () => window.clearInterval(interval);
  }, [holdExpiresAt]);

  return new Date(holdExpiresAt).getTime() - now;
}

/** The shell's hold status (rail on desktop, above the content on phones). */
export function HoldTimer({ remaining, what }: { remaining: number; what: "seats" | "rooms" }) {
  // Screen readers hear only these two moments, not every second.
  const announcement = remaining <= 0 ? "" : remaining <= 60_000 ? "Less than 1 minute left to pay." : remaining <= 300_000 ? "Less than 5 minutes left to pay." : "";
  return (
    <div className={styles.timer}>
      <Icon name="hourglass" size={20} />
      <p role="timer">
        {remaining > 0 ? (
          <>
            We&apos;re holding your {what} for <strong className="dg-tnum">{formatCountdown(remaining)}</strong>. Complete payment to keep them.
          </>
        ) : (
          "Checking whether your hold has ended…"
        )}
      </p>
      <span className="dg-sr-only" aria-live="polite">{announcement}</span>
    </div>
  );
}
