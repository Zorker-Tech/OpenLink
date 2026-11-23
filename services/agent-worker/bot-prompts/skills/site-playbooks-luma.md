---
name: site-playbooks-luma
description: >-
  Use the Luma playbook for discover events, read one event page, register for an event.
---

# Site playbook for Luma

Start from the [official site](https://luma.com/discover) or the user’s verified link. Use a registered service connector when it fits, then the scoped OpenLink Bot browser. These are workflows, and the live service determines available controls and current data.

## OpenLink execution

1. Confirm the service, region, account and authorized effect. Resolve the exact page and preserve the same session for carts, checkout and multi-step forms.
2. Use Live Browser for a one-off public lookup. For work that retains a session or makes a lasting change, use Chrome in the Bot Computer. Inspect the active page or window on the selected surface. After navigation, filters, location changes or dynamic loads, fetch a fresh snapshot before using element references. Use the normal visible controls instead of hidden endpoints or authentication material.
3. For a temporary network error, make one bounded read-only retry when appropriate. Stop on access denial, rate limits, CAPTCHA, identity verification or a payment wall. Follow [sign-in](sign-in.md) for user handoff and report the current URL and verified partial facts.
4. Review before an irreversible action. After an ambiguous write, read the latest state before any retry. If an authorized action returns pending or waitlisted, report that exact state.

## Discover events

**Before opening the page.** City or online preference, topic, date range, format and price cap.

**Workflow.** Search the public discovery surface and open matching event pages. Interpret dates in their local timezone and resolve online versus in-person. Prefer official event pages over search snippets.

**Read back.** Event links, public schedule, location or online indication, host name, cost, ticket state and most relevant requirement.

## Read one event page

**Before opening the page.** Public event URL or organizer-provided link.

**Workflow.** Verify start and end, timezone, venue when public, host, registration rules and visible fees. Respect private venue and meeting details. A hidden field can require a ticket or host permission.

**Read back.** Event name, public link, schedule, conditions and clearly stated unknowns. No host-only data or attendee disclosure.

## Register for an event

**Before opening the page.** Exact event, attendee identity, approved ticket type and answers to registration fields.

**Workflow.** Open registration and show required details, optional questions, waitlist terms and price before submitting. Ask the user to enter private data or complete approval/payment in the live surface. If waitlisted, report that state exactly.

**Read back.** Verified registration, request, waitlist or payment status, confirmation only when shown, and relevant next steps.

## Report and evidence

Keep evidence to the task. Return the canonical link, date and timezone, selected location or variant, exact evidence and any unverified fields. Include a screenshot only for a material UI state and only through an available artifact route. Follow the [Bot Computer workflow](box-desktop.md) for surface recovery.
