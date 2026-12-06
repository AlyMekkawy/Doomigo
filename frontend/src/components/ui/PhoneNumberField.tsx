"use client";

import { useState, type ReactNode } from "react";
import { cx } from "@/src/lib/cx";
import { OTHER_PHONE_COUNTRY, PHONE_COUNTRIES, composeE164Phone, splitE164Phone } from "@/src/lib/phone";
import { Field } from "./Field";
import fieldStyles from "./Field.module.css";
import { Icon } from "./Icon";
import styles from "./PhoneNumberField.module.css";

export type PhoneNumberFieldProps = {
  label: ReactNode;
  value: string;
  name?: string;
  optional?: boolean;
  hint?: ReactNode;
  help?: ReactNode;
  error?: ReactNode;
  disabled?: boolean;
  className?: string;
  onChange: (e164: string) => void;
  onBlur?: () => void;
};

/** Country calling-code selector + national number input producing E.164 values (up to 15 digits). */
export function PhoneNumberField({
  label,
  value,
  name = "phone",
  optional,
  hint,
  help,
  error,
  disabled,
  className,
  onChange,
  onBlur,
}: PhoneNumberFieldProps) {
  const initial = splitE164Phone(value);
  const [countryIso, setCountryIso] = useState(initial.countryIso);
  const [localNumber, setLocalNumber] = useState(initial.nationalNumber);
  const [lastPropValue, setLastPropValue] = useState(value);

  if (value !== lastPropValue) {
    setLastPropValue(value);
    const parsed = splitE164Phone(value);
    setCountryIso(parsed.countryIso);
    setLocalNumber(parsed.nationalNumber);
  }

  // A typed "+…" number stays as typed while editing; on leaving the field its code moves to the select.
  function settleInternational() {
    if (!localNumber.trim().startsWith("+")) return;
    const parsed = splitE164Phone(localNumber.replace(/[\s\-().]/g, ""));
    setCountryIso(parsed.countryIso);
    setLocalNumber(parsed.nationalNumber);
  }

  return (
    <Field label={label} optional={optional} hint={hint} error={error} help={help} className={className}>
      {({ inputId, describedBy, invalid }) => (
        <div className={styles.row}>
          <span className={fieldStyles.selectWrap}>
            <select
              aria-label={`${typeof label === "string" ? label : "Phone"} country code`}
              className={cx(fieldStyles.control, fieldStyles.select)}
              value={countryIso}
              disabled={disabled}
              aria-invalid={invalid || undefined}
              aria-describedby={describedBy}
              onChange={(e) => {
                // The number is kept whole; if it's now too long, the form's check says so.
                const nextIso = e.target.value;
                setCountryIso(nextIso);
                const composed = composeE164Phone(nextIso, localNumber);
                setLastPropValue(composed);
                onChange(composed);
              }}
              onBlur={onBlur}
            >
              {PHONE_COUNTRIES.map((country) => (
                <option key={country.iso} value={country.iso}>
                  {country.name} ({country.dialCode})
                </option>
              ))}
              <option value={OTHER_PHONE_COUNTRY}>Other (enter the code)</option>
            </select>
            <Icon name="chevronDown" size={20} className={fieldStyles.chevron} />
          </span>
          <input
            id={inputId}
            name={name}
            type="tel"
            autoComplete="tel-national"
            inputMode="tel"
            disabled={disabled}
            // No maxLength and no refusal: a too-long number stays in the field and the form's own
            // check says "at most 15 digits", so nothing pasted vanishes without a word.
            // No example number either: one format can't fit every country.
            placeholder={countryIso === OTHER_PHONE_COUNTRY ? "Country code and number" : undefined}
            className={fieldStyles.control}
            value={localNumber}
            aria-invalid={invalid || undefined}
            aria-describedby={describedBy}
            onChange={(e) => {
              const raw = e.target.value;
              // compose keeps a "+…" number's own code, whatever the select says.
              const composed = composeE164Phone(countryIso, raw);
              setLocalNumber(raw);
              setLastPropValue(composed);
              onChange(composed);
            }}
            onBlur={() => {
              settleInternational();
              onBlur?.();
            }}
          />
        </div>
      )}
    </Field>
  );
}
