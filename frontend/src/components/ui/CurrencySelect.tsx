"use client";

import { useEffect, useState } from "react";
import { api } from "@/src/lib/api";
import { Select, type SelectOption, type SelectProps } from "./Field";

/** F-04 · Currency select from GET /api/currencies (GEN-12, ACC-09); the value is the ISO code. */
export function CurrencySelect({ placeholder = "Choose a currency", ...props }: Omit<SelectProps, "options">) {
  const [options, setOptions] = useState<SelectOption[] | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    api<string[]>("/currencies")
      .then((codes) => setOptions(codes.map((code) => ({ value: code, label: code }))))
      .catch(() => setFailed(true));
  }, []);

  return (
    <Select
      {...props}
      options={options ?? []}
      disabled={props.disabled || !options}
      placeholder={failed ? "Couldn't load currencies" : options ? placeholder : "Loading currencies…"}
    />
  );
}
