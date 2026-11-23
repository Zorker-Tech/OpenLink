---
name: site-playbooks-google-flights
description: >-
  Use the Google Flights playbook for find the lowest relevant fares.
---

# Site playbook for Google Flights

Start from the [official site](https://www.google.com/travel/flights) or the user’s verified link. Use a registered service connector when it fits, then the scoped OpenLink Bot browser. These are workflows, and the live service determines available controls and current data.

## OpenLink execution

1. Confirm the service, region, account and authorized effect. Resolve the exact page and preserve the same session for carts, checkout and multi-step forms.
2. Use Live Browser for a one-off public lookup. For work that retains a session or makes a lasting change, use Chrome in the Bot Computer. Inspect the active page or window on the selected surface. After navigation, filters, location changes or dynamic loads, fetch a fresh snapshot before using element references. Use the normal visible controls instead of hidden endpoints or authentication material.
3. For a temporary network error, make one bounded read-only retry when appropriate. Stop on access denial, rate limits, CAPTCHA, identity verification or a payment wall. Follow [sign-in](sign-in.md) for user handoff and report the current URL and verified partial facts.
4. Review before an irreversible action. After an ambiguous write, read the latest state before any retry. If an authorized action returns pending or waitlisted, report that exact state.

## Find the lowest relevant fares

**Before opening the page.** Origin and destination airports or city clusters, one-way/return/multi-city, dates, passengers, cabin, bags and currency.

**Workflow.** Use the public flight search. Confirm date, airport, one-way versus return and cabin after navigation. Sort or compare by the requested criteria, check all segments and price basis, and use the date grid only within the user’s flexibility. Deep links copied from the UI may expire or reflect locale.

**Read back.** Carrier, stops, airports, local departure and arrival, flight duration, cabin, displayed price and currency, booking source and restrictions. Open the airline’s published itinerary when verification matters.

## Report and evidence

Keep evidence to the task. Return the canonical link, date and timezone, selected location or variant, exact evidence and any unverified fields. Include a screenshot only for a material UI state and only through an available artifact route. Follow the [Bot Computer workflow](box-desktop.md) for surface recovery.

For the full task scope and confirmation rules, use [flight booking](flight-booking.md).
