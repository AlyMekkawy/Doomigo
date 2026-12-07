"use client";

import { useId, type InputHTMLAttributes, type ReactNode } from "react";
import { cx } from "@/src/lib/cx";
import { Icon } from "./Icon";
import styles from "./Choice.module.css";
import fieldStyles from "./Field.module.css";

/* Rules (see .agents/design/09-components.md):
 * Checkbox: independent options. RadioGroup: 2–5 exclusive options.
 * SegmentedControl: 2–3 options that switch a view. Switch: settings that apply instantly — never in a form with Save. */

export type CheckboxProps = Omit<InputHTMLAttributes<HTMLInputElement>, "type"> & { label: ReactNode; description?: ReactNode };

export function Checkbox({ label, description, className, id, ...input }: CheckboxProps) {
  const auto = useId();
  const inputId = id ?? `cb-${auto}`;
  return (
    <label className={cx(styles.option, className)} htmlFor={inputId}>
      <input id={inputId} type="checkbox" className={styles.native} {...input} />
      <span className={styles.text}>
        {label}
        {description ? <span className={styles.description}>{description}</span> : null}
      </span>
    </label>
  );
}

export type ChoiceOption<V extends string> = { value: V; label: ReactNode; description?: ReactNode; disabled?: boolean };

type GroupBase<V extends string> = {
  legend: ReactNode;
  /** Hide the legend visually but keep it for screen readers. */
  hideLegend?: boolean;
  name?: string;
  options: ChoiceOption<V>[];
  value: V;
  onChange: (value: V) => void;
  className?: string;
};

/** `error`: shown under the options, linked to each radio, same look as a field error. */
export function RadioGroup<V extends string>({ legend, hideLegend, name, options, value, onChange, className, error }: GroupBase<V> & { error?: ReactNode }) {
  const auto = useId();
  const groupName = name ?? `rg-${auto}`;
  const errorId = error ? `rg-${auto}-error` : undefined;
  return (
    <fieldset className={cx(styles.fieldset, className)}>
      <legend className={hideLegend ? "dg-sr-only" : styles.legend}>{legend}</legend>
      {options.map((o) => (
        <label key={o.value} className={styles.option}>
          <input
            type="radio"
            className={styles.native}
            name={groupName}
            value={o.value}
            checked={value === o.value}
            disabled={o.disabled}
            aria-describedby={errorId}
            onChange={() => onChange(o.value)}
          />
          <span className={styles.text}>
            {o.label}
            {o.description ? <span className={styles.description}>{o.description}</span> : null}
          </span>
        </label>
      ))}
      {error ? (
        <span id={errorId} className={fieldStyles.error}>
          <Icon name="error" size={16} />
          {error}
        </span>
      ) : null}
    </fieldset>
  );
}

/** Pill-shaped radio group. Native radios underneath, so arrow keys work. */
export function SegmentedControl<V extends string>({ legend, hideLegend = true, name, options, value, onChange, className }: GroupBase<V>) {
  const auto = useId();
  const groupName = name ?? `seg-${auto}`;
  return (
    <fieldset className={cx(styles.fieldset, className)}>
      <legend className={hideLegend ? "dg-sr-only" : styles.legend}>{legend}</legend>
      <div className={styles.segmented}>
        {options.map((o) => (
          <label key={o.value} className={styles.segment} data-selected={value === o.value || undefined}>
            <input
              type="radio"
              className="dg-sr-only"
              name={groupName}
              value={o.value}
              checked={value === o.value}
              disabled={o.disabled}
              onChange={() => onChange(o.value)}
            />
            {o.label}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

export type SwitchProps = {
  label: ReactNode;
  checked: boolean;
  onChange: (checked: boolean) => void;
  description?: ReactNode;
  disabled?: boolean;
  className?: string;
};

/** Instant-effect setting toggle (role="switch"). */
export function Switch({ label, checked, onChange, description, disabled, className }: SwitchProps) {
  const auto = useId();
  const labelId = `sw-${auto}`;
  return (
    <div className={cx(styles.switchRow, className)}>
      <span className={styles.text}>
        <span id={labelId}>{label}</span>
        {description ? <span className={styles.description}>{description}</span> : null}
      </span>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-labelledby={labelId}
        disabled={disabled}
        className={styles.switch}
        onClick={() => onChange(!checked)}
      >
        <span className={styles.knob} />
      </button>
    </div>
  );
}

export type NumberStepperProps = {
  label: string;
  value: number;
  onChange: (value: number) => void;
  min?: number;
  max?: number;
  help?: ReactNode;
  className?: string;
};

/** Small bounded counts: travelers, rooms, nights. */
export function NumberStepper({ label, value, onChange, min = 0, max = 99, help, className }: NumberStepperProps) {
  const auto = useId();
  const id = `ns-${auto}`;
  return (
    <div className={cx(styles.stepperRow, className)}>
      <span className={styles.text}>
        <span id={id}>{label}</span>
        {help ? <span className={styles.description}>{help}</span> : null}
      </span>
      <div className={styles.stepper} role="group" aria-labelledby={id}>
        <button type="button" className={styles.stepBtn} aria-label={`Decrease ${label}`} disabled={value <= min} onClick={() => onChange(Math.max(min, value - 1))}>
          <Icon name="minus" size={16} />
        </button>
        <output className={styles.count} aria-live="polite">{value}</output>
        <button type="button" className={styles.stepBtn} aria-label={`Increase ${label}`} disabled={value >= max} onClick={() => onChange(Math.min(max, value + 1))}>
          <Icon name="plus" size={16} />
        </button>
      </div>
    </div>
  );
}
