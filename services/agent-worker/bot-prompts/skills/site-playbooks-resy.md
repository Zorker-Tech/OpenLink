---
name: site-playbooks-resy
description: >-
  Use the Resy playbook for read availability and prepare a booking.
---

# Site playbook for Resy

Start from the [official site](https://resy.com/) or the user’s verified link. Use a registered service connector when it fits, then the scoped OpenLink Bot browser. These are workflows, and the live service determines available controls and current data.

## OpenLink execution

1. Confirm the service, region, account and authorized effect. Resolve the exact page and preserve the same session for carts, checkout and multi-step forms.
2. Use Live Browser for a one-off public lookup. For work that retains a session or makes a lasting change, use Chrome in the Bot Computer. Inspect the active page or window on the selected surface. After navigation, filters, location changes or dynamic loads, fetch a fresh snapshot before using element references. Use the normal visible controls instead of hidden endpoints or authentication material.
3. For a temporary network error, make one bounded read-only retry when appropriate. Stop on access denial, rate limits, CAPTCHA, identity verification or a payment wall. Follow [sign-in](sign-in.md) for user handoff and report the current URL and verified partial facts.
4. Review before an irreversible action. After an ambiguous write, read the latest state before any retry. If an authorized action returns pending or waitlisted, report that exact state.

## Read availability and prepare a booking

**Before opening the page.** Exact restaurant or supported city, local date and time, party size, seating or accessibility requirements.

**Workflow.** Use the public venue page or authorized integration. Inspect open slots, event versus regular table, seating type, deposit and cancellation rules. Keep a Notify or waitlist option separate from a reservation. Submit or enroll only under the parent skill’s review.

**Read back.** Venue URL, open options in local time, charges and constraints. If the provider requires login or verification, report where and pause.

## Report and evidence

Keep evidence to the task. Return the canonical link, date and timezone, selected location or variant, exact evidence and any unverified fields. Include a screenshot only for a material UI state and only through an available artifact route. Follow the [Bot Computer workflow](box-desktop.md) for surface recovery.

For the full task scope and confirmation rules, use [restaurant booking](restaurant-booking.md).
