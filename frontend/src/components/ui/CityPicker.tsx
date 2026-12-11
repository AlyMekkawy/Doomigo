"use client";

import { useCallback } from "react";
import { api } from "@/src/lib/api";
import { Combobox, type ComboboxProps } from "./Combobox";

/** One row of GET /api/cities (G-1). */
export type City = { id: string; name: string; countryCode: string };

const cityLabel = (c: City) => c.name;
const cityKey = (c: City) => c.id;

export type CityPickerProps = Omit<ComboboxProps<City>, "search" | "optionKey" | "optionLabel"> & {
  /** Only cities in this country (2-letter code), e.g. the itinerary's countries. */
  countryCode?: string;
};

/** F-04 · City autocomplete over GET /api/cities?q=&countryCode= (itinerary city groups, hotel search). */
export function CityPicker({ countryCode, placeholder = "Choose or type a city", ...props }: CityPickerProps) {
  const search = useCallback(
    (q: string) => api<{ items: City[] }>("/cities", { query: { q, countryCode, limit: 100 } }).then((r) => r.items),
    [countryCode],
  );
  return <Combobox {...props} placeholder={placeholder} search={search} optionKey={cityKey} optionLabel={cityLabel} />;
}
