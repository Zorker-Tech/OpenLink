---
name: site-playbooks-target
description: >-
  Use the Target playbook for find a product, check pickup and fulfillment.
---

# Site playbook for Target

Start from the [official site](https://www.target.com/) or the user’s verified link. Use a registered service connector when it fits, then the scoped OpenLink Bot browser. These are workflows, and the live service determines available controls and current data.

## OpenLink execution

1. Confirm the service, region, account and authorized effect. Resolve the exact page and preserve the same session for carts, checkout and multi-step forms.
2. Use Live Browser for a one-off public lookup. For work that retains a session or makes a lasting change, use Chrome in the Bot Computer. Inspect the active page or window on the selected surface. After navigation, filters, location changes or dynamic loads, fetch a fresh snapshot before using element references. Use the normal visible controls instead of hidden endpoints or authentication material.
3. For a temporary network error, make one bounded read-only retry when appropriate. Stop on access denial, rate limits, CAPTCHA, identity verification or a payment wall. Follow [sign-in](sign-in.md) for user handoff and report the current URL and verified partial facts.
4. Review before an irreversible action. After an ambiguous write, read the latest state before any retry. If an authorized action returns pending or waitlisted, report that exact state.

## Find a product

**Before opening the page.** Keywords, brand, model or Target item number with desired variant.

**Workflow.** Use the public search surface and open the exact product, commonly a /p/ page. Compare pack, variant, seller, price and promotion terms. Verify that a size or color switch has not changed the result.

**Read back.** Product URL, item number if shown, model, price, applicable sale terms, rating if available and exact variant.

## Check pickup and fulfillment

**Before opening the page.** Exact product and selected local store or ZIP.

**Workflow.** Set the intended store or region in the visible fulfillment control. Read pickup, shipping and same-day delivery separately. Check per-variant inventory and note retailer or marketplace seller. Verify the selected store after page changes.

**Read back.** Store location, mode and stock, time estimate, price and any minimum fee or membership terms. Stop before cart or checkout.

## Report and evidence

Keep evidence to the task. Return the canonical link, date and timezone, selected location or variant, exact evidence and any unverified fields. Include a screenshot only for a material UI state and only through an available artifact route. Follow the [Bot Computer workflow](box-desktop.md) for surface recovery.

For the full task scope and confirmation rules, use [shopping](shopping.md).
