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

/** S1 Consumer — what anyone can do: book, or find ideas. Labels say the action, not the section. */
export const CONSUMER_NAV: NavItem[] = [
  { href: "/flights", label: "Book a flight", icon: "plane" },
  { href: "/hotels", label: "Book a hotel", icon: "hotel" },
  { href: "/itineraries", label: "Browse itineraries", icon: "globe" },
  { href: "/stories", label: "Stories", icon: "blog" },
];

/** S1 Consumer — a traveler's own things, shown before CONSUMER_NAV once signed in. */
export const TRAVELER_NAV: NavItem[] = [
  { href: "/trips", label: "My itineraries", icon: "itinerary" },
  { href: "/bookings", label: "My bookings", icon: "ticket" },
];

/** S1 Consumer — phone bottom tab bar (signed in). */
export const CONSUMER_TABS: NavItem[] = [
  { href: "/", label: "Explore", icon: "search" },
  { href: "/trips", label: "Itineraries", icon: "itinerary" },
  { href: "/favourites", label: "Saved", icon: "heart" },
  { href: "/notifications", label: "Inbox", icon: "bell", countKey: "notifications" },
  { href: "/account/settings", label: "Account", icon: "user" },
];

/** S1 Consumer — account menu. "Open management" is added for non-traveler roles. */
export const ACCOUNT_MENU: NavItem[] = [
  { href: "/trips", label: "My itineraries", icon: "itinerary" },
  { href: "/bookings", label: "Bookings", icon: "ticket" },
  { href: "/favourites", label: "Saved", icon: "heart" },
  { href: "/stories/mine", label: "My stories", icon: "blog" },
  { href: "/stories/new", label: "Write a story", icon: "pen" },
  { href: "/account/settings", label: "Settings", icon: "settings" },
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
      // Each flight in the list links to its manifest (M-12), so bookings live there too.
      { href: "/manage/flights", label: "Flights & manifests", icon: "plane" },
    ] },
    { label: "Airline", items: [
      { href: "/manage/policies", label: "Policies", icon: "file" },
      { href: "/manage/profile", label: "Airline profile", icon: "building" },
    ] },
    // M-09: the moderator's own profile and password, last as in the admin menu.
    { items: [{ href: "/manage/settings", label: "Settings", icon: "settings" }] },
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
      { href: "/manage/profile", label: "Hotel profile", icon: "building" },
    ] },
    { items: [{ href: "/manage/settings", label: "Settings", icon: "settings" }] },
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

// Staff accounts belong to a company, not a traveler (ACC-04 lists the roles apart): they can read
// public pages, but a traveler's own areas send them to their management equivalent.
const TRAVELER_AREAS = ["/trips", "/bookings", "/favourites", "/stories/mine", "/stories/new"];

/** Where a signed-in staff account goes instead of `pathname`, or null if it may stay. UX only: the API decides. */
export function staffDestination(pathname: string): string | null {
  if (pathname === "/") return "/manage";
  if (isActive(pathname, "/notifications")) return "/manage/notifications";
  if (isActive(pathname, "/account")) return "/manage/settings";
  if (TRAVELER_AREAS.some((area) => isActive(pathname, area)) || /^\/stories\/[^/]+\/edit$/.test(pathname)) return "/manage";
  return null;
}
