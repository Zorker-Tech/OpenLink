---
name: site-playbooks-expedia
description: >-
  Use the Expedia playbook for compare flight, hotel or bundle results.
---

# Site playbook for Expedia

Start from the [official site](https://www.expedia.com/) or the user’s verified link. Use a registered service connector when it fits, then the scoped OpenLink Bot browser. These are workflows, and the live service determines available controls and current data.

## OpenLink execution

1. Confirm the service, region, account and authorized effect. Resolve the exact page and preserve the same session for carts, checkout and multi-step forms.
2. Use Live Browser for a one-off public lookup. For work that retains a session or makes a lasting change, use Chrome in the Bot Computer. Inspect the active page or window on the selected surface. After navigation, filters, location changes or dynamic loads, fetch a fresh snapshot before using element references. Use the normal visible controls instead of hidden endpoints or authentication material.
3. For a temporary network error, make one bounded read-only retry when appropriate. Stop on access denial, rate limits, CAPTCHA, identity verification or a payment wall. Follow [sign-in](sign-in.md) for user handoff and report the current URL and verified partial facts.
4. Review before an irreversible action. After an ambiguous write, read the latest state before any retry. If an authorized action returns pending or waitlisted, report that exact state.

## Compare flight, hotel or bundle results

**Before opening the page.** Travel dates, origin and destination, passengers or rooms, location, currency, budget and cabin or amenities.

**Workflow.** Choose the matching Flights, Stays or bundle surface. Verify dates, travelers and currency after opening a deep link. Read the final details shown for each option, account for nightly versus stay cost and note seller or airline redirect.

**Read back.** Listing or itinerary link, localized dates, provider, price basis and currency, total when shown, terms and cancellation or baggage qualifiers. Do not click purchase.

## Report and evidence

Keep evidence to the task. Return the canonical link, date and timezone, selected location or variant, exact evidence and any unverified fields. Include a screenshot only for a material UI state and only through an available artifact route. Follow the [Bot Computer workflow](box-desktop.md) for surface recovery.

For the full task scope and confirmation rules, use [accommodation booking](accommodation-booking.md).
