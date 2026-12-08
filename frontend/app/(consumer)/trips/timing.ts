// C-11 · When a trip happens, worked out from its start date and day count (no extra API field).

const DAY = 86_400_000;
const at = (date: string) => Date.parse(`${date}T00:00:00Z`);

/** "2027-01-12" plus n days, as YYYY-MM-DD. */
export const addDays = (date: string, n: number) => new Date(at(date) + n * DAY).toISOString().slice(0, 10);

/** The trip's last day (its start day when it has no days yet). */
export const lastDay = (startDate: string, dayCount: number) => (dayCount > 0 ? addDays(startDate, dayCount - 1) : startDate);

/** "In 3 months", "Under way", "Past trip"…: how soon the trip is, for the card's overline. */
export function timing(startDate: string, dayCount: number, today: string): string {
  if (lastDay(startDate, dayCount) < today) return "Past trip";
  if (startDate < today) return "Under way";
  const days = Math.round((at(startDate) - at(today)) / DAY);
  if (days === 0) return "Starts today";
  if (days === 1) return "Starts tomorrow";
  if (days < 14) return `In ${days} days`;
  if (days < 60) return `In ${Math.round(days / 7)} weeks`;
  const months = Math.round(days / 30);
  return months < 12 ? `In ${months} months` : months < 18 ? "In a year" : `In ${Math.round(months / 12)} years`;
}
