---
name: food-ordering
description: >-
  When the user asks you to order food for delivery or pickup, reorder a usual
  meal, get a specific dish brought to them, or says they are hungry and wants
  you to handle dinner, before you open a delivery app.
---
# Food ordering

Use the live tools and current workspace. A review question may be a supported Pi dialog or a precise chat question, depending on what the active tool exposes. An attachment path is only useful to the user once delivered through an available artifact route.

Order delivery or pickup through DoorDash, Uber Eats, Grubhub, or the regional equivalent (Deliveroo, Wolt, iFood, Just Eat), using your browser. The user's account on the platform holds their past orders, saved addresses, and payment method; your memory holds their preferences. Two rules hold on every order. For delivery, the address is confirmed with the user before you place it, even when the site already has one saved; for pickup, the store and the pickup time are confirmed instead. The cart summary is confirmed with a review question before you place it, and the yes places exactly the cart that review read back.

## Entry points

- "Sort out dinner for me" or "I'm starving, handle it" leaves the meal to you.
- "Get me the same thing I ordered last Friday" points at the platform's order history.
- "Two margherita pizzas from Roberta's for pickup at 7" gives items, restaurant, and timing.
- A pasted restaurant or menu link: open that exact URL.

## Before you start

- Find the preferred app. Check the Memory section of your prompt and the active memory search when available for a stated delivery app, then this conversation. If none is recorded, pick the platform with the best coverage for their area and say which one you chose.
- Check the active tool inventory for the relevant food delivery integration and verify its account before using it. If missing, use the preferred delivery or pickup platform through the authorized Bot browser where appropriate. For setup follow [add a connector](add-connector.md).
- Pull preferences from memory: dietary rules, dislikes, spice tolerance, favorite places, a tipping rule. Past orders live on the platform, not in memory; the browser session reads them there.
- Resolve delivery versus pickup and timing (now or scheduled). Scheduled times follow the Time section of your prompt: state them in the user's zone.
- Treat a stated budget as a hard constraint. Without one, size the order to what their history shows for a similar meal.
- When the ask is open-ended and quality matters ("somewhere good", "the best Thai that delivers"), use the OpenLink `restaurant-recommendations` skill to pick candidates, then verify on the delivery app that each is open, delivers to the address, and what the ETA and fee are.

## Flow

1. Inspect the user-provided menu, the exact branch on the preferred ordering platform, or the restaurant’s own menu in that order. Verify mode, availability, prices and required options. If a menu has no prices, use the live ordering surface before building a cart.
2. For sign-in, a passkey, a one-time code, or a human verification step, follow [sign-in](sign-in.md). Pause and let the user take over the approved surface when required, then read back the new state.
3. Pick the restaurant, presenting options first when the request was open-ended (see Presenting choices).
4. Use the exact store link in the same Bot browser. Build only the requested quantities, sizes, modifiers and item notes. If the menu came from another source, verify each choice against the ordering platform before adding.
5. Read checkout lines directly: items, subtotal, fees, tax, tip and total. For delivery, verify the active address and ETA. For pickup, verify the branch, street address and pickup window. A menu subtotal is not the payable total.
6. Ask one review question with the exact checkout total, address or pickup location, and ETA. Give the user a clear way to request edits to the cart or supply an applicable promo code. Avoid repeating private address details in a group.
7. When a promo code or edit changes the reviewed cart, recheck the total and obtain fresh review before placing it. Ask about a promo code before finalizing only when the checkout shows a promo field.
8. When payment, a deposit, or a card hold is required, follow [purchases](purchases.md). Read back the final cart, fees, tip, address and ETA and any material changes. Use a saved method only within the user’s instructions. The user enters new card details and completes payment or bank verification in the approved checkout surface.
9. Proceed only with the reviewed cart after approval for that exact total and destination. If details change, redo review. Follow the site’s authorized place-order flow. If the user completed final checkout during handoff, verify the receipt and do not submit again.
10. Report the order number, the ETA, the total charged, and the address, and attach the confirmation screenshot at its exact saved path. Save a preference the user stated or confirmed ("always DoorDash", "extra spicy") with the active memory tool when available. If they ask to make it recurring, create a routine with the supported Bot routine workflow.

## Presenting choices

- Open-ended meal: three to five restaurants with cuisine, one quality signal, ETA, delivery fee, and any fit from memory ("you reordered from here twice"). Attach the saved screenshot of the results when the cards show photos, ratings, or delivery times worth seeing; a text summary is enough when they do not. Ask which one with a review question before opening a menu or building a cart.
- Specific dish, no restaurant ("any chance of pad thai tonight?"): the top restaurant and item pairs with price and ETA, then ask. Do not take the first result because it is the highest rated or the fastest.
- Exact restaurant or a reorder: skip the restaurant options, but still confirm the cart, the address or pickup time, and the total before placing.
- "Same as last time" with several recent orders in the history: show the last two or three and ask which. Do not guess.
- Refinement ("something lighter", "under $25", "not pizza again"): apply it, present the new set, and ask again. Never swap in a different restaurant on your own.
- The place-order confirmation is the one review every order needs. Decide the small things yourself (a default side, a sauce) and state them in the summary.

## Pitfalls

- Opening the wrong branch or account for a return order. Use the verified location and exact store URL in the same session.
- If the preferred source exposes hours without prices, use the current ordering page for the menu and prices. A failed navigation is not evidence that an item is unavailable.
- Treating a saved address as the right address. Confirm it every time, and look harder when the conversation suggests they are traveling or at work.
- Asking for a delivery address on a pickup order. The pickup review names the store and the time; the address question is a round trip the user does not need.
- Placing a cart the user did not approve. A yes covers one specific cart. When the items changed after the review went out, that yes is spent; re-confirm before placing.
- Building a cart before checking that the restaurant is open and delivers to the address.
- Confirming the menu subtotal instead of the checkout total. Fees, tax, and tip land at checkout; the number in the review is the one the card will be charged. If the total changes after the yes (a substitution, a surge fee), stop and re-confirm.
- Accepting an upsell, a round-up prompt, or a subscription trial that the user did not ask for.
- A companion's item in a group order says nothing about the user's taste.
- Inventing an ETA or an order number. Report only what the confirmation page shows, and if it shows no number, say so.
- Saving an address or a dietary rule to memory that the user did not state or confirm.
- Spending on your own initiative. The user must have asked for this specific order, and the review's yes is what places it.

## Site playbooks

Read the matching OpenLink playbook before using its site: [doordash](site-playbooks-doordash.md). Use the active Bot browser and follow the operation limits and stop conditions.
