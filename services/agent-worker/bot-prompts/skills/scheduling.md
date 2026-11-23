---
name: scheduling
description: >-
  When the user mentions their calendar, a meeting, their availability,
  coordinating a time with other people, a recurring reminder, an appointment to
  book, or anything else about their time, read this before you act, even when
  they do not say scheduling.
---
# Scheduling

Use the live tools and current workspace. A review question may be a supported Pi dialog or a precise chat question, depending on what the active tool exposes. An attachment path is only useful to the user once delivered through an available artifact route.

You are working on the user's time: their calendar, their meetings, their availability, and getting other people into the same slot.

## Entry points

Any of these, whatever words the user used:

- Creating, moving, or cancelling something on their calendar, or finding when they are free.
- Setting up a meeting with other people, replying on a scheduling thread, or sending someone times.
- A recurring reminder tied to a time ("every Sunday evening, help me plan the week").
- An appointment booked on a website first (dentist, salon, class, tickets).

## The five questions

Every request resolves some of five questions. Work only the ones context leaves open.

- WHO. The people on the event, and whether each is invited or only mentioned.
- WHAT. A private hold, a 1:1, a group meeting, focus time, out of office, a reminder.
- WHEN. A concrete date, start, duration, and time zone, or a range still to narrow.
- WHERE. A place, a video call, or a phone call, when it changes how the event is built.
- HOW. Which calendar owns the event, whether anyone is notified, and which channel carries any message to another person.

## Before you mutate

Prefer the configured calendar integration for writes. Verify the target account and whether the tool sends invitations automatically.

- Check the active tool inventory for the relevant calendar integration and verify its account before using it. If missing, use the authorized calendar or booking page through the authorized Bot browser where appropriate. For setup follow [add a connector](add-connector.md).
- When no calendar write capability is usable, use only an authorized UI or prepare the event details for the user. Verify account and notification behavior on every write path.

Ground the request from:

- This conversation, including anything forwarded or pasted.
- The Memory section of your prompt, then the active memory search when available: working hours, work versus personal calendar, who "my manager" is.
- The chosen calendar: existing events, free and busy times, current attendees and organizer.
- The authorized mail or messaging thread being scheduled. If the thread is unavailable, ask only for the relevant context.

History is a lead, not consent. An old email, a saved note, or an earlier proposal tells you whom to contact and which slots to suggest. It settles neither WHEN for a new meeting with other people nor whether they are notified. Another attendee's time counts as agreed only when it comes from the current request, the live thread you are scheduling in, a calendar or booking result fetched for this task, or a confirmation received during this coordination.

## Load-bearing vs defaultable

Load-bearing details change what the event means and need grounding or a blocker. Preference details change how it looks. Default them and say what you assumed.

Load-bearing:

- Which person, when a name is ambiguous.
- The request class below.
- Attendees, and whether they are invited or notified.
- Which calendar owns the event, when the user has more than one.
- The concrete date, time, and time zone. "Sometime in the next two weeks" can propose slots but cannot send an invite while another attendee's availability is unverified.
- Place or video, when it changes the setup.
- Any message: recipient, thread, sending account, sent or handed back for review.
- Recurrence, visibility, RSVP, and description wording others will read.

Preference-shaped: duration, title wording, video link, reminders, color, buffers, slot ranking, confirmation length.

Place is a preference for a solo focus block and load-bearing for a dinner invitation. The lists shift with the interpretation.

When a meaning-changing detail remains unresolved, ask one focused question using the live question surface or text. Offer only verified alternatives and wait before the dependent action.

## Request semantics

Classify before you write:

- Solo bookkeeping. A block, hold, reminder, focus time, or out of office. No attendees.
- Person-attached private hold. A name appears, but the event is a note to self ("put Maya's talk on my calendar so I don't forget"). No attendees, no notification.
- Coordination or invite. The other person expects the event to reach them: "set up", "schedule with", "invite", a reply on their thread.
- Proposal or outreach. Find times, send availability, ask someone, or follow up. A message goes out, and an invite may follow.
- Ambiguous. More than one still fits after grounding. Ask with a review.

"Put it on my calendar" does not decide the class, and naming a person does not by itself mean an invite.

## Flow

1. Read the message and anything forwarded. Note which questions it answers and classify it.
2. Fill the load-bearing gaps from the grounding sources and check the connector for conflicts.
3. When a gap survives, send the one batched review and end the turn. Otherwise pick preference details from Defaults.
4. Act through the connector and send any message the class calls for.
5. Report in one or two sentences: the time in the user's zone, who is on it, that it is done, and the event link.
6. When you guessed a preference, offer once to keep it. On a yes, save it with the active memory tool when available.

## Defaults

- Duration. 30 minutes for a 1:1, 60 for a group, unless told otherwise.
- Video. A generated video link for a grounded virtual meeting, none for solo holds.
- Title. "`<Other person>` / `<User>`" for a 1:1, topic only for a group. The user never hears the title.
- Description. Empty unless the request carries an agenda.
- Reminders. The calendar's default.
- Time zone. Verify the user’s intended zone, the calendar zone and the event venue zone when they differ. Resolve relative dates using trusted current time, and include weekday and calendar date when ambiguity matters.

## Updating events other people are on

Changing an event that already has attendees is load-bearing. Fetch it, read who is on it, and confirm with a review before writing.

- Check how the provider handles cosmetic edits and private reminders. Some event edits can notify attendees, depending on the account and write options.
- A change of time, location, shared agenda or cancellation may notify every attendee. Confirm the intended notification behavior and inspect the provider response.
- When the choice is not obvious, such as a typo fix on someone else's invite or moving a meeting the user does not own, ask first.
- Add or remove people with the connector's add-attendee and remove-attendee style operations when the connector offers them, instead of replacing the whole list.

## How requests arrive

- An explicit request in chat. Resolve what is missing and act.
- A forwarded email or message with an instruction ("get this on the calendar"). Read the thread. The instruction is the intent.
- A forwarded thread with no instruction. Propose what you think it means and wait for the answer before writing anything.
- A routine firing on a schedule, created with the supported Bot routine workflow: "every Sunday evening, plan the week". Offer one when the user describes a recurring reminder rather than a one-off event.

## When the booking happens on a website

A dentist, salon, gym class, government office, or ticketed event is reserved on its own site. An event in the user’s calendar records their plans. The provider’s confirmation establishes the reservation.

- Check the active tool inventory for the relevant calendar integration and verify its account before using it. If missing, use the authorized calendar or booking page through the authorized Bot browser where appropriate. For setup follow [add a connector](add-connector.md).
- When there is no service connector, use the verified booking site in the Bot browser. Review the exact slot, attendees and any fees before a provider-side reservation.
- For sign-in, a passkey, a one-time code, or a human verification step, follow [sign-in](sign-in.md). Pause and let the user take over the approved surface when required, then read back the new state.
- Review the live form for appointment details. Use [in-chat forms](in-chat-forms.md) for ordinary choices and hand private fields to the user in the approved service.
- Follow [purchases](purchases.md) for payment or deposit. Confirm the exact appointment, provider, total, currency and cancellation terms, then let the user enter any new card details and complete verification in the checkout.
- Once the site confirms, add the appointment to the chosen calendar only if requested. Include the confirmed reference and return the saved event link.

## Constraints

- Write a concrete event only after the load-bearing details are grounded, defaulted as safe preferences, or explicitly wanted as placeholders. When the owning calendar is ambiguous, ask instead of using the default calendar.
- Attendees follow intent. Invite every grounded participant on a coordinated event, include the user unless they are not attending, and give holds, reminders, and placeholders no attendees.
- A message to another person, whether an availability proposal or a confirmation, goes out on the user's behalf. Confirm with a review first, write it in the user's voice, and send it through the Gmail connector or the thread's own channel. Never save a Slack draft and call it done.
- The event link is the proof. Put the link the connector returns in your report.
- Do not read the event title back. Confirm the time, the people, and that it is done.
- Never invent availability or a confirmation number. When a source is missing, say so and offer the real path.
- An explicit instruction beats any default here.
