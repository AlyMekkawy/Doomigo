# Doomigo end-to-end test workflow

A manual checklist that covers every action on the site for each role: guest, traveller, airline moderator, hotel moderator and admin. Run the roles in the order below on a freshly seeded database and tick each check as it passes. Every check names the requirement it proves (for example ACC-01), so a failure maps straight to [requirements.md](requirements.md); page IDs such as C-13 refer to [FRONTEND_PAGES.md](FRONTEND_PAGES.md).

## How to use this workflow

### Environment

1. Backend: fill `backend/.env` from `.env.example`, then run `npm run seed:testing` (the base seed plus the test data below) and start the API. For a clean start, drop the database first: the seed creates every collection and index the app uses.
2. Leave `SMTP_HOST` empty. Emails (verification, password reset, notifications) then go to an Ethereal test inbox, and the backend log prints a preview link for each one.
3. Set the Stripe **test-mode** keys and run `stripe listen --forward-to localhost:3000/api/payments/webhook`. Without the listener, payments never confirm.
4. Frontend: run it on http://localhost:3001 (the `APP_URL` in the emails).
5. Use two browsers (or one normal and one private window) so two roles can be signed in at once.

### Test accounts

| Role | Account | Password | Lands on |
| --- | --- | --- | --- |
| Guest | none (signed out) | none | `/` |
| Traveller | `traveler@doomigo.test`, plus the new account made in the Guest section | `SEED_DEMO_PASSWORD` | `/` |
| Airline moderator | `airline.mod@doomigo.test` | `SEED_DEMO_PASSWORD` | `/manage` |
| Hotel moderator | `hotel.mod@doomigo.test` | `SEED_DEMO_PASSWORD` | `/manage` |
| Admin | `SEED_ADMIN_EMAIL` | `SEED_ADMIN_PASSWORD` | `/manage` |

All seeded accounts use `SEED_DEMO_PASSWORD` and start verified. `npm run seed:testing` also adds:

| Data | Used by |
| --- | --- |
| Moderators for the remaining base providers: `zt.mod@` (Test Sky Airlines), `dubai.mod@` (Marina Test Suites), `paris.mod@` (Rive Gauche Test Inn) | Moderators: access between roles |
| Two empty providers, Testing Wings (airline TW) and Testing Lodge (hotel in Cairo), with moderators `wings.mod@` and `lodge.mod@` who must change their password at first sign-in | Moderators: first sign-in and set-up; Admin: Providers (deactivate these, not the base ones) |
| `deactivate.me@doomigo.test`, a throwaway traveller | Traveller: Deactivate account |
| `suspend.me@doomigo.test`, a traveller to suspend and reset | Admin: Accounts |
| `filler01` to `filler10@doomigo.test`, so accounts span two pages | Admin: Accounts |
| 12 published stories, a day apart, tagged from cairo, dubai, food, budget, family, beaches | Guest: Stories |
| "Test draft (never public)", a draft by the main traveller | Guest and Traveller: Stories |
| "Private test trip (owner only)", owned by the main traveller | Access checks |
| 13 Cairo to Dubai flights on the day 7 days from today (DG101, DG7001 to DG7012) | Guest: Flight search pagination and sorting |
| DG7099, 8 days from today, 1 Economy and 1 Business seat | Traveller: the last-seat race |
| DG7098, yesterday, Departed | Flight search must not list it; moderators can't edit it |
| Two Completed stays for the main traveller (references `TSTCP0` at Nile View, `TSTCP1` at Marina) | Traveller: Hotel reviews |

### Stripe test cards

Use any future expiry date, any 3-digit CVC and any postcode.

| Card number | Result |
| --- | --- |
| 4242 4242 4242 4242 | Payment succeeds |
| 4000 0000 0000 0002 | Card declined |
| 4000 0025 0000 3155 | Asks for 3-D Secure authentication |

### Run order

The roles depend on each other's data, so run them in this order:

1. Guest: browse, then create the new traveller account.
2. Admin, setup part only: create a new airline and a new hotel, then a moderator for each. To skip this, use the seeded Testing Wings and Testing Lodge moderators instead.
3. Airline moderator and hotel moderator: set up profile, policies, flights and rooms, on Testing Wings and Testing Lodge or on the providers made in step 2.
4. Traveller: plan trips, write stories, book and pay for those flights and rooms.
5. Airline and hotel moderators again: check bookings, then change and cancel a flight.
6. Traveller again: notifications, refunds, cancellations, reviews, reports.
7. Admin, the rest: reports, suspensions, provider deactivation, audit logs.
8. Checks for every role.

### Recording results

- Tick a check only when everything it describes happened.
- On a failure, record the steps, what you expected, what you saw, and a screenshot. Note the browser and screen size.
- Unless a check says otherwise, every form must also show field-level errors for bad input (GEN-02), every list must show a friendly empty state (GEN-04), and every delete or cancel must ask for confirmation first (GEN-03).

## Guest (signed out)

A guest can browse and search everything public. Any attempt to book, like, comment, review, report, save or clone must send them to sign in and then back to where they were.

### Home and navigation

- [ ] Home (`/`) loads with no errors in the browser console. Every header and footer link opens the right page. (GEN-14)
- [ ] Browser Back returns to the previous page with its search inputs still filled. (GEN-14)
- [ ] Opening a made-up URL (for example `/stories/abc`) shows a not-found page, not a crash.

### Flight search (`/flights`)

- [x] One-way search: pick departure and arrival airports from the airport picker, a date and 1 adult. Results show only Scheduled flights on that local date with enough seats. (FLT-11)
- [ ] Typing a city or airport that isn't in the airport list offers no match. You can't search without a valid airport. (FLT-02)
- [ ] Round trip: results show outbound and return lists; pick one of each to continue. (FLT-12)
- [ ] Passengers: 0 adults is rejected; more infants than adults is rejected; children and infants are accepted. (FLT-12)
- [ ] Price filter: a min and max narrow the results and keep the other criteria. Min greater than max shows an error. (FLT-15)
- [ ] Sort by price, by duration and by departure time; check the order is actually right. (FLT-15)
- [ ] Times shown are each airport's local time; check one flight across time zones. (GEN-06)
- [ ] More than 10 results paginate at 10 per page. (GEN-05)
- [ ] A search with no matching flights shows a friendly empty state. (GEN-04)
- [ ] Copy the results URL into a new tab: the same search and results load. (C-02)

### Flight details (`/flights/[id]`)

- [ ] Shows airline, flight number, airports, local departure and arrival, duration, every cabin with price, seats left and baggage allowance, and the cancellation policy. (FLT-17)
- [ ] Book: as a guest, you are sent to sign in, and after signing in you land back on the booking step. (ACC-10)

### Hotel search and details (`/hotels`)

- [ ] Search by city, then by country, with check-in, check-out, guests and rooms (default 1). Only hotels with enough free rooms for the whole stay appear. (HTL-11)
- [ ] Check-out on or before check-in is rejected. (HTL-11)
- [ ] Filter by min/max price per night and by minimum rating; unrated hotels disappear when a rating filter is set. Sort by price and by rating. (HTL-12)
- [ ] Hotel page shows profile, photos, amenities, check-in/out times, cancellation policy, average rating, number of ratings and reviews (newest first, paginated). (HTL-02, HTL-24)
- [ ] With dates, the hotel page lists free rooms with type, beds, max occupancy, price per night and stay total. (HTL-15)
- [ ] Reserve, save and report a review each send a guest to sign in and back. (ACC-10)

### Public itineraries (`/itineraries`)

- [ ] Keyword search matches title, country and city. (ITN-21)
- [ ] Filter by min/max days and by country or city. (ITN-21)
- [ ] Open one: author, days grouped by city, activities and budget are shown read-only. (ITN-21)
- [ ] Clone, save and report each send a guest to sign in and back. (ACC-10)
- [ ] A private itinerary's URL shows not found to a guest. (ACC-11)

### Stories (`/stories`)

- [ ] The list is paginated and shows only published posts. (BLG-02)
- [ ] Click a tag chip: only posts with that tag are listed. (BLG-08)
- [ ] Keyword search matches title, tags and author name. Results are ordered by likes + comments, newest first on ties. No match shows "no results". (BLG-09)
- [ ] A story page shows title, author link, date, body, tags, images, like count and comments in time order. (BLG-02)
- [ ] Like, comment and report each send a guest to sign in and back. (ACC-10)
- [ ] The author link opens the author page: name, join date, published posts and public itineraries only. (BLG-12)
- [ ] A draft's URL shows not found to a guest.

### Create an account (`/register`)

- [ ] Each of these is rejected with an inline error: an invalid email, an email that already exists (try `traveler@doomigo.test`), a 7-character password, a password with no digit, a password with no letter, an unticked terms checkbox. (ACC-01)
- [ ] A valid form creates the account and shows "check your inbox". (ACC-01, ACC-02)

### Verify email (`/verify-email`)

- [ ] The verification email arrives in Ethereal (preview link in the backend log). Its link verifies the account and shows success. (ACC-02)
- [ ] Opening the same link again, or a link with a changed token, shows an error with a resend button. (ACC-02)
- [ ] Resend twice in quick succession: the second is refused with a wait time. (ACC-02)

### Sign in (`/sign-in`)

- [ ] A wrong password and an unknown email both show the same generic "invalid email or password". (ACC-04)
- [ ] Five wrong passwords in a row lock the account for 15 minutes with a message showing when it unlocks. The right password is refused during the lock. (ACC-05)
- [ ] After the lock, a successful sign-in resets the counter: four wrong attempts then a right one does not lock. (ACC-05)
- [ ] Each role lands on its home: the traveller on `/`, staff on `/manage`. (ACC-04)

### Forgot and reset password (`/forgot-password`)

- [ ] A registered email and an unknown email get the same neutral message. Only the registered one receives an email. (A-04)
- [ ] The reset link sets a new password that follows the password rules; then sign in with it. The old password no longer works. (ACC-07)
- [ ] Reusing the reset link, or a tampered one, shows an error that links to forgot password. (A-05)
- [ ] New password and confirmation that don't match are rejected. (A-05)

## Traveller

Sign in as the new account from the Guest section, and use `traveler@doomigo.test` whenever a second traveller is needed. Keep account deactivation for the very end, on a throwaway account.

### Account settings (`/account/settings`)

- [ ] Edit name, phone and preferred currency and save. Reload: the changes are kept. A phone not in +country format is rejected and nothing is saved. (ACC-09)
- [ ] Change password: a wrong current password is refused; a new one that breaks the rules is refused; a valid change lets you sign in with the new password only. (ACC-08)
- [ ] Sign out: you are signed out, and Back does not show a signed-in page. (ACC-06)
- [ ] Stay idle for 30 minutes, then act: you are asked to sign in again. (ACC-06)

### Trips and the planner (`/trips`)

- [ ] Create a trip: title is required and capped at 100 characters; at least one country and a start date are required. It starts Private and opens in the planner. (ITN-01)
- [ ] My trips lists title, countries, start date, days and visibility, most recently updated first. (ITN-03)
- [ ] Add days and set each day's city from the city list and a note. Dates follow from the start date. A 61st day is refused. (ITN-05)
- [ ] Consecutive days in one city show as a single group with a day count and budget subtotal. A day with no city is not allowed. (ITN-09)
- [ ] Move a day up and down with the mouse and with the keyboard (Move up / Move down in the day menu). Days renumber and dates and groups update. (ITN-08)
- [ ] Delete a day after confirming: the remaining days renumber and totals recalculate. (ITN-07)
- [ ] Add, edit and delete an activity with name, description, optional time and optional cost. (ITN-10)
- [ ] Attach images to an activity: JPG and PNG up to 5 MB are accepted, up to 5 images. A GIF, a 6 MB file and a 6th image are each rejected with an error. Remove an image. (ITN-12, GEN-08)
- [ ] Add, edit and delete budget entries for food, accommodation, transport and activities. A negative amount is rejected. The total is broken down by category and by day and includes activity costs. (ITN-14)
- [ ] Add, edit and delete a transport cost (mode, from city, to city, amount, currency, day). It shows between the city groups. (ITN-16)
- [ ] Budget shows in your preferred currency with the exchange-rate date. Change the preferred currency in settings: the budget converts. (ITN-18)
- [ ] Find hotels on a city group opens hotel search with check-in = the group's first day and check-out = the day after its last day. (ITN-25)
- [ ] Flights to the first city opens flight search with the start date and the last day's date filled in. (ITN-26)
- [ ] Edit the trip's title, countries and start date: dates shift. The save status shows Saving then Saved. (ITN-01)
- [ ] Set the trip Public: it appears in public itinerary search and on your author page. Set it Private: it disappears at once. (ITN-20)
- [ ] As the second traveller, open the public trip: it is read-only. Clone it: the copy is in your trips with all days, activities and budget, and is Private. (ITN-21)
- [ ] As the second traveller, open a private trip's planner URL: not found or no access. (ACC-11)
- [ ] Delete a trip after confirming: it leaves My trips and public search. (ITN-01)

### Stories (`/stories/new`, `/stories/mine`)

- [ ] Save a draft with title and body only. It appears in My stories as a draft and nowhere public. (BLG-01, BLG-03)
- [ ] Title or body empty is refused. (BLG-01)
- [ ] Add tags: a 6th tag and a 31-character tag are refused. (BLG-08)
- [ ] Add up to 5 images under the upload rules, then remove one. (BLG-10, GEN-08)
- [ ] Link one of your trips to the story. (W-02)
- [ ] Publish: the story appears in `/stories`, in search and on your author page. (BLG-01)
- [ ] Edit the published story: the public page shows the change straight away, not a cached copy. (BLG-04)
- [ ] My stories shows title, status, date, like count and comment count. (BLG-03)
- [ ] Delete a story after confirming: its public URL shows not found straight away. (BLG-04)
- [ ] As the second traveller, open your draft's edit URL: refused.

### Likes and comments (on any story)

- [ ] Like: the count goes up by one; like again removes it. Reload: the state is kept. (BLG-06)
- [ ] Comment: an empty comment and a 501-character comment are refused; a counter shows the limit. Comments show in time order. (BLG-05)
- [ ] Edit and delete your own comment (delete asks first). You have no edit or delete on someone else's comment. (BLG-07)

### Book a flight

- [ ] From search or flight details, continue to Passengers. Enter each passenger's full name, date of birth and passport/ID. A date of birth that doesn't match the passenger type (adult, child, infant) is refused. (FLT-19, FLT-12)
- [ ] Add extra bags per passenger: the price updates, and going past the airline's maximum is refused. (FLT-19, FLT-08)
- [ ] Continue: seats are held, the booking is Pending Payment, and a 10-minute hold countdown is shown. (FLT-22)
- [ ] Seats: pick a seat for each passenger on each flight (outbound and return). Infants have no seat. Taken seats are disabled. (FLT-28)
- [ ] Review: flight, passengers, bags and total are shown. Payment is blocked until the policies box is ticked. (FLT-21, PAY-02)
- [ ] Pay with the declined card: an error shows and you can retry. Pay with 4242: the confirmation page shows the booking reference. (PAY-01)
- [ ] Pay with the 3-D Secure card and complete the check: it confirms. Fail the check: it does not. (PAY-01)
- [ ] A confirmation notification arrives, and the e-ticket PDF downloads with the right details. (FLT-23)
- [ ] Start another booking and let the 10-minute hold run out: the booking becomes Expired, payment is refused and the seats return to the search results. (FLT-22, GEN-11)
- [ ] Two travellers in two browsers both try to book the last seat: only one succeeds. (FLT-22)

### Book a hotel

- [ ] On a hotel page with dates, select two rooms and assign adults and children to each. A reservation with no adult, or a room over its occupancy, is refused. The total is nights × price summed over rooms. (HTL-16)
- [ ] Reserve: all rooms are held together for 10 minutes. (HTL-18)
- [ ] Review shows rooms, guests, total, check-in/out times and the cancellation policy; payment is blocked until the policy box is ticked. (PAY-02, HTL-09)
- [ ] Pay: confirmation shows the reference and a notification arrives. (HTL-17)
- [ ] Two travellers try to reserve the same room for overlapping dates: the second is refused and nothing of theirs is held. (HTL-18)
- [ ] Let a hotel hold expire: the reservation becomes Expired and the rooms are free again. (HTL-18)

### My bookings and booking details (`/bookings`)

- [ ] Tabs Upcoming, Past and Cancelled, and the type filter (all, flights, hotels), each list the right bookings. (FLT-25, HTL-20)
- [ ] Flight details show reference, flights, passengers, cabin, seats and status; hotel details show rooms, dates, guests and total. (FLT-25, HTL-20)
- [ ] A Pending Payment booking shows Continue to payment, which works while the hold lasts. (C-13)
- [ ] Change seats on a confirmed flight booking. (FLT-28)
- [ ] Change flight: pick a segment and a new flight. The old and new price and the difference are shown; if more is due, you are sent to pay. (T-05)
- [ ] Link a booking to one of your trips: it shows in the planner's Bookings tab. (C-13)
- [ ] As the second traveller, open your booking's URL: refused. (ACC-11)

### Cancellations and refunds

- [ ] Cancel a confirmed flight booking: the exact refund and the tier used are shown before you confirm. After confirming: status Cancelled, seats back in search, refund shown as Pending then Refunded, and a notification. (FLT-26, FLT-09, PAY-03)
- [ ] Check the refund amount by hand against the airline's tiers for the days left. With no tier matching, the refund is 0. (FLT-09)
- [ ] Cancel a round-trip booking: it is cancelled as a whole using the outbound flight's tier. (FLT-12)
- [ ] Cancel a hotel reservation before check-in: the refund follows the hotel's tiers on the full total, and all rooms are released. There is no option to cancel one room. (HTL-21, HTL-10)
- [ ] A departed flight or a past check-in cannot be cancelled. (FLT-26, HTL-21)

### Hotel reviews

- [ ] Open the seeded stay `TSTCP0`: it shows Completed. Leave a rating 1–5 and a review; a 1001-character review is refused. (HTL-23)
- [ ] Only one review per reservation: a second is not offered. Edit it, then delete it. The hotel's average and count update each time. (HTL-23)
- [ ] A reservation that isn't Completed offers no review. (HTL-23)

### Saved (`/favourites`)

- [ ] Save a hotel and a public itinerary from their pages. Both appear in Saved, filterable by type. (C-15)
- [ ] Remove one: it disappears at once, and Undo brings it back. (C-15)

### Notifications (`/notifications`)

- [ ] The unread count in the header matches the list. Booking confirmations, cancellations, refunds and schedule changes all appear. (GEN-01)
- [ ] Open one: it links to its booking. Mark one as read, then mark all as read: the count reaches 0. (GEN-01)

### Reports

- [ ] Report a story, a comment, a hotel review and a public itinerary, each with a reason. (GEN-09)
- [ ] Report the same item again: refused or not offered. (GEN-09)

### Deactivate account (do this last, on a throwaway account)

- [ ] With an upcoming confirmed booking, deactivation is refused with an explanation. (ACC-12)
- [ ] Cancel that booking, then deactivate after confirming: you are signed out and can't sign in. Your stories and public trips are gone; your comments and reviews show "Deleted user". (ACC-12)

## Airline and hotel moderators

Each moderator manages exactly one airline or hotel. Run each part as the moderator the admin just created (or `wings.mod@` and `lodge.mod@`), then repeat the access checks with another seeded moderator to confirm neither can touch the other's data.

### First sign-in (both roles)

- [ ] Sign in with the temporary password the admin set: you are made to set a new password that follows the rules before going on. (ACC-13, ACC-07a)
- [ ] Staff settings (`/manage/settings`): edit name, phone and currency, and change password. There is no deactivate option. (M-09)
- [ ] The overview (`/manage`) shows your own upcoming bookings or reservations only. (M-01)

### Airline profile and policies

- [ ] Profile (`/manage/profile`): edit name, code and logo. One logo only; the upload rules apply. (FLT-01, GEN-08)
- [ ] Baggage policy (`/manage/policies`): set the extra-bag price (> 0) and the maximum extra bags per passenger (≥ 0). 0 or negative prices are refused. (FLT-08)
- [ ] Cancellation tiers: add tiers with days-before-departure and refund %. A duplicate threshold, a negative threshold and a refund over 100% are each refused inline. (FLT-09)

### Flights (`/manage/flights`)

- [ ] Create a flight with number, airports and local departure and arrival times. Each of these is refused: the same airport twice, arrival not after departure, a departure in the past, a duplicate flight. (FLT-03)
- [ ] Overnight and cross-time-zone flight: times entered in local time show correctly on the public flight page. (FLT-03, GEN-06)
- [ ] Add cabins from Economy, Premium Economy, Business and First, each once, with seats > 0, price > 0 and a baggage allowance. A second Economy cabin is refused. (FLT-04)
- [ ] The new flight appears in public search. (FLT-11)
- [ ] Flight list: Scheduled tab is soonest first; Departed, Cancelled and All are newest first. Columns show route, local departure, status and seats left per cabin. (M-10)
- [ ] Edit times, prices and seat counts. Seats below those already booked or held are refused. A price change doesn't change existing bookings' totals. (FLT-05)
- [ ] After a traveller books, the airports can no longer be changed. (FLT-05)
- [ ] Change the departure time of a booked flight: the traveller gets a schedule-change notification. (FLT-05, GEN-01)
- [ ] Cancel a scheduled flight after confirming: it leaves search, every confirmed booking becomes Cancelled with a 100% refund, holds are released, and passengers are notified. (FLT-06, PAY-03)
- [ ] Departed and cancelled flights are not editable. (FLT-30)
- [ ] Flight manifest (`/manage/flights/[id]/bookings`): **this page is not built yet**; record it as blocked. When it exists: bookings with reference, passenger names, cabin, seats and status, seats left per cabin, and a CSV export of passengers. (FLT-29)

### Hotel profile and policies

- [ ] Profile (`/manage/profile`): edit name, address, city and country, description, star class, amenities, and photos (up to 5, upload rules apply). (HTL-01, GEN-08)
- [ ] Policies: set check-in and check-out times; they show on the hotel page and in the booking review. (HTL-09)
- [ ] Cancellation tiers by days before check-in, with the same validation as the airline tiers. (HTL-10)

### Rooms and availability (`/manage/rooms`)

- [ ] Add a room: number or name, type, beds, occupancy ≥ 1, price > 0, photos. A duplicate room number in the same hotel is refused. (HTL-03)
- [ ] Set bookable date ranges; overlapping ranges are refused. The room then appears in public hotel search for those dates. (HTL-04)
- [ ] Edit beds, occupancy, price and availability. Removing availability on dates with a confirmed reservation is refused. A price change doesn't change existing reservations. (HTL-05)
- [ ] Calendar: pick a date range and a room type. Each night shows Available, Booked (with the reservation reference, linking to it), Held, or Blocked (with the reason). Previous and next move by two weeks. (HTL-08)
- [ ] Block free nights with a reason. Blocking nights that overlap a confirmed or pending reservation is refused with an inline error. Blocked nights leave public search. (HTL-06)
- [ ] Deactivate a room: it leaves search. Deactivating one with a confirmed or pending reservation is refused. (HTL-06)
- [ ] Delete a room that was never reserved: it goes. A room that was ever reserved offers no delete. (HTL-06)

### Reservations and reviews

- [ ] Reservations (`/manage/reservations`): guest, dates, rooms and status for your hotel only. Searching by reference finds one reservation. (HTL-22)
- [ ] Reviews (`/manage/reviews`): unanswered reviews first. Reply to one; the reply shows on the public hotel page. (M-18)

### Access between roles

- [ ] The airline moderator can't open any hotel page in `/manage`, and the hotel moderator can't open flight pages. Each sees a no-access message. (ACC-11)
- [ ] Neither moderator can open `/manage/accounts`, `/manage/reports`, `/manage/audit-logs` or `/manage/providers`. (ACC-11)
- [ ] A moderator opens another airline's flight or another hotel's room by URL: refused. (ACC-11)
- [ ] A moderator opens `/bookings` or a checkout page: told that booking is for traveller accounts. (T-05)

## Admin

The admin account comes only from seeding: there is no way to register as an admin (ACC-18). Do the setup part before the moderators start, and the rest after travellers have booked, written and reported.

### Setup: providers and moderators

- [ ] Providers (`/manage/providers/new`): create an airline (name, code, logo) and a hotel (name, address, city and country, photos and so on). The form changes its fields by type. Both appear in the providers list. (FLT-01, HTL-01)
- [ ] New moderator (`/manage/accounts/new`): create an airline moderator and a hotel moderator, each linked to exactly one of the new providers, with a temporary password. A duplicate email is refused. (ACC-13)

### Accounts (`/manage/accounts`)

- [ ] The list shows name, email, role, status and registration date, 10 per page. Search by name and by email; filter by role and by status. (ACC-14, GEN-05)
- [ ] Suspend a traveller after confirming: they can't sign in and see "account suspended". Their bookings stay valid and their content stays visible. Reactivate: they can sign in again. (ACC-16, ACC-04)
- [ ] Suspend a moderator: they can't sign in and get a notification. Reactivate them. (ACC-15)
- [ ] Reset a traveller's password: the temporary password is shown once. Signing in with it forces a new password. (ACC-07a)

### Providers (`/manage/providers`)

- [ ] Deactivate the airline after confirming (the dialog explains the effect): its flights leave search and can't be booked; existing confirmed bookings stay valid. Affected parties are notified. Reactivate: flights return. (ACC-15)
- [ ] Do the same with the hotel. (ACC-15)

### Content reports (`/manage/reports`)

- [ ] The open reports from the Traveller section are all listed, with target, reason and reporter. (GEN-10)
- [ ] Dismiss one: it closes and the content stays. (GEN-10)
- [ ] Hide a story: signed out, its page shows not found straight away (not after minutes); its author and admins can still see it. (GEN-10)
- [ ] Delete a reported comment after confirming: it disappears from the story page straight away. (GEN-10)
- [ ] Hide a hotel review and a public itinerary: each vanishes from public pages and stays visible to its author. (GEN-10)
- [ ] After a decision, the next report opens. J and K move between reports. (M-07)

### All bookings (`/manage/bookings`)

- [ ] A read-only list of every flight and hotel booking: reference, user, provider, dates, amount, status. Filter by type, status and date range. Open one: no edit or cancel actions. (ACC-17)

### Audit logs (`/manage/audit-logs`)

- [ ] Every suspension, reactivation, provider deactivation, password reset, hide and delete you did above has an entry with actor, action, target and time. (GEN-07)
- [ ] The filters narrow the list correctly. (GEN-07)

### Overview and analytics (`/manage`, `/manage/analytics`)

- [ ] Overview shows the last 30 days' summary, the open reports count and the newest bookings. (M-01)
- [ ] Analytics: filter by dates, provider type, status and provider. Revenue kept = totals minus refunds; check it by hand against the bookings and refunds you made. (M-02)
- [ ] The paid, pending and cancelled bar is readable without colour (hatching and labels). The provider table is sorted by revenue and paginated. (M-02)

### Admin limits

- [ ] The admin can't book: checkout pages say booking is for traveller accounts.
- [ ] Staff settings work as for moderators, with no deactivate option. (M-09)

## Checks for every role

Run these once the role sections pass, sampling at least one page from each area (public, traveller, checkout, management).

### Security and sessions

- [ ] In the browser dev tools, Local Storage and Session Storage hold no tokens or passwords. The auth cookies are marked HttpOnly, Secure and SameSite. (ACC-19)
- [ ] Signed in as a traveller, open every `/manage` URL from the Admin and Moderator sections: each is refused. (ACC-11)
- [ ] Sign out in one tab: the other tab is signed out on its next action. (ACC-06)

### Data freshness

- [ ] Two browsers: a traveller has a story open while its author edits it. A reload shows the new text. (BLG-04)
- [ ] Booking a seat or room in one browser updates seats left or availability in another's search after reload. (FLT-11, HTL-11)

### Feedback and errors

- [ ] Every button that saves or loads shows a loading state, and then success or an error. (GEN-16)
- [ ] Stop the backend and use the site: pages show a clear error with a retry, not a blank page or a crash. Start it again and retry: it recovers. (GEN-16)
- [ ] Cancel or Back on a form doesn't lose data elsewhere (for example, the search you came from). (GEN-14)
- [ ] All prices, payments and refunds use the one platform currency. (PAY-04)

### Screen sizes

- [ ] Repeat the main journey at 375 px (phone), 768 px (tablet) and 1440 px (desktop): sign in, search, book a flight, open My bookings, open the planner. Nothing overlaps, is cut off or scrolls sideways (the seat map may). (GEN-16)
- [ ] The planner's three columns stack on a phone and its segment switcher changes panels. (W-01)

### Keyboard and accessibility

- [ ] Use the whole booking flow with the keyboard only. Focus is always visible and the order is logical. (GEN-15)
- [ ] Every seat in the seat map has a spoken label such as "Seat 14A, window, free". Calendar nights in Rooms have text labels too. (T-02, M-15)
- [ ] Dialogs trap focus, close on Escape and return focus to the button that opened them. (GEN-03)

### Consistency

- [ ] Buttons, forms, tables, colours and spacing look the same across public, checkout and management pages. Note any page that looks out of place. (GEN-17)
