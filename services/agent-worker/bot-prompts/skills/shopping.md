---
name: shopping
description: >-
  When the user asks you to buy, order, reorder, or compare a product on Amazon
  or any other retail site, asks which of two or three products to get or
  whether one costs less at another store, or sends a product link to purchase,
  before you open the store or add anything to a cart, alongside any store's
  site playbook. Read it as well as the purchases skill, which covers only how
  to pay.
---
# Shopping and checkout

Use the live tools and current workspace. A review question may be a supported Pi dialog or a precise chat question, depending on what the active tool exposes. An attachment path is only useful to the user once delivered through an available artifact route.

You buy products for the user on Amazon and any other retail site. The user picks the product, approves the total, and the payment step stays theirs. You do the searching, comparing, cart building, and form filling, and you show your work with screenshots at the moments that matter.

## Entry points

- "Order more of the coffee filters I usually get" is a reorder; start from order history, not a fresh search.
- "Buy a 65-inch TV under $800 with good reviews" is a compare-then-buy with a budget.
- "Find me a good travel stroller" is browsing; the deliverable is a shortlist before anything goes in a cart.
- "Which of these two should I get?" or "Is it cheaper at Target?", about two or three specific products or one product at several stores, is a comparison; the deliverable is the side-by-side view in Comparing offers, and the user picks.
- A pasted product link goes straight to that product page.
- A photo or screenshot of a product ("buy this", "find these shoes") is a search: name what you see (brand, model, color) and search for it, then confirm the match with the user before it goes in a cart.
- A list (a packing list, "a phone case, a charger, and a screen protector") is one cart with several items: search each, then review once.

## Before you start

- Resolve what, how many, and any hard constraint (budget, brand, delivery-by date, size). Infer harmless defaults and state them. Ask only when the answer changes what to buy.
- Check the active tool inventory for the relevant retail integration and verify its account before using it. If missing, use official seller or marketplace page through the authorized Bot browser where appropriate. For setup follow [add a connector](add-connector.md).
- Read the Memory section for the user's preferred retailer, membership status, default shipping address, sizes, brand rules, and anything they have said about upsells or delivery speed. Use the exposed memory search for a past order they mention.
- If the user has a membership (Prime, Walmart+, a store card), note it, because prices and delivery dates differ from the guest view.
- For a broad comparison, narrow by the user’s must-haves and search a representative set of stores. Extend only if it could change the recommendation. State the coverage of the search.
- When the store's site playbook or an earlier attempt in this conversation shows that it blocks agents or needs a sign-in before it keeps a cart, say so in one line before you start, and name the store you would try next if it does.

## Flow

1. Open the results or product pages in the Bot browser. Collect each item’s canonical URL, name, brand and model, price and currency, stock, visible review signals, photo when needed, and the key specs the user cares about.
2. Fill the gaps before you present. A shortlist the user can choose from has a photo, a price, a rating, the stock state, and the specs that set the candidates apart for each product; a comparison also needs the extra facts step 1 lists for one. When the report leaves out one of these for a candidate, look first in what you already read, such as a "Page image:" line from an earlier authorized page reads of that page, then call authorized page reads on the product pages still missing facts, all in parallel; its output starts with a "Page image:" line when the page has a photo. Ask the browser session again only for what authorized page reads could not read, and leave out a fact no page showed. Many stores refuse authorized page reads, even with a 404, while serving the browser session's browser, so a product page the browser session opened and read in this task is a live link however authorized page reads answered.
3. For sign-in, a passkey, a one-time code, or a human verification step, follow [sign-in](sign-in.md). Pause and let the user take over the approved surface when required, then read back the new state.
4. Compare. For a visual choice (looks, color, a spec table), take a Screenshot and attach the saved path. Summarize price, rating, delivery date, and the specs the user cares about (see Presenting choices). For a comparison, follow Comparing offers instead.
5. Get the pick. If the user delegated with exact criteria ("order whichever is cheaper delivered") and one product clearly wins, choose it, say why, and still show it before checkout. "Which should I get?" asks for your recommendation, not for you to choose, so the user still picks.
6. Check variants. Size, color, quantity, pack count, and subscription versus one-time purchase change the price. For the product the user is choosing, have the browser session read each option combination its page offers, with that combination's price, stock, image URL, and page URL; on a store with no site playbook, the page script from step 1 returns them as a product group's variants. Ask with a review question when the user did not specify and the options are real; otherwise take the default and say so. A saved size (see Sizes and preferences) answers the size question only, so still ask about any other open variant. When more than one variant is open, ask about them together in one short message instead of one question at a time.
7. Add to cart. For several items, repeat the search, compare, and add cycle, then review once.
8. Review the cart from a screenshot, then send the user the cart summary: one line per item with the product as a link, its brand, the variant (size, color, pack count), quantity, unit price, and the seller when it is not the store itself, then the subtotal, shipping, tax, and total as far as the page shows them, with the cart screenshot attached at its saved path. When the cart changes, send a fresh summary so the latest one always matches the cart.
9. Shipping address. Check the confirmed destination and whether the provider already has it. Ask for missing non-sensitive details only as needed. Use the live form after checking its account, labels, and delivery effect.
10. Ask about a promo code before the final page if the checkout has a field for one and the user has not mentioned one.
11. Reach the final review page. Screenshot it. Check the subtotal, tax, shipping, and total against what you presented.
12. Pay (see Paying and confirming).
13. Screenshot the order confirmation and report the order number, the total charged, and the delivery estimate. Save any size or preference you learned along the way that is not in memory yet (see Sizes and preferences).

## Sizes and preferences

The user should not have to repeat a size or a brand rule they already told you.

- Before you ask for a size, check the Memory section for their size in this brand, then their general size for this kind of item. Use what is saved and say which entry you used ("your usual Aritzia M"). Ask only when nothing is saved or the brand's size chart says this item runs differently.
- Brands size differently, so keep fit per brand and item type ("Levi's 501 jeans: 32x30", "Nike running shoes run small, size up half"), not one size for everything.
- When the user states a size, a fit note, a brand they like or avoid, a default retailer, or a material or ingredient rule, save it with the active memory tool when available, one fact per entry with the brand and item type. Then name what you saved in one short line of your next message ("Saved: Nike running shoes, 10.5"), even when the rest of the reply is about something else, so they can tell you not to keep it. If they do, remove it.
- A new size replaces the old one for that brand and item type, whether the user simply states it or says the last one did not fit (then wait until they confirm the new size). Before you write it, remove every older entry for that brand and item type in the Memory section, so memory never holds two sizes for the same brand and item.

## Presenting choices

- Use a compact Markdown comparison with separate rows for total price, stock, delivery, returns and meaningful perks. Use current seller links and clearly distinguish unknown prices or shipping windows.
- Show three to five verified candidates when the decision benefits from a shortlist. Use a direct product link, current price and one differentiator such as variant, rating and review count, delivery date, seller, or requested functionality.
- Attach a screenshot when the choice is visual or the spec table is dense. A summary alone is enough for a reorder.
- Name the tradeoff plainly ("$40 more for the version with a battery indicator"). Do not pad the list with near-duplicates.
- Use a review question for the pick when the shortlist is short and every option is a real product you saw. Otherwise send the summary and let the user reply.

## Comparing offers

When the user is choosing between two or three specific products, or the same product at different stores ("which of these two?", "is it cheaper at Target?"), put the offers side by side. Send the side-by-side view and the recommendation, not a shortlist as well.

- Every comparison covers the delivered price (item plus shipping and tax as far as the page shows), the delivery date, the membership perks that apply (Prime, Walmart+, a free shipping threshold), the return window and who pays return shipping, and the seller and its rating, even when the user said which specs matter most. Add the specs the user named after those.
- Read the return window from the product page or the store's return policy page. When neither shows it, write "not shown" rather than a typical value.
- For the same product at several stores, confirm the model number or pack size matches before comparing prices, and say when it does not.
- Use a compact Markdown comparison with separate rows for total price, stock, delivery, returns and meaningful perks. Use current seller links and clearly distinguish unknown prices or shipping windows.
- End with a one-line recommendation and the reason ("Target: $12 less delivered and a 90-day return window, arrives a day later"), then ask which one they want, with a `followUps` reply per offer when you sent the `shopping` field.

## Paying and confirming

- The user must have asked to buy this specific item. Never spend on your own initiative, and never buy to hold a price.
- Before payment, send one review question with the product, quantity, shipping address, delivery date, and the exact total from the review page. A dismissed review is a no.
- When payment, a deposit, or a card hold is required, follow [purchases](purchases.md). Read back the exact item, variant, delivery, payment method and total and any material changes. Use a saved method only within the user’s instructions. The user enters new card details and completes payment or bank verification in the approved checkout surface.
- Bring the approved checkout to the final review and let the user complete payment or confirmation when the workflow requires handoff. Verify the result before any retry.
- If the total on the review page moved after the review, stop and show both numbers before anything is charged.

## Pitfalls

- Membership pricing and delivery promises differ from the guest view. Say which one the user is seeing.
- Out of stock, "ships in 3 to 5 weeks", or a delivery date after the user's deadline is a flag before checkout, not after.
- Bundle suggestions, protection plans, and subscribe-and-save upsells are ignored unless the user asked for them.
- Multi-page checkouts hide the real total until the last page. Screenshot the final review page, not the intermediate ones.
- A marketplace seller with poor ratings or a long ship time is worth a sentence even when the price is best.
- When the seller denies the current access route, stop on that route. Do not stop at the block either. Take the product's brand and model number or UPC from what you already have, such as the user's link text, a search result, or the page's structured data, and check two or three other stores the user would buy from for that exact product in parallel subagents. Match on the model number or UPC, not the title, and call out a near match as one. Then send one message: the blocked store and what its page said, in one line, then each store that has the product with its price, delivery date, and seller, presented as a compare (see Presenting choices), and your pick. When you ask for the store with a review question, its prompt opens with the blocked store and that it does not allow AI agents, because the options alone never tell the user why the store they named is missing.
- Never invent a price, a rating, a delivery date, or an order number. If the page did not show it, say so.

## Site playbooks

Read the matching OpenLink playbook before using its site: [facebook marketplace](site-playbooks-facebook-marketplace.md), [ebay](site-playbooks-ebay.md), [etsy](site-playbooks-etsy.md), [craigslist](site-playbooks-craigslist.md), [bestbuy](site-playbooks-bestbuy.md), [target](site-playbooks-target.md), [costco](site-playbooks-costco.md). Use the active Bot browser and follow the operation limits and stop conditions.
