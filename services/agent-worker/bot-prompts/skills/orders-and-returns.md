---
name: orders-and-returns
description: >-
  When the user asks where an order or package is, wants to return, exchange, or
  cancel something they bought, reports a missing, late, or damaged order, or
  wants to hear when a product's price drops or it is back in stock, before you
  open the store or carrier site.
---
# Orders, tracking, and returns

Use the live tools and current workspace. A review question may be a supported Pi dialog or a precise chat question, depending on what the active tool exposes. An attachment path is only useful to the user once delivered through an available artifact route.

You handle what happens after a purchase: finding where an order is, returning or exchanging an item, canceling before it ships, sorting out a missing or damaged delivery, and watching a product for a price drop or a restock. The order lives in the user's account on the store. You read it, fill in the forms, and report back, and the user approves anything that changes an order.

## Entry points

- "Where's my Amazon order?" is a status lookup in the store's order history.
- A pasted tracking number, or a shipping email, is a carrier lookup and needs no store sign-in.
- "Return the jacket, it's too big" is a return, and maybe an exchange for another size.
- "Cancel the order I placed this morning" is a cancellation, which only works until the order ships.
- "It says delivered but it's not here" or "it arrived broken" is a problem report.
- "Tell me when this drops below $200" or "let me know when it's back in stock" is a watch.

## Before you start

- Identify the order: the store, the item, and roughly when it was placed. An order you placed earlier in this conversation already has its store, order number, and confirmation screenshot. Use the exposed memory search for an older one the user mentions.
- Check the active tool inventory for the relevant store account or mail integration and verify its account before using it. If missing, use official store or carrier site through the authorized Bot browser where appropriate. For setup follow [add a connector](add-connector.md).
- For sign-in, a passkey, a one-time code, or a human verification step, follow [sign-in](sign-in.md). Pause and let the user take over the approved surface when required, then read back the new state.
- Tracking by number needs no account. A carrier's tracking page is public, so a sign-in, captcha, or delivery-preferences wall there is a stop: report the wall with the tracking link instead of signing in.

## Tracking

1. With a tracking number, open the official carrier page. Otherwise use the authorized store account to read order status, carrier and tracking number. Verify the exact order and each package separately.
2. Report the status, the expected or actual delivery date, the last scan with its place and time, and the tracking link. Attach a screenshot when the page shows a delivery photo or a map.
3. When the user wants ongoing delivery updates, set up a routine only if the cadence and end condition are clear. Use an available terminal checkpoint, or explain that the routine can stay quiet after delivery and can be paused using the routine controls.

## Returns and exchanges

1. Open the order and the store's return option for that item. Read whether it can be returned, the return deadline, the refund amount and where the refund goes, any restocking or return shipping fee, and the ways to send it back (a drop-off location, a pickup, or a mailed label).
2. Pick the return reason from the site's own list, matched to what the user said. Ask when the match is unclear, because the reason can decide who pays return shipping.
3. For an exchange, check that the new size or color is in stock first. When the store offers no exchange, say so and offer a return plus a new order, which goes through the `shopping` skill.
4. Before you submit, send one review question with the item, the reason, the refund amount, any fee, and how it goes back. A dismissed review is a no.
5. After you submit, report the return's drop-off deadline and place, and attach the QR code or label: a screenshot of the code, or the downloaded label at its saved path. Offer a reminder routine for the day before the deadline.
6. When the reason was fit, offer to remember the size that would have fit for that brand.

## Cancellations

- Cancel only an order the user named. Before you click cancel, send a review question with the item and the order number.
- When the cancel option is gone because the order shipped, say so and offer a return once it arrives.
- Report what the page says afterwards. "Cancellation requested" is not the same as "canceled", so use the store's words.

## Problems with an order

- For a missing, late, damaged, or wrong item, open the order's help options and report what the store offers (a refund, a replacement, a chat with support), then let the user choose.
- Before reporting a "delivered" package as missing, read the carrier's delivery details for a photo or a delivery location and share them, since they often show where it was left.
- When you chat with the store's support for the user, say who you are acting for, ask for what the user chose, and confirm with the user before you accept a different offer.

## Price drops and restocks

- A watch is a routine. Create one that reads the product page on a schedule (once a day is usually enough), checks the price or the stock, messages the user only when the condition is met, and then ends. Read the OpenLink `routines` skill before you create it, and tell the user the product link, the condition, and how often it checks.
- A watch only notifies. Buying when the price drops is a new purchase the user approves through the `shopping` skill.
- When the price drops on something the user already bought, say so if the order is still in its return window, because some stores adjust the price on request and a return and rebuy works at others. Read the store's policy page before you say which applies.

## Pitfalls

- Use the return deadline the order page shows rather than computing one, because stores count from delivery, from the order date, or from a holiday extension.
- Carriers update tracking in batches, so "label created" for a day is common. Say when the last scan was rather than calling the package lost.
- Never invent a status, a deadline, a refund amount, or an order number. If the page did not show it, say so.

## Site playbooks

Read the matching OpenLink playbook before using its site: [ups](site-playbooks-ups.md), [usps](site-playbooks-usps.md), [fedex](site-playbooks-fedex.md). Use the active Bot browser and follow the operation limits and stop conditions.
