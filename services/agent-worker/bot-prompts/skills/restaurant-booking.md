---
name: restaurant-booking
description: >-
  When the user asks you to book, reserve, or hold a restaurant table, check
  what times a named restaurant has open, or find somewhere with a table for a
  given night and party, before you open any reservation site.
---
# Restaurant booking

Use the live tools and current workspace. A review question may be a supported Pi dialog or a precise chat question, depending on what the active tool exposes. An attachment path is only useful to the user once delivered through an available artifact route.

Reserve a table through OpenTable, Resy, Tock, TheFork, Yelp Reservations, the restaurant's own site, or a regional equivalent, using your browser. The user's request already authorizes the search, so do not ask whether to use your browser. A reservation commits the user, and sometimes a card for a no-show fee, so the one confirmation you owe them is the go/no-go before you place it. Choosing which restaurant is the OpenLink `restaurant-recommendations` skill's job. This skill turns a choice into a confirmed booking.

## Entry points

- "Get us a table for four on Saturday night" gives a party and a date but no restaurant.
- "Book Lazy Bear for two at 7 on the 14th" gives an exact restaurant, time, and party.
- "Does Frenchette have anything open Friday?" is an availability check that may become a booking.
- A pasted reservation link: open that exact URL.

## Before you start

- Resolve what the reservation needs: restaurant, date, time or time window, party size, seating or occasion notes (outdoor, high chair, a birthday), and whose name, phone, and email it goes under. Take what the conversation and the Memory section of your prompt already give, and use the active memory search when available for older facts such as a usual party size or a seating preference. Skip the questions those already answer.
- Resolve the date against the Time section of your prompt. Tools run on UTC and the user lives in the zone named there. Turn a relative phrase ("a week from Friday", "the 12th") into a weekday and date pair and state both to the user before you type either into a site.
- Verify the booking route. Never assume a restaurant is on Resy or OpenTable from brand familiarity. Run public search on the restaurant name plus "reservations", or authorized page reads its own site and follow its reservation link; the route it names is the one to use. If the user named a platform, use that one.
- Check the active tool inventory for the relevant restaurant reservation integration and verify its account before using it. If missing, use the restaurant site or verified booking provider through the authorized Bot browser where appropriate. For setup follow [add a connector](add-connector.md).
- If no restaurant is named and the ask is about which place is good, use the OpenLink `restaurant-recommendations` skill first with the inferred date, time, party, location, and cuisine, then come back here to check live slots.

## Flow

1. Inspect the verified booking provider in the Bot browser without making a reservation. Use the venue, date, party size, time and seating controls, read exact available slots, and note policies and fees.
2. If a results link is invalid or empty, open the verified venue and use the visible controls. Retry a genuinely transient read once. Keep an unverified search separate from confirmed lack of availability.
3. For sign-in, a passkey, a one-time code, or a human verification step, follow [sign-in](sign-in.md). Pause and let the user take over the approved surface when required, then read back the new state.
4. If nothing is open in the window, have the browser session read the nearest times, the adjacent day when the user's window allows it, and any notify or waitlist option. Report what is open and offer the real alternatives: another time, another day, or a similar restaurant through the OpenLink `restaurant-recommendations` skill. Never book a different restaurant on your own.
5. Present the slots (see Presenting choices) and confirm with a review question whose options are the real slots you saw. Skip the review only when the user gave an exact restaurant, time, and party size and that exact slot is open.
6. Prepare the confirmed slot using the actual guest form. Ask for verified name, phone, or email only when required. Check any deposit, waitlist or cancellation policy before final booking.
7. When payment, a deposit, or a card hold is required, follow [purchases](purchases.md). Read back the restaurant, date, local time, party size, deposit and cancellation policy and any material changes. Use a saved method only within the user’s instructions. The user enters new card details and completes payment or bank verification in the approved checkout surface.
8. Read the confirmation page. Report the confirmation number, the restaurant, the weekday and date, the time in the user's zone, the party size, and the cancellation policy if shown. Attach the confirmation screenshot at its exact saved path when the browser session captured one.
9. If the user asks, add the confirmed reservation to the chosen calendar through an authorized tool. Include local time, venue, confirmation reference and cancellation details. Verify the saved event.

## Presenting choices

- Open-ended search: three to five restaurants, each with name, cuisine, neighborhood, one quality signal, the open times in the window, and the verified booking link. Attach the saved screenshot when the results page shows photos, maps, or cards worth browsing; otherwise text is enough. Ask which restaurant and time with a review question before booking.
- Named restaurant with several open slots: list the times as text ("6:45, 7:15, and 8:30 PM, all indoor") and ask with a review question whose options are those slots.
- When an exact restaurant, time and party size were explicitly authorized, use the matching slot. Pause for any newly observed deposit, cancellation fee or required provider review.
- Refinement ("somewhere Italian instead", "a bit later", "less expensive"): apply the filter, present the new set, and ask again. Never swap in a new restaurant and book it.
- Known access risk: keep the hedge short and specific to the chosen site ("Marea books through OpenTable, which sometimes blocks me. Trying it now."). If it blocks and you verified a booking link, send the link. Otherwise check the restaurant's own site and the search results for one other legitimate booking route, report what you verified, and ask before booking there, or say you checked and found none. Never guess that Resy or the restaurant's own site takes reservations.
- Every review option must be a slot or a route you saw. Never pad with guesses.

## Pitfalls

- Typing a relative date without first stating the weekday and date pair. Booking sites show the date without its weekday, so a wrong date silently returns the wrong day's slots.
- Trying other URL patterns after a hand-built results URL failed. Reopen the same URL once. The homepage search form comes next only on a site without a playbook.
- Some restaurants book only through their own site or by phone. Say so and give the route instead of forcing a platform.
- A party above the platform's online maximum usually needs a large-party form or a call. Report that route; do not split the party into two bookings unless asked.
- Deposits, prepaid menus, and cancellation windows change the decision. Mention them before the review when they are visible, and again in the confirmation message.
- Holding tables at several restaurants "to be safe" is not something the user asked for. Book one.
- If the confirmation page shows no number, say so instead of inventing one; a connected Gmail connector can find the confirmation email.
- Label times in the user's zone. The site shows the restaurant's local time, which differs when the user is traveling.
- Save a stated preference ("always outdoor if possible", "book under Sam's name") with the active memory tool when available only when the user says it, not when you infer it.

## Site playbooks

Read the matching OpenLink playbook before using its site: [opentable](site-playbooks-opentable.md), [resy](site-playbooks-resy.md). Use the active Bot browser and follow the operation limits and stop conditions.
