"use client";

import { useState, type ReactNode } from "react";
import { cx } from "@/src/lib/cx";
import {
  MAX_E164_DIGITS,
  OTHER_PHONE_COUNTRY,
  PHONE_COUNTRIES,
  composeE164Phone,
  e164DigitCount,
  maxNationalDigitsForCountry,
  splitE164Phone,
} from "@/src/lib/phone";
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

  const maxDigits = maxNationalDigitsForCountry(countryIso);
  // Allow optional leading trunk 0 + up to 4 spacing characters while enforcing the 15-digit E.164 cap.
  const inputMaxLength = maxDigits + 5;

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
                const nextIso = e.target.value;
                const nextLimit = maxNationalDigitsForCountry(nextIso);
                const stripped = localNumber.replace(/\D/g, "");
                const trimmedLocal =
                  stripped.length > nextLimit && !localNumber.trim().startsWith("+")
                    ? stripped.slice(0, nextLimit)
                    : localNumber;
                setCountryIso(nextIso);
                setLocalNumber(trimmedLocal);
                const composed = composeE164Phone(nextIso, trimmedLocal);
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
              <option value={OTHER_PHONE_COUNTRY}>Other (+code)</option>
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
            maxLength={inputMaxLength}
            placeholder={countryIso === OTHER_PHONE_COUNTRY ? "+123456789" : "100 123 4567"}
            className={fieldStyles.control}
            value={localNumber}
            aria-invalid={invalid || undefined}
            aria-describedby={describedBy}
            onChange={(e) => {
              const raw = e.target.value;
              if (raw.trim().startsWith("+")) {
                const parsed = splitE164Phone(raw);
                const composed = composeE164Phone(parsed.countryIso, parsed.nationalNumber);
                if (e164DigitCount(composed) > MAX_E164_DIGITS) return;
                setCountryIso(parsed.countryIso);
                setLocalNumber(parsed.nationalNumber);
                setLastPropValue(composed);
                onChange(composed);
                return;
              }
              const composed = composeE164Phone(countryIso, raw);
              if (e164DigitCount(composed) > MAX_E164_DIGITS) return;
              setLocalNumber(raw);
              setLastPropValue(composed);
              onChange(composed);
            }}
            onBlur={onBlur}
          />
        </div>
      )}
    </Field>
  );
}
