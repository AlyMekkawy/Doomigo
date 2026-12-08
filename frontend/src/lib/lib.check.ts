// Assert-based self-check for the pure helpers in src/lib (no test runner in the frontend).
// Run: npm run check:lib   (Node runs the TypeScript directly)
import assert from "node:assert/strict";
import { safeNext } from "./auth.ts";
import { summariseBudget } from "./itinerary.ts";
import { formatDate, formatDateRange, formatDuration, formatLocalTime, formatMoney, formatTime, minutesBetween } from "./format.ts";

// formatMoney: minor units, currency code + grouped number, decimals only when needed.
assert.equal(formatMoney(425000, "EGP"), "EGP 4,250");
assert.equal(formatMoney(1250, "USD"), "USD 12.50");
assert.equal(formatMoney(0, "EGP"), "EGP 0");
assert.equal(formatMoney(1500, "JPY"), "JPY 1,500"); // JPY has no minor unit

// Times: an instant in an airport's zone, and a local string as written.
assert.equal(formatTime("2026-03-12T05:30:00Z", "Africa/Cairo"), "07:30");
assert.equal(formatTime("2026-03-12T05:30:00Z", "Asia/Dubai"), "09:30");
assert.equal(formatLocalTime("2026-03-12T07:30"), "07:30");

// Dates never shift with the viewer's zone.
assert.equal(formatDate("2026-03-12"), "Thu 12 Mar 2026");
assert.equal(formatDate("2026-03-12T23:30"), "Thu 12 Mar 2026");
assert.equal(formatDate("2026-03-12T23:30:00Z", "Asia/Dubai"), "Fri 13 Mar 2026");
assert.match(formatDateRange("2026-03-12", "2026-03-15"), /^12\s?–\s?15 Mar 2026$/);
assert.match(formatDateRange("2026-03-28", "2026-04-02"), /^28 Mar\s?–\s?2 Apr 2026$/);

// Durations.
assert.equal(formatDuration(275), "4h 35m");
assert.equal(formatDuration(45), "45m");
assert.equal(formatDuration(120), "2h");
assert.equal(minutesBetween("2026-03-12T05:30:00Z", "2026-03-12T06:35:00Z"), 65);

// safeNext: only same-site paths survive (ACC-10, no open redirect).
assert.equal(safeNext("/bookings"), "/bookings");
assert.equal(safeNext("/trips/42/edit?tab=budget#day-2"), "/trips/42/edit?tab=budget#day-2");
for (const unsafe of [undefined, "", "bookings", "//evil.example", "/\\evil.example", "https://evil.example", "javascript:alert(1)", "/sign-in?next=/x"]) {
  assert.equal(safeNext(unsafe), null, `should reject ${String(unsafe)}`);
}

// summariseBudget: every amount counted once, per line and currency, never converted.
{
  const day = (activities: { cost: { amountMinor: number; currency: string } | null }[], entries: { category: "FOOD" | "ACCOMMODATION"; amountMinor: number; currency: string }[]) => ({
    id: "d", dayNumber: 1, date: "2026-03-12", cityId: "cairo", notes: null,
    activities: activities.map((a, i) => ({ id: `a${i}`, title: "x", description: null, startTime: null, images: [], ...a })),
    budgetEntries: entries.map((e, i) => ({ id: `b${i}`, description: null, ...e })),
  });
  const s = summariseBudget({
    days: [
      day([{ cost: { amountMinor: 55000, currency: "EGP" } }, { cost: null }], [{ category: "ACCOMMODATION", amountMinor: 720000, currency: "EGP" }]),
      day([{ cost: { amountMinor: 3000, currency: "USD" } }], [{ category: "FOOD", amountMinor: 40000, currency: "EGP" }]),
    ],
    transportCosts: [{ id: "t", fromCityId: "cairo", toCityId: "luxor", dayId: null, mode: "FLIGHT", description: null, amountMinor: 320000, currency: "EGP" }],
  });
  assert.deepEqual(s.totals, [{ currency: "EGP", amountMinor: 1135000 }, { currency: "USD", amountMinor: 3000 }]);
  assert.deepEqual(s.lines.map((l) => l.line), ["ACCOMMODATION", "TRAVEL", "ACTIVITIES", "FOOD"]);
  assert.deepEqual(s.lines.find((l) => l.line === "ACTIVITIES")!.amounts, [{ currency: "EGP", amountMinor: 55000 }, { currency: "USD", amountMinor: 3000 }]);
  assert.deepEqual(summariseBudget({ days: [], transportCosts: [] }), { totals: [], lines: [] });
}

console.log("lib checks passed");
