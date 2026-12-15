# Technical interview questions

How Doomigo works and why, asked the way a senior engineer would ask. Cover the answer, say yours out loud, then compare. Citations point to the `main` branch. Where the code does not record a reason, the answer says "likely".

## A. Concurrency and inventory

**1. Two travellers try to buy the last seat at the same moment. What stops both succeeding?**
The update itself carries the condition `seatsAvailable >= n` and decrements in the same write. The second update matches nothing, and the API answers 409 `INSUFFICIENT_INVENTORY`.
Source: [backend/src/modules/flights/flights.service.ts:1972](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/flights/flights.service.ts#L1972)

**2. Why not read the seat count, check it, then write?**
Both requests can read "1 left" before either writes. A transaction around it still works through write conflicts and retries, but the conditional filter states the rule where the change happens.

**3. Why track `heldCount` separately from `seatsAvailable`?**
It separates seats waiting for payment from seats sold. Releasing is conditional on `heldCount >= n`, so a release can never invent seats; it throws instead.
Source: [backend/src/modules/flights/flights.service.ts:2006](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/flights/flights.service.ts#L2006)

**4. A hotel booking needs 3 rooms for 4 nights and one night of one room is taken. What happens?**
Inside one transaction, only `AVAILABLE` nights flip to `HELD`. If the number changed is not rooms times nights (12), it throws and the transaction rolls all of them back.
Source: [backend/src/modules/hotel-bookings/hotel-checkout.service.ts:1100](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/hotel-bookings/hotel-checkout.service.ts#L1100)

**5. A hold ran out 20 seconds ago and the cron has not run. Is the room free?**
Yes. Search treats a `HELD` night with a past `heldUntil` as free, and booking releases ended holds before it tries to claim them. The cron is cleanup, not the source of truth for hotels.
Source: [backend/src/modules/hotels/hotels.service.ts:488](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/hotels/hotels.service.ts#L488), [backend/src/modules/hotel-bookings/hotel-checkout.service.ts:1041](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/hotel-bookings/hotel-checkout.service.ts#L1041)

**6. Why is a seat assignment its own collection rather than a field on the passenger?**
A unique index on flight, cabin and seat makes "one seat, one passenger" a database rule across all bookings. A duplicate key becomes `SEAT_TAKEN`. An embedded field cannot be unique across documents this way.
Source: [backend/src/modules/flight-bookings/schemas/flight-seat-assignment.schema.ts:50](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/flight-bookings/schemas/flight-seat-assignment.schema.ts#L50)

**7. Why does `withTransaction` take a callback, and what must never go inside it?**
It reruns the callback on a transient error, so the callback must be safe to repeat. Emails, notifications and Stripe calls stay outside, or they could happen twice.
Source: [backend/src/common/database/with-transaction.ts](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/common/database/with-transaction.ts)

**8. The commit result is unknown. Why not just rerun everything?**
The commit may have succeeded. The helper retries only the commit, so the work is not applied twice.
Source: [backend/src/common/database/with-transaction.ts](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/common/database/with-transaction.ts)

## B. Payments

**9. Why is a booking not confirmed when the browser says payment succeeded?**
The browser is untrusted. Confirmation comes from a signed Stripe webhook.
Source: [backend/src/modules/payments/payments.service.ts:377](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/payments/payments.service.ts#L377)

**10. Why does `main.ts` enable `rawBody`?**
The signature is computed over the exact bytes Stripe sent. Parsed and re-serialised JSON would not match.
Source: [backend/src/main.ts](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/main.ts)

**11. Stripe delivers the same event twice. What happens?**
The event id is inserted under a unique index. A repeat is answered `duplicate: true`, unless the first run failed or never finished, in which case it runs again.
Source: [backend/src/modules/payments/payments.service.ts:437](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/payments/payments.service.ts#L437)

**12. Why is it safe to run an unfinished event again?**
Each step is idempotent: confirm returns "already confirmed", a refund is unique per payment and change, and state changes are conditional. Note the trade-off: a second delivery can reclaim an event that is still being processed, so idempotency is doing real work.
Source: [backend/src/modules/payments/schemas/refund.schema.ts:122](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/payments/schemas/refund.schema.ts#L122)

**13. The handler receives the event object. Why does it fetch the PaymentIntent from Stripe again?**
Events can arrive late or out of order. Reading current state means an old event cannot move a payment backwards. (Likely reason; the design is described in the schema document.)
Source: [backend/src/modules/payments/payments.service.ts:366](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/payments/payments.service.ts#L366)

**14. The card succeeded at 9:59 and the webhook arrived at 10:05. Confirmed or not?**
The rule compares Stripe's success time with the hold deadline, not the arrival time. But if the sweep already expired the booking, it stays expired and the money is refunded.
Source: [backend/src/modules/flight-bookings/flight-checkout.service.ts:1019](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/flight-bookings/flight-checkout.service.ts#L1019), [backend/src/modules/payments/payments.service.ts:517](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/payments/payments.service.ts#L517)

**15. Why not simply confirm a late payment?**
The seats may already belong to someone else, and the lifecycle has no Expired to Confirmed transition.
Source: [backend/src/modules/flight-bookings/booking-lifecycle.ts:32](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/flight-bookings/booking-lifecycle.ts#L32)

**16. A user double-clicks Pay. Why don't they get two charges?**
Each attempt claims the booking only if `latestPaymentId` is still what was read; the loser is cancelled before reaching Stripe. The winner sends its own idempotency key to Stripe, and a partial unique index allows only one `SUCCEEDED` payment per booking.
Source: [backend/src/modules/payments/payments.service.ts:682](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/payments/payments.service.ts#L682), [backend/src/modules/payments/schemas/payment.schema.ts:100](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/payments/schemas/payment.schema.ts#L100)

**17. Spot the weakness: `attemptNumber` is `countDocuments() + 1`.**
Two parallel starts can get the same number. Money stays correct because of the claim step, but the number is only informational and not unique.
Source: [backend/src/modules/payments/payments.service.ts:655](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/payments/payments.service.ts#L655)

**18. Why store a price and policy snapshot on the booking?**
The provider can change prices or cancellation tiers later. The customer is held to what they accepted.
Source: [backend/src/modules/flight-bookings/schemas/flight-booking.schema.ts](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/flight-bookings/schemas/flight-booking.schema.ts)

**19. Why integers for money?**
Binary floating point cannot represent most decimal amounts exactly. All amounts are minor units.
Source: [frontend/src/lib/format.ts:11](https://github.com/AlyMekkawy/Doomigo/blob/main/frontend/src/lib/format.ts#L11)

## C. Authentication and security

**20. Why cookies instead of `localStorage`?**
An injected script can read `localStorage` but not an httpOnly cookie. Requirement ACC-19 demands it.
Source: [backend/src/modules/auth/auth.cookies.ts:13](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/auth/auth.cookies.ts#L13)

**21. Cookies are sent automatically. What protects against CSRF?**
SameSite (`lax` for access, `strict` for refresh) and no CORS. There is no CSRF token. The refresh cookie being strict matters because the guard can renew a session from it.
Source: [backend/src/modules/auth/auth.cookies.ts:22](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/auth/auth.cookies.ts#L22)

**22. The access token is a JWT. Why still hit the database on every request?**
So suspension, role changes, logout and the 30-minute idle limit apply immediately. The cost is a user read and a session write per request.
Source: [backend/src/modules/auth/guards/jwt-auth.guard.ts:95](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/auth/guards/jwt-auth.guard.ts#L95)

**23. What is `tokenVersion` for?**
Bumping one number on the user makes every token issued before it invalid, on all devices, without listing them.
Source: [backend/src/modules/users/users.service.ts:277](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/users/users.service.ts#L277)

**24. The refresh token is not rotated. What do you gain and lose?**
Gain: parallel requests with the same token all succeed. Lose: a stolen token is not detected by reuse, and since each use slides the deadline and I found no absolute lifetime, it lasts while it keeps being used.
Source: [backend/src/modules/auth/auth-sessions.service.ts:64](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/auth/auth-sessions.service.ts#L64)

**25. Only a hash of the refresh token is stored. Why SHA-256 there and bcrypt for passwords?**
The token is long and random, so it cannot be guessed and a fast hash is enough; it also allows lookup by hash. Passwords are guessable, so they need a slow salted hash.
Source: [backend/src/modules/auth/auth-sessions.service.ts:17](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/auth/auth-sessions.service.ts#L17)

**26. Why is a failed login counted before the password is checked?**
bcrypt is slow. If you counted afterwards, a hundred parallel guesses would all pass the limit check first.
Source: [backend/src/modules/users/users.service.ts:730](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/users/users.service.ts#L730)

**27. Why does login hash-compare a dummy password for unknown emails?**
So the response takes about as long as a wrong password, and timing does not reveal which emails exist.
Source: [backend/src/modules/auth/auth.service.ts:245](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/auth/auth.service.ts#L245)

**28. Is account existence fully hidden, then?**
No. Only real accounts can lock, so 423 `ACCOUNT_LOCKED` after repeated failures reveals one. Registration also says an email is taken. Also, anyone can lock a victim's account on purpose, and there is no per-IP rate limit.
Source: [backend/src/modules/auth/auth.service.ts:249](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/auth/auth.service.ts#L249)

**29. A user uploads `virus.exe` renamed to `photo.png`. What happens?**
The type is read from the file's first bytes, not its name or `Content-Type`. It is rejected. A file that only starts like a PNG would pass this check, so uploads are also served with `nosniff`.
Source: [backend/src/common/media/detect-image-type.ts:14](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/common/media/detect-image-type.ts#L14), [backend/src/app.setup.ts:181](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/app.setup.ts#L181)

**30. A client adds `"role": "ADMIN"` to the registration body.**
400. Unknown properties are rejected by the global pipe, and the create method never accepts a role.
Source: [backend/src/app.setup.ts](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/app.setup.ts), [backend/src/modules/users/users.service.ts:285](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/users/users.service.ts#L285)

## D. Architecture and API design

**31. Why one application and not microservices?**
Booking touches inventory, payment and notifications together. One database gives transactions; separate services would need distributed coordination. It is also a small team.
Source: [docs/ARCHITECTURE.md:5](https://github.com/AlyMekkawy/Doomigo/blob/main/docs/ARCHITECTURE.md#L5)

**32. Booking modules use payments, and payments must update bookings. How is the cycle avoided?**
Payments depends on a handler interface that the booking modules implement, so it never imports them.
Source: [backend/src/modules/payments/payment-booking-handler.ts](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/payments/payment-booking-handler.ts)

**33. Why can't `FavouritesService` just inject the Hotel model?**
The hotel module owns the rules, such as what "active" means. A second reader would have to copy them and would drift.
Source: [backend/src/modules/favourites/favourites.service.ts](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/favourites/favourites.service.ts)

**34. A favourited hotel gets deactivated. What does the list show, and why?**
The entry stays with `item: null`, so the user can remove it. Dropping it silently would also make page totals inconsistent.
Source: [backend/src/modules/favourites/schemas/favourite.schema.ts](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/favourites/schemas/favourite.schema.ts)

**35. Where should a fixed route like `GET posts/mine` be declared relative to `GET posts/:id`, and why?**
Above it, or `mine` is read as an id.
Source: [backend/src/modules/blog/blog.controller.ts](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/blog/blog.controller.ts)

**36. Days, activities and budgets are embedded in one itinerary document. Why, and when would it break?**
They are read and reordered together, and one document write is atomic. Unbounded growth would break it, hence caps such as 60 days.
Source: [backend/src/modules/itineraries/schemas/itinerary.schema.ts](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/itineraries/schemas/itinerary.schema.ts), [backend/src/config/business.constants.ts](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/config/business.constants.ts)

**37. Cloning a trip: why copy the image files, not just their URLs?**
Otherwise deleting the original's photo would break the clone. Files copied so far are deleted again if saving fails, because the disk is not part of any database transaction.
Source: [backend/src/modules/itineraries/public-itineraries.service.ts:259](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/itineraries/public-itineraries.service.ts#L259)

**38. An airline cancels a flight with many bookings. Why not one big transaction?**
The flight is marked cancelled first, then each booking is settled in its own transaction. One failure does not block the rest, and the sweep retries it.
Source: [backend/src/modules/flight-bookings/flight-checkout.service.ts:1609](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/flight-bookings/flight-checkout.service.ts#L1609)

**39. What breaks if you run two API instances?**
Uploads on local disk. Cron jobs would run twice, which the conditional updates should tolerate, though nothing here shows it was tested.
Source: [backend/src/common/media/media.config.ts](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/common/media/media.config.ts)

## E. Frontend

**40. Why does the browser call `/api` and not port 3000?**
The backend has no CORS. Same origin means cookies just work.
Source: [frontend/next.config.ts](https://github.com/AlyMekkawy/Doomigo/blob/main/frontend/next.config.ts)

**41. Why is `/favourites` not cached like a story page?**
Every traveller has the same URL but a different list. A cached copy would leak one person's list to the next.
Source: [docs/RENDERING.md](https://github.com/AlyMekkawy/Doomigo/blob/main/docs/RENDERING.md)

**42. A public itinerary page looks cacheable. Why is it still rendered per request?**
If its owner makes it private and one refresh call is missed, a cache would keep showing it.
Source: [docs/RENDERING.md](https://github.com/AlyMekkawy/Doomigo/blob/main/docs/RENDERING.md)

**43. `proxy.ts` only checks that a cookie exists. Isn't that insecure?**
It only decides whether to redirect. A fake cookie gets a page shell and then 401 from the API, which is the real authority.
Source: [frontend/proxy.ts:8](https://github.com/AlyMekkawy/Doomigo/blob/main/frontend/proxy.ts#L8)

**44. A layout already checks the role. Why check again in the page?**
Next renders the page even when the layout hides it, so server data would still be loaded.
Source: [frontend/src/lib/session.server.ts](https://github.com/AlyMekkawy/Doomigo/blob/main/frontend/src/lib/session.server.ts)

**45. A server action only refreshes a cache. Why check the session inside it?**
A server action is a public endpoint anyone can call. Unchecked, it lets strangers force rebuilds.
Source: [frontend/src/lib/revalidate.ts](https://github.com/AlyMekkawy/Doomigo/blob/main/frontend/src/lib/revalidate.ts)

## Follow-ups with no settled answer

Good interview material because the repository leaves them open.

- How would you add rate limiting, and which routes first?
- Which currency should be the default, and what happens to already stored prices if it changes?
- How would you split the flight checkout service without weakening its transactions?
- What would you monitor to notice that webhooks had stopped arriving?
