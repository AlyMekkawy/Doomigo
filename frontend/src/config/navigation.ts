/**
 * Navigation for every shell. One source of truth — shells read from here, pages never hard-code nav.
 * Roles mirror backend/src/common/enums/shared.enums.ts (Role). Hiding nav is UX only:
 * the API is the authority on access (see .agents/design/13-shells-and-layouts.md).
 */
import type { IconName } from "@/src/components/ui/Icon";

export type Role = "TRAVELER" | "ADMIN" | "AIRLINE_MODERATOR" | "HOTEL_MODERATOR";
export type ManagementRole = Exclude<Role, "TRAVELER">;

export type NavItem = {
  href: string;
  label: string;
  icon: IconName;
  /** Key into the `counts` prop of a shell, e.g. open reports. */
  countKey?: string;
};
export type NavGroup = {
  /** "{provider}" is replaced with the moderator's airline/hotel name. Omit for an unlabeled group. */
  label?: string;
  items: NavItem[];
};

/** S1 Consumer — primary destinations (desktop header). */
export const CONSUMER_NAV: NavItem[] = [
  { href: "/flights", label: "Flights", icon: "plane" },
  { href: "/hotels", label: "Hotels", icon: "hotel" },
  { href: "/itineraries", label: "Itineraries", icon: "itinerary" },
  { href: "/stories", label: "Stories", icon: "blog" },
];

/** S1 Consumer — phone bottom tab bar (signed in). */
export const CONSUMER_TABS: NavItem[] = [
  { href: "/", label: "Explore", icon: "search" },
  { href: "/trips", label: "Trips", icon: "itinerary" },
  { href: "/favourites", label: "Saved", icon: "heart" },
  { href: "/notifications", label: "Inbox", icon: "bell", countKey: "notifications" },
  { href: "/account", label: "Account", icon: "user" },
];

/** S1 Consumer — account menu. "Open management" is added for non-traveler roles. */
export const ACCOUNT_MENU: NavItem[] = [
  { href: "/trips", label: "My trips", icon: "itinerary" },
  { href: "/bookings", label: "Bookings", icon: "ticket" },
  { href: "/favourites", label: "Saved", icon: "heart" },
  { href: "/stories/new", label: "Write a story", icon: "pen" },
  { href: "/account/settings", label: "Settings", icon: "settings" },
];

export const CONSUMER_FOOTER: { label: string; links: { href: string; label: string }[] }[] = [
  { label: "Explore", links: [{ href: "/flights", label: "Flights" }, { href: "/hotels", label: "Hotels" }, { href: "/itineraries", label: "Itineraries" }] },
  { label: "Community", links: [{ href: "/stories", label: "Stories" }, { href: "/stories/new", label: "Write a story" }] },
  { label: "Help", links: [{ href: "/help/booking", label: "Booking help" }, { href: "/help/cancellations", label: "Cancellations" }, { href: "/accessibility", label: "Accessibility" }] },
];

/** S4 Management — sidebar per role. */
export const MANAGEMENT_NAV: Record<ManagementRole, NavGroup[]> = {
  ADMIN: [
    { label: "Oversight", items: [
      { href: "/manage", label: "Overview", icon: "chart" },
      { href: "/manage/accounts", label: "Accounts", icon: "users" },
      { href: "/manage/bookings", label: "Bookings", icon: "ticket" },
      { href: "/manage/providers", label: "Providers", icon: "building" },
    ] },
    { label: "Moderation", items: [{ href: "/manage/reports", label: "Content reports", icon: "flag", countKey: "openReports" }] },
    { label: "Insight", items: [
      { href: "/manage/analytics", label: "Analytics", icon: "chart" },
      { href: "/manage/audit-logs", label: "Audit logs", icon: "file" },
    ] },
    { items: [{ href: "/manage/settings", label: "Settings", icon: "settings" }] },
  ],
  AIRLINE_MODERATOR: [
    { label: "{provider}", items: [
      { href: "/manage", label: "Overview", icon: "chart" },
      { href: "/manage/flights", label: "Flights", icon: "plane" },
      { href: "/manage/flight-bookings", label: "Bookings & manifests", icon: "ticket" },
    ] },
    { label: "Airline", items: [
      { href: "/manage/policies", label: "Policies", icon: "file" },
      { href: "/manage/profile", label: "Airline profile", icon: "settings" },
    ] },
  ],
  HOTEL_MODERATOR: [
    { label: "{provider}", items: [
      { href: "/manage", label: "Overview", icon: "chart" },
      { href: "/manage/rooms", label: "Rooms & availability", icon: "hotel" },
      { href: "/manage/reservations", label: "Reservations", icon: "ticket" },
      { href: "/manage/reviews", label: "Reviews", icon: "star", countKey: "unansweredReviews" },
    ] },
    { label: "Hotel", items: [
      { href: "/manage/policies", label: "Policies", icon: "file" },
      { href: "/manage/profile", label: "Hotel profile", icon: "settings" },
    ] },
  ],
};

export const ROLE_LABEL: Record<Role, string> = {
  TRAVELER: "Traveler",
  ADMIN: "Admin",
  AIRLINE_MODERATOR: "Airline moderator",
  HOTEL_MODERATOR: "Hotel moderator",
};

/** Active when the path equals the href or is nested under it ("/manage" only matches exactly). */
export function isActive(pathname: string, href: string): boolean {
  if (href === "/" || href === "/manage") return pathname === href;
  return pathname === href || pathname.startsWith(href + "/");
}
