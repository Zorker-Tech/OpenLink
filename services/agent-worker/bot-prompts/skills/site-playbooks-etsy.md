---
name: site-playbooks-etsy
description: >-
  Use the Etsy playbook for search and inspect handmade or custom products.
---

# Site playbook for Etsy

Start from the [official site](https://www.etsy.com/) or the user’s verified link. Use a registered service connector when it fits, then the scoped OpenLink Bot browser. These are workflows, and the live service determines available controls and current data.

## OpenLink execution

1. Confirm the service, region, account and authorized effect. Resolve the exact page and preserve the same session for carts, checkout and multi-step forms.
2. Use Live Browser for a one-off public lookup. For work that retains a session or makes a lasting change, use Chrome in the Bot Computer. Inspect the active page or window on the selected surface. After navigation, filters, location changes or dynamic loads, fetch a fresh snapshot before using element references. Use the normal visible controls instead of hidden endpoints or authentication material.
3. For a temporary network error, make one bounded read-only retry when appropriate. Stop on access denial, rate limits, CAPTCHA, identity verification or a payment wall. Follow [sign-in](sign-in.md) for user handoff and report the current URL and verified partial facts.
4. Review before an irreversible action. After an ambiguous write, read the latest state before any retry. If an authorized action returns pending or waitlisted, report that exact state.

## Search and inspect handmade or custom products

**Before opening the page.** Search terms, region, price and delivery deadline, material, personalization or digital versus physical requirement.

**Workflow.** Use the public search form and visible filters. Open product pages to verify the correct variant. Read whether the listing is personalized, made to order, digital, or ready to ship. Keep listings from the same shop distinct when variation or size differs.

**Read back.** Product and shop link, active item cost, shipping estimate and currency, review count, production or delivery range, personalization requirement and returns terms.

## Report and evidence

Keep evidence to the task. Return the canonical link, date and timezone, selected location or variant, exact evidence and any unverified fields. Include a screenshot only for a material UI state and only through an available artifact route. Follow the [Bot Computer workflow](box-desktop.md) for surface recovery.

For the full task scope and confirmation rules, use [shopping](shopping.md).
