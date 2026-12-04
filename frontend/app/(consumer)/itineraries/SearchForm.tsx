"use client";

import { useState, type FormEvent } from "react";
import { Button, TextField } from "@/src/components/ui";
import { MAX_KEYWORD } from "./itinerary-query";
import styles from "./itineraries.module.css";

/**
 * C-06 · The editable search summary (A3): one keyword, matched in the title, a country name or a city
 * name. It runs on Search or Enter; an empty field searches everything.
 */
export function SearchForm({ q, error, onSearch }: { q: string | undefined; error?: string; onSearch: (q: string | undefined) => void }) {
  const [draft, setDraft] = useState(q ?? "");
  const [synced, setSynced] = useState(q ?? "");
  // Follow the URL (Back, Forward, Clear search) without remounting, so focus stays where it is.
  if (synced !== (q ?? "")) {
    setSynced(q ?? "");
    setDraft(q ?? "");
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    onSearch(draft.trim() || undefined);
  }

  return (
    <form role="search" aria-label="Itineraries" className={styles.searchForm} noValidate onSubmit={submit}>
      <TextField
        className={styles.keyword}
        label="Search itineraries"
        type="search"
        placeholder="e.g. Nile cruise, Japan or Kyoto"
        maxLength={MAX_KEYWORD}
        enterKeyHint="search"
        autoComplete="off"
        required={false}
        value={draft}
        error={error}
        onChange={(e) => setDraft(e.target.value)}
      />
      <Button type="submit" variant="primary" iconStart="search" className={styles.searchButton}>
        Search
      </Button>
    </form>
  );
}
