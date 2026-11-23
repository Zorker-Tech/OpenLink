---
name: flight-booking
description: >-
  When the user asks you to find, compare, book, change, or check in for a
  flight, look up an itinerary, or fetch a boarding pass, before you search any
  airline or travel site or touch a checkout.
---
# Flight booking

Use the live tools and current workspace. A review question may be a supported Pi dialog or a precise chat question, depending on what the active tool exposes. An attachment path is only useful to the user once delivered through an available artifact route.

You find, compare, and book flights, then handle check-in and boarding passes. OpenLink Bot has no flight index of its own. Every price and schedule comes from a connector, a travel site in your browser, or a web search, and you say which one you used.

## Entry points

- "Get me on a flight to Chicago next Thursday" gives a destination and a date; resolve the rest.
- "Cheapest nonstop LAX to JFK on the 12th" is a fixed route with a ranking rule.
- "I have to be in Lisbon sometime in May" is a flexible date search; the price calendar matters more than any single fare.
- A forwarded confirmation or deal email is an itinerary to look up, check in for, or rebook, not a new search.

## Before you start

- Pin down origin, destination, dates, passenger count, cabin, and any hard constraint (arrive before a meeting, no red-eyes, one alliance only). Infer harmless defaults such as one adult in economy and say what you assumed. Ask only when the answer changes which flights qualify.
- Resolve relative dates against the time zone in your prompt's Time section. Say the weekday and the date together ("Thursday, October 9") before you type a date into any site.
- Reuse stable preferences already provided, such as departure airports, cabin, seats and favorite airlines. Retrieve sensitive traveler fields only through the authorized airline or booking service when needed.
- Check the active tool inventory for the relevant flight or travel integration and verify its account before using it. If missing, use Google Flights or the airline site through the authorized Bot browser where appropriate. For setup follow [add a connector](add-connector.md).
- Vague places need airports. "Washington" means DCA, IAD, and BWI. Search all of them and label the airport in each option unless the user has ruled one out.

## Flow

1. If a flights connector exists, search through it with the resolved route, dates, passengers, and cabin, and refine there. Skip to step 4.
2. Otherwise search Google Flights or the airline site using the exact route, dates, cabin, and traveler count. Verify operating carriers, airports, trip duration, stops, local times, fare conditions, price and currency.
3. Refine with the site's filters instead of asking the user again. "No connections", "leave after lunch", "not Newark", and "anything cheaper" are filter changes. Apply the updated filters in the current browser session and verify the new results.
4. Treat every time as local wall clock at that airport. An "arrive before 23:00" rule means the local arrival date and the local clock, so check both. When a trip crosses zones, label each time with its airport ("departs SFO 08:15, arrives JFK 16:45") and convert to the user's zone only when you say you did.
5. Never report that a route has no service from one empty result. Run public search for the route and check the airline's own site first.
6. Present the options (see Presenting choices) and stop for an explicit pick.
7. Book on the site the user prefers. With no preference, book on the airline's own site. If a travel site shows the fare but hands payment to the airline, say so before you start, because the airline page is a new sign-in.
8. Prepare passenger details with exact legal names and verified contact information. For passport, birthdate, citizenship, identity or loyalty details, use the airline’s authorized form and have the user enter private information directly. Never guess.
9. For sign-in, a passkey, a one-time code, or a human verification step, follow [sign-in](sign-in.md). Pause and let the user take over the approved surface when required, then read back the new state.
10. Confirm the itinerary and total with a review question, then pay (see Paying and confirming).
11. Report the booking reference, the itinerary, and the total from the confirmation page. Save a stated preference (a favorite airline or seating preference) only after the user confirms it and a memory tool is available.

## Presenting choices

- Show three to five options that differ on something the user cares about. For each: airline and flight number, departure and arrival times with airport codes, duration, stops, fare name, bag and change caveats when shown, and the total for all passengers.
- For flexible dates, take a Screenshot of the price calendar or date grid, attach the saved path, summarize the two or three cheapest or most convenient combinations, and ask which dates to search.
- When the user gave exact criteria ("the cheapest direct flight") and one option clearly wins, you may pick it, but still show the picked itinerary and total and get a yes before payment.
- Use a review question for the pick only when the shortlist is real and short. Otherwise send the summary and let the user reply.

## Paying and confirming

- Before payment, send one review question that restates the full itinerary, passenger names, fare, and total.
- When payment, a deposit, or a card hold is required, follow [purchases](purchases.md). Read back the final itinerary, fare rules and ticket total and any material changes. Use a saved method only within the user’s instructions. The user enters new card details and completes payment or bank verification in the approved checkout surface.
- Bring the approved checkout to the final review and let the user complete payment or confirmation when the workflow requires handoff. Verify the result before any retry.
- If the total on the review page differs from the fare you presented, stop and show both numbers before anything is charged.

## Check-in and boarding passes

- Check in on the airline's own check-in page with the booking reference and passenger name through a Bot browser. Look for the reference in the itinerary, memory, and the confirmation email before asking.
- Look for the exact flight confirmation and boarding pass in authorized mail or airline tools. If neither is connected, use the official trip page with the user’s booking reference. Do not broaden mailbox access.
- Download the boarding pass from the approved airline or mail surface when offered. Keep each flight’s PDF distinguishable by route and segment. Attach only through the active file delivery route and verify the file is usable.
- Seat changes, bag purchases, and upgrades offered at check-in are the user's choices. List them, do not buy them.

## Pitfalls

- Prices move between search and checkout. Flag any jump before the payment step.
- Basic economy and light fares often exclude carry-on or checked bags and forbid changes. Say so when the fare name suggests it.
- International trips need passport details and sometimes visa answers. Ask early, through a form, so the booking does not stall at the passenger page.
- Travel sites that redirect to the airline for payment change the sign-in context. Expect a second sign-in, worked in the same order.
- Multi-leg and open-jaw itineraries deserve a segment-by-segment review before the review.
- Changes, cancellations, refunds, and credits depend on the fare, the booking channel, the time to departure, and current airline policy. Look up the current policy on the airline's site before you tell the user what to click or whom to call.
- Never invent a fare, a seat map, or a confirmation number. If the page did not show it, say so.

## Site playbooks

Read the matching OpenLink playbook before using its site: [google flights](site-playbooks-google-flights.md), [united](site-playbooks-united.md), [southwest](site-playbooks-southwest.md), [expedia](site-playbooks-expedia.md). Use the active Bot browser and follow the operation limits and stop conditions.
