"use client";

import { useEffect, useState } from "react";
import { api } from "@/src/lib/api";
import { Select, type SelectOption, type SelectProps } from "./Field";

/** F-04 · Country select from GET /api/countries (G-1); the value is the 2-letter code. */
export function CountrySelect({ placeholder = "Choose a country", ...props }: Omit<SelectProps, "options">) {
  const [options, setOptions] = useState<SelectOption[] | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    api<{ code: string; name: string }[]>("/countries")
      .then((list) => setOptions(list.map((c) => ({ value: c.code, label: c.name }))))
      .catch(() => setFailed(true));
  }, []);

  return (
    <Select
      {...props}
      options={options ?? []}
      disabled={props.disabled || !options}
      placeholder={failed ? "Couldn't load countries" : options ? placeholder : "Loading countries…"}
    />
  );
}
