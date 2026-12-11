"use client";

import { api } from "@/src/lib/api";
import { Combobox, type ComboboxProps } from "./Combobox";
import styles from "./Combobox.module.css";

/** One row of GET /api/airports. `timeZone` is the IANA zone for local flight times (GEN-06). */
export type Airport = {
  iataCode: string;
  name: string;
  city: { id: string; name: string };
  country: { code: string; name: string };
  timeZone: string;
};

const searchAirports = (q: string) =>
  api<{ items: Airport[] }>("/airports", { query: { q, limit: 100 } }).then((r) => r.items);
const airportLabel = (a: Airport) => `${a.name} (${a.iataCode})`;
const airportKey = (a: Airport) => a.iataCode;

export type AirportPickerProps = Omit<ComboboxProps<Airport>, "search" | "optionKey" | "optionLabel" | "renderOption">;

/** F-04 · Airport autocomplete over GET /api/airports?q= (matches the IATA code or airport name). */
export function AirportPicker({ placeholder = "Choose or type an airport, like CAI", ...props }: AirportPickerProps) {
  return (
    <Combobox
      {...props}
      placeholder={placeholder}
      search={searchAirports}
      optionKey={airportKey}
      optionLabel={airportLabel}
      renderOption={(a) => (
        <>
          <span className={styles.code}>{a.iataCode}</span>
          <span className={styles.text}>
            {a.name}
            <span className={styles.meta}>{a.city.name}, {a.country.name}</span>
          </span>
        </>
      )}
    />
  );
}
