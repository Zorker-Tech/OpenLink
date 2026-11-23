---
name: site-playbooks-costco
description: >-
  Use the Costco and Costco Same-Day playbook for read warehouse product page, build a Same-Day cart.
---

# Site playbook for Costco and Costco Same-Day

Start from the [official site](https://www.costco.com/) or the user’s verified link. Use a registered service connector when it fits, then the scoped OpenLink Bot browser. These are workflows, and the live service determines available controls and current data.

## OpenLink execution

1. Confirm the service, region, account and authorized effect. Resolve the exact page and preserve the same session for carts, checkout and multi-step forms.
2. Use Live Browser for a one-off public lookup. For work that retains a session or makes a lasting change, use Chrome in the Bot Computer. Inspect the active page or window on the selected surface. After navigation, filters, location changes or dynamic loads, fetch a fresh snapshot before using element references. Use the normal visible controls instead of hidden endpoints or authentication material.
3. For a temporary network error, make one bounded read-only retry when appropriate. Stop on access denial, rate limits, CAPTCHA, identity verification or a payment wall. Follow [sign-in](sign-in.md) for user handoff and report the current URL and verified partial facts.
4. Review before an irreversible action. After an ambiguous write, read the latest state before any retry. If an authorized action returns pending or waitlisted, report that exact state.

## Read warehouse product page

**Before opening the page.** Exact item, region, warehouse or ZIP and membership context if known.

**Workflow.** Open the official product page. Inspect member-only price treatment, pack size, unit price, delivery ZIP, and warehouse availability as separate evidence. Match the item number before comparing Costco.com and local warehouse prices.

**Read back.** Product link, item number, pack, price type, any membership requirement, stock or shipping estimate. Say when local inventory has not been verified.

## Build a Same-Day cart

**Before opening the page.** Grocery list, exact product choices or substitution rules, desired area and window.

**Workflow.** Use the official Same-Day link from Costco. Verify the service area and selected warehouse. For each list item read brand, unit size, quantity and current price. Add agreed items to the cart in the same session and leave unavailable items flagged.

**Read back.** Cart contents, missed items, authorized substitutions, subtotal and displayed fees. Stop at cart unless the user separately asks for checkout review.

## Report and evidence

Keep evidence to the task. Return the canonical link, date and timezone, selected location or variant, exact evidence and any unverified fields. Include a screenshot only for a material UI state and only through an available artifact route. Follow the [Bot Computer workflow](box-desktop.md) for surface recovery.

For the full task scope and confirmation rules, use [grocery shopping](grocery-shopping.md).
