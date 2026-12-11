"use client";

import { useEffect, useState } from "react";
import { api } from "@/src/lib/api";
import { flagEmoji } from "@/src/lib/flag";
import type { Airport } from "./AirportPicker";
import styles from "./AirportName.module.css";

// Flights, bookings and reports carry only IATA codes; the reference list is small, so it's
// fetched once per page load and shared by every label.
let airports: Promise<Map<string, Airport>> | null = null;

function loadAirports(): Promise<Map<string, Airport>> {
  airports ??= api<{ items: Airport[] }>("/airports", { query: { limit: 100 } })
    .then((r) => new Map(r.items.map((a) => [a.iataCode, a])))
    .catch((err: unknown) => {
      airports = null; // try again on the next label
      throw err;
    });
  return airports;
}

/** Every airport by IATA code, or null until loaded (or if it failed: callers show the code). */
export function useAirports(): Map<string, Airport> | null {
  const [map, setMap] = useState<Map<string, Airport> | null>(null);
  useEffect(() => {
    let live = true;
    loadAirports().then((m) => live && setMap(m), () => {});
    return () => {
      live = false;
    };
  }, []);
  return map;
}

/** A country's flag from its 2-letter code. Decorative: the airport name says where it is. */
export function Flag({ countryCode }: { countryCode: string }) {
  return <span className={styles.flag} aria-hidden="true">{flagEmoji(countryCode)}</span>;
}

/** "Cairo International Airport (CAI)" for plain-text places (titles, option text); the code until loaded. */
export function airportText(map: Map<string, Airport> | null, code: string): string {
  const airport = map?.get(code);
  return airport ? `${airport.name} (${code})` : code;
}

/** "🇪🇬 Cairo International Airport (CAI) → 🇫🇷 Charles de Gaulle Airport (CDG)" for plain-text places. */
export function routeText(map: Map<string, Airport> | null, from: string, to: string): string {
  const end = (code: string) => {
    const airport = map?.get(code);
    return airport ? `${flagEmoji(airport.country.code)} ${airportText(map, code)}` : code;
  };
  return `${end(from)} → ${end(to)}`;
}

/** 🇪🇬 Cairo International Airport CAI: the name leads, the code follows in small type. */
export function AirportName({ code }: { code: string }) {
  const airport = useAirports()?.get(code);
  return (
    <span className={styles.airport}>
      {airport ? (
        <>
          <Flag countryCode={airport.country.code} />
          <span>{airport.name}</span>
        </>
      ) : null}
      <span className={airport ? styles.code : undefined}>{code}</span>
    </span>
  );
}

/** Origin → destination, each as an AirportName. */
export function RouteName({ from, to }: { from: string; to: string }) {
  return (
    <span className={styles.route}>
      <AirportName code={from} />
      <span aria-hidden="true"> → </span>
      <span className="dg-sr-only"> to </span>
      <AirportName code={to} />
    </span>
  );
}
