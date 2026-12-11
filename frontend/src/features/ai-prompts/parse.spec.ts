import assert from "node:assert/strict";
import { test } from "node:test";
import { EMPTY_QUERY, buildTimeline, distinct, filterEntries, parseAiPrompts, sortEntries, toolGroup } from "./parse.ts";

const SEP = "================================================";
const FILE = [
  SEP,
  "Format that should be followed:",
  "Date: 2026-10-10",
  "Student: Student Name",
  "Tool: ChatGPT",
  "Related Requirement: FLT-22",
  "",
  "Prompt: An example.",
  "",
  "How the output was used: An example.",
  SEP,
  "Date: 2026-11-04",
  "Student: Aly",
  "Tool: Claude",
  "Related Requirement: ACC-01",
  "",
  "Prompt: Build sign-up.",
  "",
  "How the output was used: Generated tests.",
  "- first bullet",
  "",
  "A second paragraph.",
  SEP,
  "Date: 2026-11-04",
  "Student: Sara",
  "Tool: Codex",
  "Related Requirement: FLT-01",
  "",
  "Prompt: Airline profile.",
  "",
  "How the output was used: Added the form.",
  SEP,
  "Date: 2026-11-01",
  "Student: Aly",
  "Tool: Claude",
  "Related Requirement: GEN-05",
  "",
  "Prompt: Paginate lists.",
  "",
  "How the output was used: Done.",
].join("\r\n");

test("parseAiPrompts skips the format example and reads every field, with continuation lines", () => {
  const entries = parseAiPrompts(FILE);
  assert.equal(entries.length, 3);
  assert.deepEqual(entries[0], {
    id: 0,
    date: "2026-11-04",
    student: "Aly",
    tool: "Claude",
    requirement: "ACC-01",
    prompt: "Build sign-up.",
    output: "Generated tests.\n- first bullet\n\nA second paragraph.",
  });
});

test("a missing field becomes 'Not recorded'", () => {
  const [entry] = parseAiPrompts(`${SEP}\nDate: 2026-12-01\nPrompt: Only a prompt.\n`);
  assert.equal(entry.student, "Not recorded");
  assert.equal(entry.output, "Not recorded");
});

test("filterEntries needs every word, and matches students, tools and dates", () => {
  const entries = parseAiPrompts(FILE);
  const ids = (query: Partial<typeof EMPTY_QUERY>) => filterEntries(entries, { ...EMPTY_QUERY, ...query }).map((e) => e.id);
  assert.deepEqual(ids({ q: "SIGN-UP aly" }), [0]);
  assert.deepEqual(ids({ q: "sign-up sara" }), []);
  assert.deepEqual(ids({ student: "Aly" }), [0, 2]);
  assert.deepEqual(ids({ tool: "Codex" }), [1]);
  assert.deepEqual(ids({ from: "2026-11-02" }), [0, 1]);
  assert.deepEqual(ids({ to: "2026-11-03" }), [2]);
});

test("sortEntries orders by date, then by position in the file, either way", () => {
  const entries = parseAiPrompts(FILE);
  assert.deepEqual(sortEntries(entries, "newest").map((e) => e.id), [1, 0, 2]);
  assert.deepEqual(sortEntries(entries, "oldest").map((e) => e.id), [2, 0, 1]);
});

test("distinct lists each value once, alphabetically", () => {
  assert.deepEqual(distinct(parseAiPrompts(FILE), "student"), ["Aly", "Sara"]);
});

test("toolGroup puts every Claude Code model together and the rest apart", () => {
  assert.equal(toolGroup("Claude Code (Claude Opus 5.5)"), "Claude Code");
  assert.equal(toolGroup("Claude Code (Claude Sonnet 5.5)"), "Claude Code");
  assert.equal(toolGroup("Claude"), "Other tools");
  assert.equal(toolGroup("Codex"), "Other tools");
});

test("buildTimeline covers every day between the first and last prompt, empty ones too", () => {
  const entries = parseAiPrompts(FILE);
  const { days, undated } = buildTimeline(entries);
  assert.equal(undated, 0);
  assert.deepEqual(days.map((d) => d.date), ["2026-11-01", "2026-11-02", "2026-11-03", "2026-11-04"]);
  assert.deepEqual(days.map((d) => d.ids), [[2], [], [], [0, 1]]);
});

test("buildTimeline counts entries without a date apart, and handles no entries", () => {
  const [entry] = parseAiPrompts(`${SEP}\nDate: Not recorded\nPrompt: x\n`);
  assert.deepEqual(buildTimeline([entry]), { days: [], undated: 1 });
  assert.deepEqual(buildTimeline([]), { days: [], undated: 0 });
});
