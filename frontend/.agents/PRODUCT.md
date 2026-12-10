# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

- **Travelers (primary):** people in Egypt planning a trip. They sketch it day by day, then book flights and hotels that fit the plan. Guests can search and browse. Registered travelers can book, pay, build itineraries, and post.
- **Hotel and airline moderators:** each one is linked to exactly one hotel or airline. They manage inventory (rooms, availability, flights, cabins), set policies, and view their bookings.
- **Admins:** seeded accounts only, no self-registration. They manage accounts, view all bookings read-only, resolve content reports, and leave an audit trail.

Doomigo is a university software-engineering team project. Course staff grade it as a real product, using the usability criteria in GEN-14 to GEN-17. Design work aims at real travelers. It is not tuned for the demo.

## Product Purpose

Doomigo is a travel planning and booking platform. The trip plan comes first. Flights, hotels, budgets, and community sharing all hang off it. Success means a traveler can go from "someday" to a dated, day-by-day trip with its flights and hotels booked and its costs known, and can share it if they want to.

## Positioning

Itinerary-first. A traveler builds the trip as ordered days grouped by city. From a city group they search hotels for exactly those dates (ITN-25) and flights into that city (ITN-26). Public itineraries and the blog let travelers reuse and learn from each other's trips. Booking grows out of the plan; it does not replace it.

## Operating Context

- Consumer flows: search → details → booking summary → Stripe payment within a hold window (10-minute holds for hotel rooms, seat holds for flights) → confirmation with booking reference.
- Itinerary workspace: days, activities with images, budget entries per day by category, transport costs, currency conversion to the user's preferred currency, Public/Private visibility.
- Community: blog posts with tags, comments, likes, author pages, and reports.
- Provider and admin consoles: data tables, management forms, moderation queues.
- In-app notifications for booking, cancellation, and refund events.

## Capabilities and Constraints

- **Stack:** Next.js App Router frontend (`frontend/`, port 3001) and NestJS + MongoDB backend (`backend/`, port 3000). The requirements live in `docs/requirements.md`, the architecture in `docs/ARCHITECTURE.md`.
- **Money:** the platform currency is EGP (PAY-04). All prices, payments, and refunds use it. Itinerary budgets convert to the user's preferred currency (ITN-18).
- **Payments:** Stripe in test mode. Card details never reach the backend. A booking is confirmed only after the webhook verifies the payment.
- **Lifecycle:** Pending Payment → Confirmed → Completed, plus Expired and Cancelled. Refunds follow the provider's cancellation tiers.
- **Time:** flight times are shown in each airport's local time zone (GEN-06).
- **Auth:** httpOnly cookies only, with no tokens in JS-accessible storage (ACC-19). Accounts lock after 5 failed logins.
- **Lists and forms:** pages of 10 (GEN-05); field-level validation (GEN-02); confirmation before destructive actions (GEN-03); friendly empty states (GEN-04).
- **Uploads:** JPG or PNG, max 5 MB, up to 5 images per item (GEN-08).
- **Responsive:** desktop, tablet, and mobile (GEN-16).

## Brand Commitments

- **Name:** Doomigo. **Mascot:** Wingo, an aviator penguin, "a bird that can't fly, who travels anyway". Official poses are in `frontend/public/brand/wingo/`, from the expression sheet in `frontend/icons/`. Do not create new poses or alter existing ones.
- **Voice:** a seasoned travel buddy, not a tour guide. Warm but not childish, unhurried but not slow, honest rather than salesy. Plain sentences, sentence case, no emoji, no fake urgency. Playfulness drops to zero around money, identity, permissions, and errors. Wingo never speaks.
- **Tagline in use:** "A world of possibilities. One travel buddy."
- The established design system, guidelines, and tokens are recorded in `frontend/.agents/design/`. That folder is the visual authority for the frontend.

## Evidence on Hand

- Brand assets: `frontend/public/brand/` (wordmark, landscape, grain, Wingo poses).
- Seeded reference data: airports, cities, countries, and currencies (GEN-12).
- There are no real customers, testimonials, reviews, press, or usage metrics. Do not invent any. Ratings and reviews come only from completed stays (HTL-23).

## Product Principles

1. **The plan is the product.** Booking, budgeting, and sharing serve the itinerary; they never pull the traveler away from it.
2. **Honest money.** Show full prices, real refund amounts, and hold timers. Use no dark patterns or invented scarcity.
3. **Calm in the task, warmth at the edges.** Browsing can breathe and delight. Booking, paying, and moderating stay fast, direct, and plain.
4. **Every role is trusted with clarity.** Moderators and admins get efficient, exact tools. Travelers feel in control and reassured.
5. **The backend is the truth.** The UI never implies a state (confirmed, refunded, available) that the server has not confirmed.

## Accessibility & Inclusion

WCAG 2.2 AA is required: 4.5:1 text contrast, visible focus, full keyboard support, 44px targets, reflow at 320px, and reduced motion respected. Status is never shown by colour alone. The detailed checklist is in `frontend/.agents/design/10-accessibility.md`.
