"use client";

import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { cx } from "@/src/lib/cx";
import { Field } from "./Field";
import field from "./Field.module.css";
import styles from "./Combobox.module.css";

export type ComboboxProps<T> = {
  label: ReactNode;
  help?: ReactNode;
  error?: ReactNode;
  optional?: boolean;
  hint?: ReactNode;
  placeholder?: string;
  className?: string;
  id?: string;
  name?: string;
  /** The chosen option, or null. Typing clears it until a new option is picked. */
  value: T | null;
  onChange: (value: T | null) => void;
  onBlur?: () => void;
  /** Options for the typed text. Called after `debounceMs` once `minChars` are typed. */
  search: (query: string) => Promise<T[]>;
  optionKey: (option: T) => string;
  /** Text shown in the input once chosen, and the option's accessible name. */
  optionLabel: (option: T) => string;
  /** Richer option content (defaults to optionLabel). */
  renderOption?: (option: T) => ReactNode;
  minChars?: number;
  debounceMs?: number;
};

/**
 * Autocomplete over a server search (ARIA 1.2 combobox: listbox popup, aria-activedescendant).
 * Keyboard: ↓/↑ move, Enter picks, Escape closes. Base for AirportPicker and CityPicker
 * ("prevent first": the user can only pick a real option, 09-components).
 */
export function Combobox<T>({
  label, help, error, optional, hint, placeholder, className, id, name,
  value, onChange, onBlur, search, optionKey, optionLabel, renderOption,
  minChars = 1, debounceMs = 250,
}: ComboboxProps<T>) {
  const listId = useId();
  const [typed, setTyped] = useState("");
  const [options, setOptions] = useState<T[]>([]);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const [status, setStatus] = useState<"idle" | "loading" | "error">("idle");
  const latest = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);

  // A chosen option always shows its label; while nothing is chosen, the typed text shows.
  const text = value ? optionLabel(value) : typed;

  useEffect(() => () => clearTimeout(timer.current), []);

  function type(next: string) {
    setTyped(next);
    setOpen(true);
    if (value) onChange(null);
    clearTimeout(timer.current);
    const query = next.trim();
    const ticket = ++latest.current; // older searches still in flight are ignored
    if (query.length < minChars) {
      setOptions([]);
      setStatus("idle");
      return;
    }
    setStatus("loading");
    timer.current = setTimeout(() => {
      search(query)
        .then((found) => {
          if (ticket !== latest.current) return;
          setOptions(found);
          setActive(found.length ? 0 : -1);
          setStatus("idle");
        })
        .catch(() => ticket === latest.current && setStatus("error"));
    }, debounceMs);
  }

  function pick(option: T) {
    onChange(option);
    setTyped(optionLabel(option));
    setOpen(false);
  }

  function onKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      setOpen(true);
      if (!options.length) return;
      const step = e.key === "ArrowDown" ? 1 : -1;
      setActive((i) => (i + step + options.length) % options.length);
    } else if (e.key === "Enter" && open && active >= 0 && options[active]) {
      e.preventDefault();
      pick(options[active]);
    } else if (e.key === "Escape" && open) {
      e.preventDefault();
      setOpen(false);
    }
  }

  const showList = open && !value && text.trim().length >= minChars;
  const optionId = (i: number) => `${listId}-opt-${i}`;
  const message =
    status === "loading" ? "Searching…" :
    status === "error" ? "Couldn't load suggestions. Keep typing to try again." :
    options.length === 0 ? "No matches. Check the spelling or try another name." : null;

  return (
    <Field {...{ label, help, error, optional, hint, className, id }}>
      {({ inputId, describedBy, invalid }) => (
        <div className={styles.wrap}>
          <input
            id={inputId}
            name={name}
            className={field.control}
            type="text"
            role="combobox"
            autoComplete="off"
            aria-autocomplete="list"
            aria-expanded={showList}
            aria-controls={listId}
            aria-activedescendant={showList && active >= 0 ? optionId(active) : undefined}
            aria-describedby={describedBy}
            aria-invalid={invalid || undefined}
            required={!optional}
            placeholder={placeholder}
            value={text}
            onChange={(e) => type(e.target.value)}
            onFocus={() => setOpen(true)}
            onBlur={() => {
              setOpen(false);
              onBlur?.();
            }}
            onKeyDown={onKeyDown}
          />
          <ul id={listId} role="listbox" aria-label={typeof label === "string" ? label : undefined} className={cx(styles.list, !showList && styles.hidden)}>
            {showList && !message
              ? options.map((option, i) => (
                  <li
                    key={optionKey(option)}
                    id={optionId(i)}
                    role="option"
                    aria-selected={i === active}
                    className={cx(styles.option, i === active && styles.active)}
                    onMouseDown={(e) => e.preventDefault()} // keep focus in the input
                    onClick={() => pick(option)}
                    onMouseEnter={() => setActive(i)}
                  >
                    {renderOption ? renderOption(option) : optionLabel(option)}
                  </li>
                ))
              : null}
          </ul>
          {showList && message ? <p className={styles.message}>{message}</p> : null}
          <span className="dg-sr-only" aria-live="polite">
            {showList && status === "idle" ? `${options.length} ${options.length === 1 ? "suggestion" : "suggestions"}` : ""}
          </span>
        </div>
      )}
    </Field>
  );
}
