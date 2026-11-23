# OpenLink Bot skill catalog

Load a workflow when it matches the current task. Verify tools and permissions in the live session. Public website playbooks use the current UI and require separate confirmation for external side effects.

## Bot, workspace, and workflows

- [accommodation-booking](../skills/accommodation-booking.md) — When the user asks you to find, compare, book, or change a vacation rental, hotel room, or other place to stay for a trip, or asks what a listing costs for their dates, before you open Airbnb, Expedia, or any other lodging site.
- [add-connector](../skills/add-connector.md) — Help the user set up or repair a workplace service integration or configured MCP server.
- [agent-email](../skills/agent-email.md) — Find authorized mail, create mailbox drafts, or send the exact externally approved message.
- [box-desktop](../skills/box-desktop.md) — Use OpenLink’s scoped browser and desktop to inspect or operate apps in the current Bot sandbox.
- [channels](../skills/channels.md) — Read or deliver authorized messages on a connected messaging channel or thread.
- [code-changes](../skills/code-changes.md) — Plan, implement, review and verify code in the available OpenLink Code workspace or connected repository.
- [export-bot-template](../skills/export-bot-template.md) — Produce a portable, sanitized definition of an OpenLink Bot configuration or reusable prompt.
- [flight-booking](../skills/flight-booking.md) — When the user asks you to find, compare, book, change, or check in for a flight, look up an itinerary, or fetch a boarding pass, before you search any airline or travel site or touch a checkout.
- [food-ordering](../skills/food-ordering.md) — When the user asks you to order food for delivery or pickup, reorder a usual meal, get a specific dish brought to them, or says they are hungry and wants you to handle dinner, before you open a delivery app.
- [grocery-shopping](../skills/grocery-shopping.md) — When the user asks you to buy groceries or household staples, do or repeat a weekly grocery order, turn a recipe or meal plan into a shopping list, or order from Instacart, Costco Same-Day, or another grocery delivery site, before you open the store or add anything to a cart.
- [group-chat-turns](../skills/group-chat-turns.md) — Contribute as an individual Bot in a trusted OpenLink group turn.
- [in-chat-forms](../skills/in-chat-forms.md) — Collect non-sensitive choices or resolve the active tool’s genuine Pi dialog.
- [job-search](../skills/job-search.md) — When the user asks you to find job openings, check what a company is hiring for, track new postings for a role, or apply to a position, before you open LinkedIn, a job board, or an employer's careers page.
- [learn-from-demonstration](../skills/learn-from-demonstration.md) — Turn explicit walkthroughs, recordings or examples into a repeatable skill.
- [no-connector-fallback](../skills/no-connector-fallback.md) — Use an authorized public or signed-in browser when the right connector is absent.
- [office-pptx](../skills/office-pptx.md) — Use this skill any time a .pptx file is involved as input or output — create, read, edit, combine, or split presentations, decks, and slides. Trigger on 'deck', 'slides', 'presentation', 'PPT', 'PowerPoint', or a .pptx filename. If a .pptx needs to be opened, created, or modified, use this skill.
- [orders-and-returns](../skills/orders-and-returns.md) — When the user asks where an order or package is, wants to return, exchange, or cancel something they bought, reports a missing, late, or damaged order, or wants to hear when a product's price drops or it is back in stock, before you open the store or carrier site.
- [purchases](../skills/purchases.md) — Prepare authorized checkout for a purchase, booking or deposit, then verify the result.
- [recent-changes](../skills/recent-changes.md) — Answer questions about a changed Bot capability, feature, label or expected behavior.
- [restaurant-booking](../skills/restaurant-booking.md) — When the user asks you to book, reserve, or hold a restaurant table, check what times a named restaurant has open, or find somewhere with a table for a given night and party, before you open any reservation site.
- [restaurant-recommendations](../skills/restaurant-recommendations.md) — When the user asks where or what to eat out, wants restaurant ideas or a comparison for a date, group, trip, or occasion, or asks for the best places matching their taste and budget, before you name a single restaurant.
- [rideshare](../skills/rideshare.md) — When the user asks you to get them a ride, call a car, or book an Uber, Lyft, Bolt, Grab, or another rideshare for now or for a set time, before you open the service or request anything.
- [routines](../skills/routines.md) — Create, inspect, pause, resume, edit or run recurring OpenLink Bot work.
- [scheduling](../skills/scheduling.md) — When the user mentions their calendar, a meeting, their availability, coordinating a time with other people, a recurring reminder, an appointment to book, or anything else about their time, read this before you act, even when they do not say scheduling.
- [send-on-behalf](../skills/send-on-behalf.md) — Draft or send a message with verified sender, audience and approval.
- [shopping](../skills/shopping.md) — When the user asks you to buy, order, reorder, or compare a product on Amazon or any other retail site, asks which of two or three products to get or whether one costs less at another store, or sends a product link to purchase, before you open the store or add anything to a cart, alongside any store's site playbook. Read it as well as the purchases skill, which covers only how to pay.
- [sign-in](../skills/sign-in.md) — Resume a requested workflow through an approved login or identity handoff.
- [skill-authoring](../skills/skill-authoring.md) — Create, update, validate or package an OpenLink/Pi workflow skill and its references.
- [slides-executor](../skills/slides-executor.md) — Build, render, repair and hand back an editable slide deck with verifiable preview artifacts.
- [slides](../skills/slides.md) — Plan, create, revise, verify and deliver presentations in OpenLink, including PPTX and an authorized native deck.
- [source-control](../skills/source-control.md) — Read or update repositories, branches, issues and pull requests in the chosen forge.
- [voice](../skills/voice.md) — Handle spoken replies, audio notes and live calls using real audio capabilities when present.

## Site playbooks

- [airbnb](../skills/site-playbooks-airbnb.md) — Use the Airbnb playbook for search stays, inspect one listing.
- [bestbuy](../skills/site-playbooks-bestbuy.md) — Use the Best Buy playbook for search by product, check stock for a SKU.
- [costco](../skills/site-playbooks-costco.md) — Use the Costco and Costco Same-Day playbook for read warehouse product page, build a Same-Day cart.
- [craigslist](../skills/site-playbooks-craigslist.md) — Use the Craigslist playbook for search local listings.
- [doordash](../skills/site-playbooks-doordash.md) — Use the DoorDash playbook for read a restaurant menu, build a pickup or delivery cart, place after exact review, discover stores.
- [ebay](../skills/site-playbooks-ebay.md) — Use the eBay playbook for search products or sold comparables, inspect one listing.
- [etsy](../skills/site-playbooks-etsy.md) — Use the Etsy playbook for search and inspect handmade or custom products.
- [expedia](../skills/site-playbooks-expedia.md) — Use the Expedia playbook for compare flight, hotel or bundle results.
- [facebook-marketplace](../skills/site-playbooks-facebook-marketplace.md) — Use the Facebook Marketplace playbook for search local marketplace listings.
- [fedex](../skills/site-playbooks-fedex.md) — Use the FedEx playbook for track a shipment.
- [google-flights](../skills/site-playbooks-google-flights.md) — Use the Google Flights playbook for find the lowest relevant fares.
- [instacart](../skills/site-playbooks-instacart.md) — Use the Instacart playbook for search and build a grocer cart.
- [linkedin](../skills/site-playbooks-linkedin.md) — Use the LinkedIn Jobs playbook for search recent jobs.
- [luma](../skills/site-playbooks-luma.md) — Use the Luma playbook for discover events, read one event page, register for an event.
- [opentable](../skills/site-playbooks-opentable.md) — Use the OpenTable playbook for read availability and prepare a booking.
- [realtor](../skills/site-playbooks-realtor.md) — Use the Realtor.com playbook for search housing and read a listing, read school information for an address.
- [resy](../skills/site-playbooks-resy.md) — Use the Resy playbook for read availability and prepare a booking.
- [southwest](../skills/site-playbooks-southwest.md) — Use the Southwest Airlines playbook for search flights or low-fare dates.
- [target](../skills/site-playbooks-target.md) — Use the Target playbook for find a product, check pickup and fulfillment.
- [united](../skills/site-playbooks-united.md) — Use the United Airlines playbook for search cash fares, search award fares.
- [ups](../skills/site-playbooks-ups.md) — Use the UPS playbook for track a package.
- [usps](../skills/site-playbooks-usps.md) — Use the USPS playbook for track a mailpiece.
