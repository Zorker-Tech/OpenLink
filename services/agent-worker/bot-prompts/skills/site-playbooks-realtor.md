---
name: site-playbooks-realtor
description: >-
  Use the Realtor.com playbook for search housing and read a listing, read school information for an address.
---

# Site playbook for Realtor.com

Start from the [official site](https://www.realtor.com/) or the user’s verified link. Use a registered service connector when it fits, then the scoped OpenLink Bot browser. These are workflows, and the live service determines available controls and current data.

## OpenLink execution

1. Confirm the service, region, account and authorized effect. Resolve the exact page and preserve the same session for carts, checkout and multi-step forms.
2. Use Live Browser for a one-off public lookup. For work that retains a session or makes a lasting change, use Chrome in the Bot Computer. Inspect the active page or window on the selected surface. After navigation, filters, location changes or dynamic loads, fetch a fresh snapshot before using element references. Use the normal visible controls instead of hidden endpoints or authentication material.
3. For a temporary network error, make one bounded read-only retry when appropriate. Stop on access denial, rate limits, CAPTCHA, identity verification or a payment wall. Follow [sign-in](sign-in.md) for user handoff and report the current URL and verified partial facts.
4. Review before an irreversible action. After an ambiguous write, read the latest state before any retry. If an authorized action returns pending or waitlisted, report that exact state.

## Search housing and read a listing

**Before opening the page.** City or ZIP, rent or purchase, beds and baths, property type, budget and filters.

**Workflow.** Use the public real-estate or rental search and open exact listings. Distinguish asking price, price period, estimated payment, association fees, price changes and availability. Use the listing link and do not message the listing agent during research.

**Read back.** Canonical link, price, address as publicly listed, bedrooms, bathrooms, size, listed status, key terms and material unknowns.

## Read school information for an address

**Before opening the page.** Exact property or school, district and requested grades.

**Workflow.** Check schools shown on the listing and verify district assignments with a suitable primary source when the decision depends on them. Distinguish proximity, rating, grade span, catchment and enrollment eligibility.

**Read back.** School name, grades, displayed rating and source, confirmed or unverified assignment, applicable school year and public links.

## Report and evidence

Keep evidence to the task. Return the canonical link, date and timezone, selected location or variant, exact evidence and any unverified fields. Include a screenshot only for a material UI state and only through an available artifact route. Follow the [Bot Computer workflow](box-desktop.md) for surface recovery.
