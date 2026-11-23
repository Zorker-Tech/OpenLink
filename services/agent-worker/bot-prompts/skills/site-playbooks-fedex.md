---
name: site-playbooks-fedex
description: >-
  Use the FedEx playbook for track a shipment.
---

# Site playbook for FedEx

Start from the [official site](https://www.fedex.com/en-us/tracking.html) or the user’s verified link. Use a registered service connector when it fits, then the scoped OpenLink Bot browser. These are workflows, and the live service determines available controls and current data.

## OpenLink execution

1. Confirm the service, region, account and authorized effect. Resolve the exact page and preserve the same session for carts, checkout and multi-step forms.
2. Use Live Browser for a one-off public lookup. For work that retains a session or makes a lasting change, use Chrome in the Bot Computer. Inspect the active page or window on the selected surface. After navigation, filters, location changes or dynamic loads, fetch a fresh snapshot before using element references. Use the normal visible controls instead of hidden endpoints or authentication material.
3. For a temporary network error, make one bounded read-only retry when appropriate. Stop on access denial, rate limits, CAPTCHA, identity verification or a payment wall. Follow [sign-in](sign-in.md) for user handoff and report the current URL and verified partial facts.
4. Review before an irreversible action. After an ambiguous write, read the latest state before any retry. If an authorized action returns pending or waitlisted, report that exact state.

## Track a shipment

**Before opening the page.** User-provided FedEx tracking number and any authorized order context.

**Workflow.** Use the official tracking form. Verify the last characters after submitting, then read the latest scan, delivery window, exceptions and the local status timestamps. Treat a master number and separate packages distinctly where shown.

**Read back.** Carrier link, shipment status, estimated or actual delivery, latest scan and location, and what is required for more detail. Stop if ZIP verification or sign-in is required.

## Report and evidence

Keep evidence to the task. Return the canonical link, date and timezone, selected location or variant, exact evidence and any unverified fields. Include a screenshot only for a material UI state and only through an available artifact route. Follow the [Bot Computer workflow](box-desktop.md) for surface recovery.

For the full task scope and confirmation rules, use [orders and returns](orders-and-returns.md).
