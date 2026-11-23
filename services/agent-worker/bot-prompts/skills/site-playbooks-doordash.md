---
name: site-playbooks-doordash
description: >-
  Use the DoorDash playbook for read a restaurant menu, build a pickup or delivery cart, place after exact review, discover stores.
---

# Site playbook for DoorDash

Start from the [official site](https://www.doordash.com/) or the user’s verified link. Use a registered service connector when it fits, then the scoped OpenLink Bot browser. These are workflows, and the live service determines available controls and current data.

## OpenLink execution

1. Confirm the service, region, account and authorized effect. Resolve the exact page and preserve the same session for carts, checkout and multi-step forms.
2. Use Live Browser for a one-off public lookup. For work that retains a session or makes a lasting change, use Chrome in the Bot Computer. Inspect the active page or window on the selected surface. After navigation, filters, location changes or dynamic loads, fetch a fresh snapshot before using element references. Use the normal visible controls instead of hidden endpoints or authentication material.
3. For a temporary network error, make one bounded read-only retry when appropriate. Stop on access denial, rate limits, CAPTCHA, identity verification or a payment wall. Follow [sign-in](sign-in.md) for user handoff and report the current URL and verified partial facts.
4. Review before an irreversible action. After an ambiguous write, read the latest state before any retry. If an authorized action returns pending or waitlisted, report that exact state.

## Read a restaurant menu

**Before opening the page.** Store link or confirmed store location, service method and menu needed.

**Workflow.** Open the exact store and switch pickup or delivery as needed. Read categories, items, price, availability, required choices, allergy labels and meaningful modifiers. Scroll normally and load relevant sections only.

**Read back.** Store URL, active mode, item names, menu categories, prices, sizes and modifiers, plus any unavailable or unconfirmed options.

## Build a pickup or delivery cart

**Before opening the page.** Store, quantities, options, pickup or requested address, allergies and substitution rules.

**Workflow.** Use the same active store and build only the agreed items. Check each required modifier, availability, account/address, pickup location and pacing. Open review only when needed and preserve the cart.

**Read back.** Read back cart, subtotal, service and delivery fees, tax, tip, total and ETA. Stop before the final order action.

## Place after exact review

**Before opening the page.** Guest or signed-in checkout, approved cart and exact total plus the intended address or pickup.

**Workflow.** Refresh review and compare items, address, fees, tip and total. If anything changes, reconfirm. Follow the payment and handoff rules in the parent skill, and avoid resubmission after any unknown state.

**Read back.** Receipt or order number, total charged, location, ETA and verified current state. Report payment or approval required if checkout remains pending.

## Discover stores

**Before opening the page.** Cuisine or items, delivery or pickup area, time window and dietary constraints.

**Workflow.** Search the relevant location, filter by mode, and open candidates to verify that the branch is actually serving. Read the active menu, delivery minimums, ETA and fees.

**Read back.** Direct URLs for matching branches and comparison of delivered cost or pickup timing.

## Report and evidence

Keep evidence to the task. Return the canonical link, date and timezone, selected location or variant, exact evidence and any unverified fields. Include a screenshot only for a material UI state and only through an available artifact route. Follow the [Bot Computer workflow](box-desktop.md) for surface recovery.

For the full task scope and confirmation rules, use [food ordering](food-ordering.md).
