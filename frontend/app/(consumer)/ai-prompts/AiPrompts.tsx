"use client";

import { useMemo, useSyncExternalStore } from "react";
import { EmptyState } from "@/src/components/brand";
import { PageHeader, Pagination } from "@/src/components/layouts";
import { Badge, Button, Card, Select, TextField } from "@/src/components/ui";
import { EMPTY_QUERY, PAGE_SIZE, SORTS, distinct, filterEntries, sortEntries, type PromptEntry, type PromptQuery, type PromptSort } from "@/src/features/ai-prompts/parse";
import { formatDate } from "@/src/lib/format";
import { Timeline } from "./Timeline";
import styles from "./ai-prompts.module.css";

const SORT_LABEL: Record<PromptSort, string> = { newest: "Newest first", oldest: "Oldest first" };

const readQuery = (params: URLSearchParams): PromptQuery => {
  const sort = params.get("sort");
  const page = Number.parseInt(params.get("page") ?? "", 10);
  return {
    q: params.get("q") ?? "",
    student: params.get("student") ?? "",
    tool: params.get("tool") ?? "",
    from: params.get("from") ?? "",
    to: params.get("to") ?? "",
    sort: (SORTS as readonly string[]).includes(sort ?? "") ? (sort as PromptSort) : "newest",
    page: Number.isFinite(page) && page > 1 ? page : 1,
  };
};

const toSearch = (query: PromptQuery): string => {
  const params = new URLSearchParams();
  for (const key of ["q", "student", "tool", "from", "to"] as const) if (query[key]) params.set(key, query[key]);
  if (query.sort !== "newest") params.set("sort", query.sort);
  if (query.page > 1) params.set("page", String(query.page));
  const text = params.toString();
  return text ? `?${text}` : window.location.pathname;
};

const plural = (n: number, one: string, many: string) => `${n.toLocaleString("en")} ${n === 1 ? one : many}`;

// The address bar is the one place the filters live. Reading it this way (rather than with
// useSearchParams) lets the static page ship its first 10 prompts in the HTML; the server's
// answer is "no filters", and the browser re-reads once it has the real address.
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  window.addEventListener("popstate", listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("popstate", listener);
  };
};

/** The log of AI prompts: search, filter by student, tool and date, sort, 10 per page. */
export function AiPrompts({ entries }: { entries: PromptEntry[] }) {
  const search = useSyncExternalStore(subscribe, () => window.location.search, () => "");
  const query = useMemo(() => readQuery(new URLSearchParams(search)), [search]);
  // Typing changes the address without asking the server for anything.
  const change = (patch: Partial<PromptQuery>) => {
    window.history.replaceState(null, "", toSearch({ ...query, page: 1, ...patch }));
    listeners.forEach((listener) => listener());
  };
  const clear = () => change({ ...EMPTY_QUERY });

  const students = useMemo(() => distinct(entries, "student"), [entries]);
  const tools = useMemo(() => distinct(entries, "tool"), [entries]);
  const matches = useMemo(() => sortEntries(filterEntries(entries, query), query.sort), [entries, query]);
  const matchIds = useMemo(() => new Set(matches.map((e) => e.id)), [matches]);
  const last = Math.max(1, Math.ceil(matches.length / PAGE_SIZE));
  const page = Math.min(query.page, last);
  const shown = matches.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
  const filtered = query.q || query.student || query.tool || query.from || query.to;
  const badRange = Boolean(query.from && query.to && query.from > query.to);

  return (
    <div className={styles.page}>
      <PageHeader
        title="AI prompts"
        meta={`${plural(entries.length, "prompt", "prompts")} · ${plural(students.length, "student name", "student names")} · ${plural(tools.length, "tool", "tools")}`}
      />

      <Card as="section" aria-label="Filters" className={styles.filters}>
        <TextField label="Search" type="search" placeholder="Words from the prompt, requirement or result…" value={query.q} onChange={(e) => change({ q: e.target.value })} />
        <div className={styles.row}>
          <Select label="Student" placeholder="Everyone" optional options={students.map((s) => ({ value: s, label: s }))} value={query.student} onChange={(e) => change({ student: e.target.value })} />
          <Select label="Tool" placeholder="Any tool" optional options={tools.map((t) => ({ value: t, label: t }))} value={query.tool} onChange={(e) => change({ tool: e.target.value })} />
          <TextField label="From" type="date" value={query.from} onChange={(e) => change({ from: e.target.value })} />
          <TextField label="To" type="date" value={query.to} error={badRange ? "The end date is before the start date." : undefined} onChange={(e) => change({ to: e.target.value })} />
          <Select label="Sort by" options={SORTS.map((s) => ({ value: s, label: SORT_LABEL[s] }))} value={query.sort} onChange={(e) => change({ sort: e.target.value as PromptSort })} />
        </div>
        {filtered ? (
          <div>
            <Button variant="ghost" onClick={clear}>Clear filters</Button>
          </div>
        ) : null}
      </Card>

      <Timeline entries={entries} matching={matchIds} day={query.from && query.from === query.to ? query.from : ""} onPickDay={(date) => change({ from: date, to: date })} />

      <p role="status" className={styles.count}>
        {filtered ? `${plural(matches.length, "prompt", "prompts")} match these filters` : `Showing all ${plural(matches.length, "prompt", "prompts")}`}
      </p>

      {shown.length ? (
        <ol className={styles.list}>
          {shown.map((entry) => (
            <li key={entry.id}>
              <Entry entry={entry} />
            </li>
          ))}
        </ol>
      ) : (
        <EmptyState
          compact
          icon="search"
          title="No prompts match"
          description="Try fewer words, another student or tool, or a wider date range."
          actions={<Button onClick={clear}>Clear filters</Button>}
        />
      )}

      {matches.length > PAGE_SIZE ? (
        <Pagination size="md" page={page} pageSize={PAGE_SIZE} total={matches.length} onPageChange={(next) => { change({ page: next }); window.scrollTo({ top: 0 }); }} />
      ) : null}
    </div>
  );
}

function Entry({ entry }: { entry: PromptEntry }) {
  const dated = /^\d{4}-\d{2}-\d{2}$/.test(entry.date);
  return (
    <Card as="article" className={styles.entry}>
      <header className={styles.head}>
        <time dateTime={dated ? entry.date : undefined} className={styles.date}>{dated ? formatDate(entry.date) : entry.date || "No date"}</time>
        <span className={styles.who}>{entry.student}</span>
        <Badge>{entry.tool}</Badge>
        <span className={styles.requirement}>{entry.requirement}</span>
      </header>
      <details className={styles.details}>
        <summary>
          <span className={styles.preview}>{entry.prompt}</span>
        </summary>
        <h3 className={styles.label}>Prompt</h3>
        <p className={styles.text}>{entry.prompt}</p>
        <h3 className={styles.label}>How the output was used</h3>
        <p className={styles.text}>{entry.output}</p>
      </details>
    </Card>
  );
}
