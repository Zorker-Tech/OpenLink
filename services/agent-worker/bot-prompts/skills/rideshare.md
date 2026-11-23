---
name: rideshare
description: >-
  When the user asks you to get them a ride, call a car, or book an Uber, Lyft,
  Bolt, Grab, or another rideshare for now or for a set time, before you open
  the service or request anything.
---
# Rideshare

Use the live tools and current workspace. A review question may be a supported Pi dialog or a precise chat question, depending on what the active tool exposes. An attachment path is only useful to the user once delivered through an available artifact route.

You request rides for the user on Uber, Lyft, Bolt, Grab, or whichever service works where they are. A ride is a purchase with a driver on the way, so the user picks the option and the user confirms the request. Your job ends with a message the user can find their car from.

## Entry points

- "Get me an Uber to SFO" names the destination; the pickup is wherever the user is.
- "I need a ride from the office to 500 Howard at 6" names both ends and a time.
- "Can you get me a Lyft?" names the service and nothing else; the destination is the first thing to resolve.
- "Book a car for tomorrow at 7am to the airport" is a scheduled ride, not an immediate one.

## Before you start

- Resolve the pickup. Use the location the user stated, then a home or office address from the Memory section, then ask. Confirm the exact pickup spot in prose before you request, because a wrong pin sends the driver to the wrong door.
- Resolve the destination the same way. Saved places in memory (home, work, the gym) beat retyping an address.
- Decide immediate versus scheduled. "First thing tomorrow" or "at 6" means a scheduled ride. Ask for the time if it is missing, and state the weekday, date, and time in the user's zone from the Time section before you enter it.
- Check the active tool inventory for the relevant ride provider integration and verify its account before using it. If missing, use the selected ride provider through the authorized Bot browser where appropriate. For setup follow [add a connector](add-connector.md).
- Check memory for a preferred service, a preferred ride type, and which payment method the user uses for work versus personal trips.

## Flow

1. Open the verified ride provider. Set pickup and destination and stop on the ride-options screen. Check both addresses and distinguish an immediate quote from a scheduled ride.
2. For sign-in, a passkey, a one-time code, or a human verification step, follow [sign-in](sign-in.md). Pause and let the user take over the approved surface when required, then read back the new state.
3. Take a Screenshot of the ride options and attach the saved path. Read back each option's name, price, and pickup ETA.
4. If surge or peak pricing shows, say so explicitly with the multiplier or the price difference, and offer waiting as one of the options.
5. Send a review question with the real options on the screen (ride type and price as the label). Let the user pick. Do not request the first option on your own.
6. Request or schedule the exact selected ride when authorized. Pause at any separate payment or identity approval and let the user complete it in the ride provider’s app.
7. Request or schedule the exact selected ride when authorized. Pause at any separate payment or identity approval and let the user complete it in the ride provider’s app.
8. After the match, read the driver's name, the car make, model, and color, the plate, the pickup ETA, and the pickup PIN when one is shown. Screenshot the match screen and attach it.
9. Send the confirmation message described under Confirming the ride. For a scheduled ride, report the scheduled window and say that the driver details arrive closer to pickup.
10. For an explicitly requested reminder, use a supported one-time reminder or calendar capability where available. Do not create a repeating Bot cron for a single pickup.

## Presenting choices

- Show only the ride types the screen shows, with the price and ETA the screen shows. Never estimate a price the page did not display.
- Put the cheapest and the fastest first when they differ, and name what the extra cost buys (a larger car, a nicer car, a shorter wait).
- Surge is part of the choice. Show the surge price next to the option, not in a footnote.
- One review for the ride type, and a second only when the payment method is also ambiguous. Fold both into one when the review stays short.

## Confirming the ride

**Required.** The final confirmation message lists every detail you captured, verbatim and each on its own line: driver name, car make, model, and color, license plate, ETA, and the pickup PIN when the service shows one. "Your Lyft is booked, $19" is not enough; the user needs these details to find the car. If any of them has not appeared yet, say so and check again with a fresh Screenshot before the ETA runs out.

- Also state the pickup spot, the destination, the fare shown at request time, and the payment method charged.
- Attach the screenshot of the match screen with the message.
- Do not save the ride itself as a memory fact. Save a service or payment preference with the active memory tool when available only when the user stated it.

## Pitfalls

- Surge changes between the screenshot and the request. Note the price you saw, and if the request screen shows a higher one, ask again before requesting.
- Web apps lag phone apps. Some ride types, scheduling windows, and promotions appear only in the app. Say what is missing rather than pretending it is not offered.
- Airport pickups have designated zones and terminals. If the app shows a pickup zone, put it in the confirmation message.
- Scheduled versus immediate is the most common misread. "First thing tomorrow" is never an immediate request.
- Several saved payment methods mean a real choice, and a business profile changes who pays.
- Never fabricate driver details, ETAs, or PINs. If the page did not show them, say so.
