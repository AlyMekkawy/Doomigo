"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import Image from "next/image";
import { useRouter } from "next/navigation";
import { cx } from "@/src/lib/cx";
import { Wingo, type WingoMood } from "./Wingo";
import styles from "./ScenicTransition.module.css";

/**
 * Scenic page transition (sky band + Wingo postcard crossing the screen).
 * USE ONLY when switching between top-level PUBLIC sections (Flights → Hotels → Itineraries → Stories).
 * Everything else uses the standard 220ms content cross-fade. Skipped entirely under reduced motion.
 */
type Phase = "idle" | "cover" | "hold" | "reveal";
type Options = { mood?: WingoMood; caption?: string };
type Api = { navigate: (href: string, opts?: Options) => void };

const Ctx = createContext<Api | null>(null);
const DURATION = 1100;

export function ScenicTransitionProvider({ children }: { children: ReactNode }) {
  const router = useRouter();
  const [phase, setPhase] = useState<Phase>("idle");
  const [opts, setOpts] = useState<Options>({});
  const timers = useRef<number[]>([]);

  useEffect(() => () => timers.current.forEach((t) => window.clearTimeout(t)), []);

  const navigate = useCallback((href: string, o: Options = {}) => {
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reduce || phase !== "idle") { router.push(href); return; }
    setOpts(o);
    setPhase("cover");
    const at = (ms: number, fn: () => void) => timers.current.push(window.setTimeout(fn, ms));
    at(DURATION * 0.4, () => { router.push(href); setPhase("hold"); });
    at(DURATION * 0.65, () => setPhase("reveal"));
    at(DURATION * 1.05, () => setPhase("idle"));
  }, [phase, router]);

  const api = useMemo(() => ({ navigate }), [navigate]);

  return (
    <Ctx.Provider value={api}>
      {children}
      <div className={cx(styles.overlay, styles[phase])} aria-hidden="true">
        <div className={styles.sky}>
          <Image src="/brand/landscape.jpg" alt="" width={2880} height={1040} sizes="100vw" className={styles.scape} />
        </div>
        <div className={styles.traveller}>
          <Wingo mood={opts.mood ?? "ready"} frame="postcard" size={220} animate />
          {opts.caption ? <p className={styles.caption}>{opts.caption}</p> : null}
        </div>
      </div>
      <p className="dg-sr-only" aria-live="polite">{phase === "hold" && opts.caption ? opts.caption : ""}</p>
    </Ctx.Provider>
  );
}

/** const { navigate } = useScenicNavigation(); navigate("/hotels", { mood: "searching", caption: "Finding you a bed…" }) */
export function useScenicNavigation(): Api {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error("useScenicNavigation must be used inside <ScenicTransitionProvider>");
  return ctx;
}
