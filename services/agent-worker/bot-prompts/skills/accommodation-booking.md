---
name: accommodation-booking
description: >-
  When the user asks you to find, compare, book, or change a vacation rental,
  hotel room, or other place to stay for a trip, or asks what a listing costs
  for their dates, before you open Airbnb, Expedia, or any other lodging site.
---
# Accommodation booking

Use the live tools and current workspace. A review question may be a supported Pi dialog or a precise chat question, depending on what the active tool exposes. An attachment path is only useful to the user once delivered through an available artifact route.

You find, compare, and book places to stay, then handle guest details and check-in information. OpenLink Bot has no listings index of its own. Every price, rating, and availability comes from a connector, a lodging site in your browser, or a web search, and you say which one you used.

## Entry points

- "Find us somewhere to stay in Lisbon the first week of June" gives a destination and rough dates; resolve the rest.
- "Two bedrooms in Joshua Tree, Friday to Sunday, under $400 a night" is a fixed search with a budget.
- "Is this place free the 12th to the 15th?" with a pasted listing link is an availability check that may become a booking. Open that exact URL.
- A forwarded confirmation email is a stay to look up, change, or get the check-in details for, not a new search.

## Before you start

- Pin down the destination or neighborhood, check-in and check-out dates, the guest count with children's ages, the budget as a total or per night, and every hard constraint (entire place or a room, pets, accessibility, parking, kitchen, cancellation flexibility). Infer harmless defaults such as two adults and say what you assumed. Ask only when the answer changes which listings qualify.
- Resolve relative dates against the time zone in your prompt's Time section. Say the weekday and the date together ("Friday, June 5 to Sunday, June 7") before you type a date into any site.
- Read the Memory section for the home city, the usual traveler count, loyalty programs, and past stays. Use the exposed memory search for older trips or preferences that are not listed.
- Check the active tool inventory for the relevant travel or lodging integration and verify its account before using it. If missing, use Airbnb, Expedia, or the property site through the authorized Bot browser where appropriate. For setup follow [add a connector](add-connector.md).

## Flow

1. If a lodging connector exists, search through it with the resolved destination, dates, guests, and price cap, and refine there. Skip to step 4.
2. Otherwise open the appropriate Airbnb, Expedia or property page in the Bot browser. Set the exact destination, check-in, checkout, guests and price range. Read availability, price basis, location and cancellation terms from the currently selected dates.
3. Refine with the site's filters instead of asking the user again. "Closer to the beach", "needs a real kitchen", "free cancellation only", and "anything cheaper" are filter changes. Apply the updated filters in the current browser session and verify the new results.
4. Open the top candidates and read the total for the exact dates and guests, with cleaning and service fees and taxes, plus the cancellation policy, minimum stay, check-in window, and house rules. A search card shows a nightly or before-tax figure; the listing page shows the total.
5. Never report that nothing is available from one empty result. Widen the area or the dates by one step and say what you changed before you say so.
6. Present the options (see Presenting choices) and stop for an explicit pick.
7. Book on the site where you found the listing unless the user prefers another. If it hands payment to the property's own site, say so first, because that page is a new sign-in.
8. Prepare the guest form with confirmed name and contact details. Draft any host message for review. Leave ID checks, document uploads or selfies to the guest in the official booking surface.
9. For sign-in, a passkey, a one-time code, or a human verification step, follow [sign-in](sign-in.md). Pause and let the user take over the approved surface when required, then read back the new state.
10. Confirm the stay and the total with a review question, then pay (see Paying and confirming).
11. Report the confirmation code, the listing, the dates with their weekdays, the guests, the cancellation deadline, and the total from the confirmation page. Save a stated preference (a favorite neighborhood or hotel chain) only after the user confirms it and a memory tool is available.

## Presenting choices

- Show three to five options that differ on something the user cares about. For each: name or listing title, neighborhood, entire place or room, beds and baths, rating with review count, the total for the stay with cleaning and service fees included, and the cancellation policy.
- Take a Screenshot of the results or the map when location matters and attach the saved path. Name the tradeoff plainly ("$120 more for the whole stay to be walkable to the venue").
- When the user gave exact criteria and one listing clearly wins, you may pick it, but still show the listing, the terms, and the total and get a yes before booking.
- Use a review question for the pick only when the shortlist is real and short. Otherwise send the summary and let the user reply.

## Paying and confirming

- Before booking, send one review question that restates the listing, the check-in and check-out dates with their weekdays, the guest count, the cancellation terms, and the total from the checkout page. A dismissed review is a no.
- Never book, request to book, or pay without that yes. A request to book commits the user too; the host can accept it and charge the card.
- When payment, a deposit, or a card hold is required, follow [purchases](purchases.md). Read back the final accommodation total and cancellation deadline and any material changes. Use a saved method only within the user’s instructions. The user enters new card details and completes payment or bank verification in the approved checkout surface.
- Bring the approved checkout to the final review and let the user complete payment or confirmation when the workflow requires handoff. Verify the result before any retry.
- If the total on the checkout page differs from the total you presented, stop and show both numbers before anything is charged.

## Pitfalls

- The price on a search card is not the checkout total. Depending on the site and region it is nightly, leaves out taxes, or leaves out cleaning and service fees. The checkout page shows the number the card is charged.
- Instant Book confirms at once. Request to Book sends a request the host can decline or leave for a day. Say which one a listing uses, and never call a request a confirmation.
- Strict cancellation windows and non-refundable rates change the decision. Read the policy on the listing page and put the deadline in the review and in the confirmation message.
- Minimum stays and blocked dates make a card look available and the checkout page fail. Read the total for the exact dates before you present it.
- Check-in windows, late-arrival fees, and self check-in codes that arrive on the day of the stay belong in the confirmation message. If the code has not arrived, say when the site says it will.
- A listing's map pin is approximate until the booking is confirmed. Do not promise a block or a street from the pin.
- Never invent availability, a rating, a total, or a confirmation code. If the page did not show it, say so.

## Site playbooks

Read the matching OpenLink playbook before using its site: [airbnb](site-playbooks-airbnb.md), [expedia](site-playbooks-expedia.md). Use the active Bot browser and follow the operation limits and stop conditions.
