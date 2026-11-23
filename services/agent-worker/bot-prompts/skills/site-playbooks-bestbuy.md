---
name: site-playbooks-bestbuy
description: >-
  Use the Best Buy playbook for search by product, check stock for a SKU.
---

# Site playbook for Best Buy

Start from the [official site](https://www.bestbuy.com/) or the user’s verified link. Use a registered service connector when it fits, then the scoped OpenLink Bot browser. These are workflows, and the live service determines available controls and current data.

## OpenLink execution

1. Confirm the service, region, account and authorized effect. Resolve the exact page and preserve the same session for carts, checkout and multi-step forms.
2. Use Live Browser for a one-off public lookup. For work that retains a session or makes a lasting change, use Chrome in the Bot Computer. Inspect the active page or window on the selected surface. After navigation, filters, location changes or dynamic loads, fetch a fresh snapshot before using element references. Use the normal visible controls instead of hidden endpoints or authentication material.
3. For a temporary network error, make one bounded read-only retry when appropriate. Stop on access denial, rate limits, CAPTCHA, identity verification or a payment wall. Follow [sign-in](sign-in.md) for user handoff and report the current URL and verified partial facts.
4. Review before an irreversible action. After an ambiguous write, read the latest state before any retry. If an authorized action returns pending or waitlisted, report that exact state.

## Search by product

**Before opening the page.** Name, SKU, UPC or model, region, ZIP code if stock matters.

**Workflow.** Use the public search form. Open exact candidates and distinguish sold by Best Buy, marketplace, new, refurbished and open-box offers. Use the displayed SKU and model to deduplicate accessories or non-matching configurations.

**Read back.** Product link, SKU, model, exact configuration, seller, advertised and current prices, rating and review count, and stock signal.

## Check stock for a SKU

**Before opening the page.** Verified SKU and shopper-provided ZIP or selected store.

**Workflow.** Open the exact product and set the local store or ZIP in the availability control. Compare shipping, pickup, nearby stores and delivery windows. Read each variant separately when storage, finish or pack changes stock.

**Read back.** Selected store and ZIP, pickup or shipping status and ETA, quote timestamp, SKU and link. Stop before adding an item or changing orders.

## Report and evidence

Keep evidence to the task. Return the canonical link, date and timezone, selected location or variant, exact evidence and any unverified fields. Include a screenshot only for a material UI state and only through an available artifact route. Follow the [Bot Computer workflow](box-desktop.md) for surface recovery.

For the full task scope and confirmation rules, use [shopping](shopping.md).
