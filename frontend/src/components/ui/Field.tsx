"use client";

import { useId, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes } from "react";
import { cx } from "@/src/lib/cx";
import { Icon } from "./Icon";
import styles from "./Field.module.css";

type FieldChrome = {
  label: ReactNode;
  /** Helper text under the control. */
  help?: ReactNode;
  /** Error message: say what to do, not what's wrong ("Add the part after @"). */
  error?: ReactNode;
  /** Most fields are required; mark the exceptions. No asterisks. */
  optional?: boolean;
  /** Muted hint after the label, e.g. "as on passport". */
  hint?: ReactNode;
  className?: string;
};

type FieldIds = { inputId: string; describedBy: string | undefined; invalid: boolean };

/** Label + control + help/error wrapper. Use directly only for custom controls. */
export function Field({ label, help, error, optional, hint, className, id, children }: FieldChrome & { id?: string; children: (ids: FieldIds) => ReactNode }) {
  const auto = useId();
  const inputId = id ?? `f-${auto}`;
  const helpId = help ? `${inputId}-help` : undefined;
  const errorId = error ? `${inputId}-error` : undefined;
  const describedBy = [errorId, helpId].filter(Boolean).join(" ") || undefined;
  return (
    <div className={cx(styles.field, className)}>
      <label className={styles.label} htmlFor={inputId}>
        {label}
        {hint ? <span className={styles.muted}> — {hint}</span> : null}
        {optional ? <span className={styles.muted}> (optional)</span> : null}
      </label>
      {children({ inputId, describedBy, invalid: Boolean(error) })}
      {error ? (
        <span id={errorId} className={styles.error}>
          <Icon name="error" size={16} />
          {error}
        </span>
      ) : null}
      {help ? <span id={helpId} className={styles.help}>{help}</span> : null}
    </div>
  );
}

export type TextFieldProps = FieldChrome & Omit<InputHTMLAttributes<HTMLInputElement>, "className"> & {
  /** Monospace for codes: passport numbers, booking refs. */
  mono?: boolean;
};

export function TextField({ label, help, error, optional, hint, className, id, mono, required, ...input }: TextFieldProps) {
  return (
    <Field {...{ label, help, error, optional, hint, className, id }}>
      {({ inputId, describedBy, invalid }) => (
        <input
          id={inputId}
          className={cx(styles.control, mono && styles.mono)}
          aria-describedby={describedBy}
          aria-invalid={invalid || undefined}
          required={required ?? !optional}
          {...input}
        />
      )}
    </Field>
  );
}

export type TextAreaProps = FieldChrome & Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, "className">;

export function TextArea({ label, help, error, optional, hint, className, id, required, rows = 4, ...area }: TextAreaProps) {
  return (
    <Field {...{ label, help, error, optional, hint, className, id }}>
      {({ inputId, describedBy, invalid }) => (
        <textarea
          id={inputId}
          rows={rows}
          className={cx(styles.control, styles.textarea)}
          aria-describedby={describedBy}
          aria-invalid={invalid || undefined}
          required={required ?? !optional}
          {...area}
        />
      )}
    </Field>
  );
}

export type SelectOption = { value: string; label: string; disabled?: boolean };
export type SelectProps = FieldChrome & Omit<SelectHTMLAttributes<HTMLSelectElement>, "className"> & {
  options: SelectOption[];
  placeholder?: string;
};

/** Native select — use for 6+ options. 2–5 options: RadioGroup or SegmentedControl. */
export function Select({ label, help, error, optional, hint, className, id, options, placeholder, required, ...select }: SelectProps) {
  return (
    <Field {...{ label, help, error, optional, hint, className, id }}>
      {({ inputId, describedBy, invalid }) => (
        <span className={styles.selectWrap}>
          <select
            id={inputId}
            className={cx(styles.control, styles.select)}
            aria-describedby={describedBy}
            aria-invalid={invalid || undefined}
            required={required ?? !optional}
            {...select}
          >
            {placeholder ? <option value="">{placeholder}</option> : null}
            {options.map((o) => (
              <option key={o.value} value={o.value} disabled={o.disabled}>{o.label}</option>
            ))}
          </select>
          <Icon name="chevronDown" size={20} className={styles.chevron} />
        </span>
      )}
    </Field>
  );
}
