---
name: site-playbooks-ebay
description: >-
  Use the eBay playbook for search products or sold comparables, inspect one listing.
---

# Site playbook for eBay

Start from the [official site](https://www.ebay.com/) or the user’s verified link. Use a registered service connector when it fits, then the scoped OpenLink Bot browser. These are workflows, and the live service determines available controls and current data.

## OpenLink execution

1. Confirm the service, region, account and authorized effect. Resolve the exact page and preserve the same session for carts, checkout and multi-step forms.
2. Use Live Browser for a one-off public lookup. For work that retains a session or makes a lasting change, use Chrome in the Bot Computer. Inspect the active page or window on the selected surface. After navigation, filters, location changes or dynamic loads, fetch a fresh snapshot before using element references. Use the normal visible controls instead of hidden endpoints or authentication material.
3. For a temporary network error, make one bounded read-only retry when appropriate. Stop on access denial, rate limits, CAPTCHA, identity verification or a payment wall. Follow [sign-in](sign-in.md) for user handoff and report the current URL and verified partial facts.
4. Review before an irreversible action. After an ambiguous write, read the latest state before any retry. If an authorized action returns pending or waitlisted, report that exact state.

## Search products or sold comparables

**Before opening the page.** Exact model or SKU, region, condition, currency, and whether active or sold results are requested.

**Workflow.** Use the visible search controls and filter by condition, shipping area and listing type. Pair sold and completed when using sold comparisons. Distinguish variants, bundles, parts-only listings, auctions, Buy It Now and accepted offers with undisclosed prices.

**Read back.** Canonical /itm/ link, condition, visible asking or sold price, shipping, seller quality if displayed, date and auction status. Explain comparable sample coverage.

## Inspect one listing

**Before opening the page.** Exact item URL and variant when needed.

**Workflow.** Read product identifiers, variation, seller description, images, current price or bid, time remaining, shipping, return policy and item location. Confirm the active variant.

**Read back.** Item number, verified attributes, item and delivered cost, fulfillment estimate, return terms, and any unknowns. Do not bid, offer or buy during inspection.

## Report and evidence

Keep evidence to the task. Return the canonical link, date and timezone, selected location or variant, exact evidence and any unverified fields. Include a screenshot only for a material UI state and only through an available artifact route. Follow the [Bot Computer workflow](box-desktop.md) for surface recovery.

For the full task scope and confirmation rules, use [shopping](shopping.md).
