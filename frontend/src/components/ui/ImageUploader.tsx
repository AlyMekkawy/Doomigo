"use client";

import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { Button, IconButton } from "./Button";
import { Icon } from "./Icon";
import styles from "./ImageUploader.module.css";

/** GEN-08 limits, mirrored from the backend (business.constants.ts): JPG or PNG, 5 MB each. */
const ACCEPT = ["image/jpeg", "image/png"];
const MAX_BYTES = 5 * 1024 * 1024;

export type ImageUploaderProps = {
  label: ReactNode;
  help?: ReactNode;
  /** Files chosen so far, in order. The page uploads them with FormData to its own endpoint. */
  value: File[];
  onChange: (files: File[]) => void;
  /** Most images allowed (posts and activities take 1, hotels 5). */
  max?: number;
  /** Server-side error for the field, from fieldErrors(). */
  error?: ReactNode;
};

/**
 * F-04 · Choose JPG/PNG images (max 5 MB each, up to `max`) with previews and remove (GEN-08).
 * Bad files are refused here with a reason; the backend checks again.
 */
export function ImageUploader({ label, help, value, onChange, max = 5, error }: ImageUploaderProps) {
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const [rejected, setRejected] = useState<string[]>([]);
  // Once the chosen files are cleared (saved, discarded, removed), old refusals no longer apply.
  const [hadFiles, setHadFiles] = useState(value.length > 0);
  if (hadFiles !== value.length > 0) {
    setHadFiles(value.length > 0);
    if (!value.length) setRejected([]);
  }
  const previews = useMemo(() => value.map((file) => URL.createObjectURL(file)), [value]);
  useEffect(() => () => previews.forEach((url) => URL.revokeObjectURL(url)), [previews]);

  function add(list: FileList | null) {
    if (!list) return;
    const problems: string[] = [];
    const accepted: File[] = [];
    for (const file of Array.from(list)) {
      if (!ACCEPT.includes(file.type)) problems.push(`${file.name} isn't a JPG or PNG image.`);
      else if (file.size > MAX_BYTES) problems.push(`${file.name} is larger than 5 MB.`);
      else if (value.length + accepted.length >= max) problems.push(`${file.name} wasn't added: you can add up to ${max} ${max === 1 ? "image" : "images"}.`);
      else accepted.push(file);
    }
    setRejected(problems);
    if (accepted.length) onChange([...value, ...accepted]);
    if (input.current) input.current.value = ""; // choosing the same file again still fires change
  }

  const full = value.length >= max;
  const messages = [...rejected, ...(error ? [error] : [])];

  return (
    <div className={styles.uploader} role="group" aria-labelledby={`${id}-label`} aria-describedby={help ? `${id}-help` : undefined}>
      <span id={`${id}-label`} className={styles.label}>{label}</span>
      {help ? <span id={`${id}-help`} className={styles.help}>{help}</span> : null}

      {value.length ? (
        <ul className={styles.grid}>
          {value.map((file, i) => (
            <li key={`${file.name}-${i}`} className={styles.item}>
              {/* eslint-disable-next-line @next/next/no-img-element -- local blob preview, not an optimisable asset */}
              <img src={previews[i]} alt={file.name} className={styles.preview} />
              <IconButton icon="close" label={`Remove ${file.name}`} size="sm" className={styles.remove} onClick={() => onChange(value.filter((_, j) => j !== i))} />
            </li>
          ))}
        </ul>
      ) : null}

      <input ref={input} type="file" accept={ACCEPT.join(",")} multiple={max > 1} hidden tabIndex={-1} onChange={(e) => add(e.target.files)} />
      <Button iconStart="image" disabled={full} onClick={() => input.current?.click()}>
        {full ? `${max} of ${max} images added` : value.length ? "Add more images" : max === 1 ? "Choose an image" : "Choose images"}
      </Button>

      {messages.length ? (
        <ul className={styles.errors} role="alert">
          {messages.map((m, i) => (
            <li key={i}><Icon name="error" size={16} />{m}</li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
