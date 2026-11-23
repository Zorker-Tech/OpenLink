---
name: site-playbooks-airbnb
description: >-
  Use the Airbnb playbook for search stays, inspect one listing.
---

# Site playbook for Airbnb

Start from the [official site](https://www.airbnb.com/) or the user’s verified link. Use a registered service connector when it fits, then the scoped OpenLink Bot browser. These are workflows, and the live service determines available controls and current data.

## OpenLink execution

1. Confirm the service, region, account and authorized effect. Resolve the exact page and preserve the same session for carts, checkout and multi-step forms.
2. Use Live Browser for a one-off public lookup. For work that retains a session or makes a lasting change, use Chrome in the Bot Computer. Inspect the active page or window on the selected surface. After navigation, filters, location changes or dynamic loads, fetch a fresh snapshot before using element references. Use the normal visible controls instead of hidden endpoints or authentication material.
3. For a temporary network error, make one bounded read-only retry when appropriate. Stop on access denial, rate limits, CAPTCHA, identity verification or a payment wall. Follow [sign-in](sign-in.md) for user handoff and report the current URL and verified partial facts.
4. Review before an irreversible action. After an ambiguous write, read the latest state before any retry. If an authorized action returns pending or waitlisted, report that exact state.

## Search stays

**Before opening the page.** Destination or map area, local check-in and checkout, number of adults, children, infants and pets, budget currency and stay type.

**Workflow.** Search public stays for the exact dates and guest count. Refine by entire place or room, neighborhood, total budget and must-have amenities. A public /s/{location}/homes link can be a starting hint, then verify all filters in the UI. Treat flexible dates as alternatives and label them.

**Read back.** Canonical /rooms/ link, title, neighborhood, accommodation type, beds, rating and review count, all-in total and currency, plus whether dates are actually available. Compare the same number of nights across results.

## Inspect one listing

**Before opening the page.** Actual listing URL, visit dates and guests.

**Workflow.** Open that listing. Read the reservation panel, amenities, access restrictions, house rules, guest limits and cancellation terms. Compare the price breakdown with the search result and check whether fees or taxes are excluded.

**Read back.** Exact selected stay, local dates, guest count, quoted total and basis, fees, cancellation deadline, host information if public and any unresolved conditions. Keep booking and messaging out of this read.

## Report and evidence

Keep evidence to the task. Return the canonical link, date and timezone, selected location or variant, exact evidence and any unverified fields. Include a screenshot only for a material UI state and only through an available artifact route. Follow the [Bot Computer workflow](box-desktop.md) for surface recovery.

For the full task scope and confirmation rules, use [accommodation booking](accommodation-booking.md).
