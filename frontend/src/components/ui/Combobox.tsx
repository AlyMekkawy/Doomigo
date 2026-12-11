"use client";

import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { cx } from "@/src/lib/cx";
import { Field } from "./Field";
import { Icon } from "./Icon";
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
  /** Options for the typed text; an empty query lists every option, shown when the field opens. */
  search: (query: string) => Promise<T[]>;
  optionKey: (option: T) => string;
  /** Text shown in the input once chosen, and the option's accessible name. */
  optionLabel: (option: T) => string;
  /** Richer option content (defaults to optionLabel). */
  renderOption?: (option: T) => ReactNode;
  debounceMs?: number;
};

/**
 * Dropdown with type-to-filter over a server search (ARIA 1.2 combobox: listbox popup,
 * aria-activedescendant). Opening it lists every option; typing narrows the list.
 * Keyboard: ↓/↑ open and move, Enter picks, Escape closes. Base for AirportPicker and CityPicker
 * ("prevent first": the user can only pick a real option, 09-components).
 */
export function Combobox<T>({
  label, help, error, optional, hint, placeholder, className, id, name,
  value, onChange, onBlur, search, optionKey, optionLabel, renderOption,
  debounceMs = 250,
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

  function load(query: string, delay: number) {
    clearTimeout(timer.current);
    const ticket = ++latest.current; // older searches still in flight are ignored
    const chosen = value ? optionKey(value) : null;
    setStatus("loading");
    timer.current = setTimeout(() => {
      search(query.trim())
        .then((found) => {
          if (ticket !== latest.current) return;
          setOptions(found);
          // Reopening a filled field starts on the current choice.
          setActive(found.length ? Math.max(0, found.findIndex((o) => optionKey(o) === chosen)) : -1);
          setStatus("idle");
        })
        .catch(() => ticket === latest.current && setStatus("error"));
    }, delay);
  }

  function type(next: string) {
    setTyped(next);
    setOpen(true);
    if (value) onChange(null);
    load(next, debounceMs);
  }

  // A filled field lists everything, not just the one option matching its label.
  function openList() {
    if (open) return;
    setOpen(true);
    load(value ? "" : typed, 0);
  }

  function pick(option: T) {
    onChange(option);
    setTyped(optionLabel(option));
    setOpen(false);
  }

  function onKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (!open) return openList();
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

  const showList = open;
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
            className={cx(field.control, styles.control)}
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
            onFocus={openList}
            onClick={openList}
            onBlur={() => {
              setOpen(false);
              onBlur?.();
            }}
            onKeyDown={onKeyDown}
          />
          <Icon name="chevronDown" size={20} className={field.chevron} />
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
