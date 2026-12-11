// Reads AI_PROMPTS.txt (the format scripts/normalize-ai-prompts.sh writes) into entries, and
// filters and sorts them for the /ai-prompts page. Pure, so it is tested without a browser.

export type PromptEntry = {
  /** Position in the file, starting at 0: later is newer when two entries share a date. */
  id: number;
  date: string;
  student: string;
  tool: string;
  requirement: string;
  prompt: string;
  output: string;
};

const FIELD = /^(Date|Student|Tool|Related Requirement|Prompt|How the output was used):[ \t]*(.*)$/;
const KEY = {
  Date: "date",
  Student: "student",
  Tool: "tool",
  "Related Requirement": "requirement",
  Prompt: "prompt",
  "How the output was used": "output",
} as const;

/** Entries are separated by lines of "="; the format example at the top of the file is skipped. */
export function parseAiPrompts(text: string): PromptEntry[] {
  const entries: PromptEntry[] = [];
  for (const block of text.replace(/\r\n/g, "\n").split(/^=+[ \t]*$/m)) {
    if (block.includes("Format that should be followed")) continue;
    const found: Record<string, string> = {};
    let current: string | null = null;
    let blanks = 0;
    for (const raw of block.split("\n")) {
      const line = raw.replace(/[ \t]+$/, "");
      const field = FIELD.exec(line);
      if (field) {
        current = KEY[field[1] as keyof typeof KEY];
        found[current] = field[2];
        blanks = 0;
      } else if (!line) {
        blanks += 1;
      } else if (current) {
        // Bullet lists and extra paragraphs belong to the field above them.
        found[current] += "\n".repeat(blanks + 1) + line;
        blanks = 0;
      }
    }
    if (!found.date && !found.prompt) continue;
    entries.push({
      id: entries.length,
      date: found.date ?? "",
      student: found.student ?? "Not recorded",
      tool: found.tool ?? "Not recorded",
      requirement: found.requirement ?? "Not recorded",
      prompt: found.prompt ?? "Not recorded",
      output: found.output ?? "Not recorded",
    });
  }
  return entries;
}

export const SORTS = ["newest", "oldest"] as const;
export type PromptSort = (typeof SORTS)[number];

export type PromptQuery = {
  q: string;
  student: string;
  tool: string;
  /** YYYY-MM-DD, inclusive; empty means no limit. */
  from: string;
  to: string;
  sort: PromptSort;
  page: number;
};

export const EMPTY_QUERY: PromptQuery = { q: "", student: "", tool: "", from: "", to: "", sort: "newest", page: 1 };

export const PAGE_SIZE = 10;

const isDay = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value);

/** Every word typed must appear somewhere in the entry; students and tools match exactly. */
export function filterEntries(entries: PromptEntry[], query: PromptQuery): PromptEntry[] {
  const words = query.q.toLowerCase().split(/\s+/).filter(Boolean);
  return entries.filter((entry) => {
    if (query.student && entry.student !== query.student) return false;
    if (query.tool && entry.tool !== query.tool) return false;
    if (query.from || query.to) {
      if (!isDay(entry.date)) return false;
      if (query.from && entry.date < query.from) return false;
      if (query.to && entry.date > query.to) return false;
    }
    if (!words.length) return true;
    const haystack = `${entry.date} ${entry.student} ${entry.tool} ${entry.requirement} ${entry.prompt} ${entry.output}`.toLowerCase();
    return words.every((word) => haystack.includes(word));
  });
}

/** By date, then by position in the file; entries without a real date go last either way. */
export function sortEntries(entries: PromptEntry[], sort: PromptSort): PromptEntry[] {
  const direction = sort === "newest" ? -1 : 1;
  return [...entries].sort((a, b) => {
    const dated = Number(isDay(b.date)) - Number(isDay(a.date));
    if (dated) return dated;
    if (a.date !== b.date) return a.date < b.date ? direction * -1 : direction;
    return (a.id - b.id) * direction;
  });
}

/** The distinct values of one field, alphabetical, for the filter menus. */
export function distinct(entries: PromptEntry[], key: "student" | "tool"): string[] {
  return [...new Set(entries.map((entry) => entry[key]))].sort((a, b) => a.localeCompare(b));
}

/** The two groups the timeline colours: Claude Code (the bulk of the log) and every other tool. */
export type ToolGroup = "Claude Code" | "Other tools";
export const toolGroup = (tool: string): ToolGroup => (tool.startsWith("Claude Code") ? "Claude Code" : "Other tools");

export type TimelineDay = { date: string; ids: number[] };

const DAY_MS = 86_400_000;
const nextDay = (date: string) => new Date(Date.parse(`${date}T00:00:00Z`) + DAY_MS).toISOString().slice(0, 10);

/** Every calendar day from the first prompt to the last, including days with none; entries without a real date are counted apart. */
export function buildTimeline(entries: PromptEntry[]): { days: TimelineDay[]; undated: number } {
  const byDay = new Map<string, number[]>();
  let undated = 0;
  for (const entry of entries) {
    if (!isDay(entry.date)) undated += 1;
    else byDay.set(entry.date, [...(byDay.get(entry.date) ?? []), entry.id]);
  }
  const dates = [...byDay.keys()].sort();
  const days: TimelineDay[] = [];
  if (dates.length) {
    for (let date = dates[0]; date <= dates[dates.length - 1]; date = nextDay(date)) days.push({ date, ids: byDay.get(date) ?? [] });
  }
  return { days, undated };
}
