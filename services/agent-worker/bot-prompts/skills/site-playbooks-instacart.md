---
name: site-playbooks-instacart
description: >-
  Use the Instacart playbook for search and build a grocer cart.
---

# Site playbook for Instacart

Start from the [official site](https://www.instacart.com/) or the user’s verified link. Use a registered service connector when it fits, then the scoped OpenLink Bot browser. These are workflows, and the live service determines available controls and current data.

## OpenLink execution

1. Confirm the service, region, account and authorized effect. Resolve the exact page and preserve the same session for carts, checkout and multi-step forms.
2. Use Live Browser for a one-off public lookup. For work that retains a session or makes a lasting change, use Chrome in the Bot Computer. Inspect the active page or window on the selected surface. After navigation, filters, location changes or dynamic loads, fetch a fresh snapshot before using element references. Use the normal visible controls instead of hidden endpoints or authentication material.
3. For a temporary network error, make one bounded read-only retry when appropriate. Stop on access denial, rate limits, CAPTCHA, identity verification or a payment wall. Follow [sign-in](sign-in.md) for user handoff and report the current URL and verified partial facts.
4. Review before an irreversible action. After an ambiguous write, read the latest state before any retry. If an authorized action returns pending or waitlisted, report that exact state.

## Search and build a grocer cart

**Before opening the page.** User-approved area, retailer, grocery list with sizes and quantities, dietary and substitution rules.

**Workflow.** Set the delivery area and retailer together. Use a guest session where supported. Compare unit size, variants and “each” versus weighted price, verify availability, and stage only approved lines in the cart. Keep the same session for read-back.

**Read back.** Verified retailer, item, pack, quantity, estimated line price, requested substitutions, subtotal and displayed window. Unavailable items stay flagged. Stop before checkout or account changes.

## Report and evidence

Keep evidence to the task. Return the canonical link, date and timezone, selected location or variant, exact evidence and any unverified fields. Include a screenshot only for a material UI state and only through an available artifact route. Follow the [Bot Computer workflow](box-desktop.md) for surface recovery.

For the full task scope and confirmation rules, use [grocery shopping](grocery-shopping.md).
