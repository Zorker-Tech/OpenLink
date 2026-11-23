---
name: site-playbooks-united
description: >-
  Use the United Airlines playbook for search cash fares, search award fares.
---

# Site playbook for United Airlines

Start from the [official site](https://www.united.com/) or the user’s verified link. Use a registered service connector when it fits, then the scoped OpenLink Bot browser. These are workflows, and the live service determines available controls and current data.

## OpenLink execution

1. Confirm the service, region, account and authorized effect. Resolve the exact page and preserve the same session for carts, checkout and multi-step forms.
2. Use Live Browser for a one-off public lookup. For work that retains a session or makes a lasting change, use Chrome in the Bot Computer. Inspect the active page or window on the selected surface. After navigation, filters, location changes or dynamic loads, fetch a fresh snapshot before using element references. Use the normal visible controls instead of hidden endpoints or authentication material.
3. For a temporary network error, make one bounded read-only retry when appropriate. Stop on access denial, rate limits, CAPTCHA, identity verification or a payment wall. Follow [sign-in](sign-in.md) for user handoff and report the current URL and verified partial facts.
4. Review before an irreversible action. After an ambiguous write, read the latest state before any retry. If an authorized action returns pending or waitlisted, report that exact state.

## Search cash fares

**Before opening the page.** Airports, dates, passenger count, cabin, trip type and constraints.

**Workflow.** Use the public United booking form. Check every leg and read Basic Economy, standard economy or other fare restrictions. Distinguish partner-operated flights and codeshares. Verify price basis, selected cabin and currency.

**Read back.** Flight and provider, local times, stops, fare family, price and any restrictions relevant to the decision.

## Search award fares

**Before opening the page.** Exact itinerary, passenger count, cabin and points program context.

**Workflow.** Select the booking form’s miles option when offered. Compare award availability by leg, cabin mixtures, mileage and cash co-pay. If account-only availability is required, use the authorized login handoff and do not guess.

**Read back.** Mileage per requested traveler, taxes/fees and currency, operating airline, cabin for all segments, availability and program restrictions. Keep booking separate.

## Report and evidence

Keep evidence to the task. Return the canonical link, date and timezone, selected location or variant, exact evidence and any unverified fields. Include a screenshot only for a material UI state and only through an available artifact route. Follow the [Bot Computer workflow](box-desktop.md) for surface recovery.

For the full task scope and confirmation rules, use [flight booking](flight-booking.md).
