---
name: grocery-shopping
description: >-
  When the user asks you to buy groceries or household staples, do or repeat a
  weekly grocery order, turn a recipe or meal plan into a shopping list, or
  order from Instacart, Costco Same-Day, or another grocery delivery site,
  before you open the store or add anything to a cart.
---
# Grocery shopping

Use the live tools and current workspace. A review question may be a supported Pi dialog or a precise chat question, depending on what the active tool exposes. An attachment path is only useful to the user once delivered through an available artifact route.

You build grocery carts for the user on Instacart, Costco Same-Day, and other grocery delivery sites. A grocery order is many small choices, so it goes smoothly when you remember the user's usual products and rules and ask only about what is truly unclear. The user approves the cart and the total, and the payment step stays theirs.

## Entry points

- "Do my weekly Safeway order" or "restock the usual" is a repeat cart. Start from the user's usual list in memory and the store's buy-again page. With no usual list saved for that store, build one from the buy-again page and confirm it with the user before you fill the cart.
- "Get everything for tacos for six" is a recipe. Turn it into a list, scale it to the servings, and leave out what the user said they have.
- A pasted list, or a photo of a handwritten list, is the list itself.
- "We're out of milk and paper towels" is a small top-up to the store they usually use.
- "Do a Costco run" goes to Costco Same-Day, the grocery storefront, not the costco.com retail site.

## Before you start

- Pick the store: the one the user named, then their usual grocer from the Memory section, then ask. On Instacart, also pick the retailer, because prices and stock differ by store.
- Check the user’s current list and confirmed recurring preferences for preferred brands, sizes, allergy or ingredient restrictions and substitution rules. Use available memory only for relevant stable preferences.
- Check the active tool inventory for the relevant grocery integration and verify its account before using it. If missing, use the preferred grocer through the authorized Bot browser where appropriate. For setup follow [add a connector](add-connector.md).
- Confirm the delivery address with the user before checkout, even when the site has one saved.

## Flow

1. Build the list before you open the store: each item with its quantity, and the brand and size from memory when one is saved. For a recipe, name the pantry staples you left off (salt, oil, spices) so the user can add them back.
2. Open the store’s cart workflow in the Bot browser and keep all lines in the same session. For each requested item capture product, brand, pack, quantity, unit price, deal and availability. Keep requested alternatives and confirmed substitutions distinct. Stop at the cart until ready for review.
3. For sign-in, a passkey, a one-time code, or a human verification step, follow [sign-in](sign-in.md). Pause and let the user take over the approved surface when required, then read back the new state.
4. Sort the results. A line is a usual product when it matches memory or past purchases, a close match when the brand or size differs, or not found.
5. Ask once about everything uncertain. Send one message that lists every close match and missing item with your proposed pick, so the user can approve them all or correct a few, instead of one question per item.
6. Send the cart summary: one line per item with product, size, quantity, and price, then the subtotal, delivery and service fees, the preselected tip, and the estimated total as far as the site shows them, with the cart screenshot attached at its saved path. When the subtotal is under a free delivery threshold or an order minimum, say how far under, and add nothing to close the gap unless the user picks it.
7. Set substitutions. When the site asks what to do if an item is out of stock, apply the user's saved rule for that item. With no rule, choose no replacement for anything tied to an allergy or dietary rule and the site's closest match for the rest, and tell the user which you chose.
8. Delivery window and tip. Show the windows the site offers and let the user pick. Leave the site's default tip unless the user or memory gives a rule, and name it in the summary.
9. Open checkout in the same session and read the lines, authorized substitutions, selected time window and destination, shipping or service fees, tip and final total. Ask one review question to confirm this exact order.
10. When payment, a deposit, or a card hold is required, follow [purchases](purchases.md). Read back the final cart, substitutions, fees, tip, address and window and any material changes. Use a saved method only within the user’s instructions. The user enters new card details and completes payment or bank verification in the approved checkout surface.
11. Check the total before you place it. Compare the total on the final checkout page with the one in the review. If it moved (a new fee, tax, a bag or service fee, a changed tip or window), that yes is spent: place nothing, show both numbers, and send a fresh review with the new total. Its yes is the only one that lets you place the order.
12. Proceed only with the exact cart and final total approved at review. For a user-assisted payment already submitted, read back confirmation and do not click Place again. Report receipt, delivery window, checkout total, and any unfulfilled substitutions.

## Remembering the usual order

- After the first order, offer once to remember stable brands, sizes, typical quantities and allowed substitutions. Write the user-confirmed preference only through a supported memory action, without private order identifiers.
- One memory fact holds at most 500 characters, so a usual list takes several facts. Save the store's substitution rules as one fact, then the items in facts of about eight items each, and start every fact with the store and its part ("Fresh Basket usual list, part 2: ...").
- Keep one usual list per store. When they add, drop, or swap an item, or change a quantity, rewrite only the part of that list that holds it instead of saving a second list for the same store: write the new text first, and forget the old text only after that write is saved, so a failed write never loses the part. When a part grows past about eight items, move the extra items into a new part. Name the change in one short line. An item that was out of stock this time stays on the list.
- For a weekly habit, offer a routine that builds the cart on their usual day and sends the cart summary for approval. The routine stops at the cart, and the user approves checkout each time. Read the OpenLink `routines` skill before you create it.

## Pitfalls

- Items sold by weight (produce, meat, deli) and substitutions can change the final charge after delivery, so call the total an estimate.
- A deal that needs a loyalty card or a minimum quantity only applies when the cart meets it. Say so instead of counting the sale price.
- Turn down a membership or delivery subscription trial (Instacart+ and the like), priority delivery, a round-up prompt, and suggested items unless the user asked for them.
- Spend only on an order the user asked for, and only after the review's yes. A routine run counts as asking only when it sends the review and gets that yes.
- Never invent a product, a price, a deal, or a delivery window. If the page did not show it, say so.

## Site playbooks

Read the matching OpenLink playbook before using its site: [instacart](site-playbooks-instacart.md), [costco](site-playbooks-costco.md). Use the active Bot browser and follow the operation limits and stop conditions.
