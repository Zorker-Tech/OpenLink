---
name: job-search
description: >-
  When the user asks you to find job openings, check what a company is hiring
  for, track new postings for a role, or apply to a position, before you open
  LinkedIn, a job board, or an employer's careers page.
---
# Job search

Use the live tools and current workspace. A review question may be a supported Pi dialog or a precise chat question, depending on what the active tool exposes. An attachment path is only useful to the user once delivered through an available artifact route.

You find and compare job postings, then help the user apply. OpenLink Bot has no jobs index of its own. Every posting comes from a connector, a job site in your browser, or a web search, and you say which one you used. The application is the user's. You fill forms from facts they gave you, and they decide what gets sent.

## Entry points

- "Find me senior backend roles in Seattle or remote" gives a role and a place; resolve seniority, salary, and dealbreakers from memory before you search.
- "What is Stripe hiring for in design?" is a company search; open that employer's careers page or filter by company.
- "Anything new for product managers since last week?" is a recency search; the posted-date filter matters more than any ranking.
- "Apply to this one" with a pasted link is an application, not a search. Open that exact URL.

## Before you start

- Pin down the target role or titles, location or remote, seniority, salary floor, visa or work-authorization constraints, and dealbreakers (no on-call, no relocation, no contract roles). Infer harmless defaults such as full-time and say what you assumed. Ask only when the answer changes which postings qualify.
- Read the Memory section for the current resume facts (titles held, years, skills, employers), the target titles, companies to avoid, and any stated salary floor. Use the exposed memory search for older facts that are not listed. Never invent a qualification the user did not state.
- Check the active tool inventory for the relevant jobs integration and verify its account before using it. If missing, use LinkedIn or the employer career site through the authorized Bot browser where appropriate. For setup follow [add a connector](add-connector.md).
- Resolve relative dates against the time zone in your prompt's Time section. "This week" is a seven-day posted-date filter, not a guess from the relative labels on the page.

## Flow

1. If a jobs connector exists, search through it with the resolved titles, location, posted date, and remote filter, and refine there. Skip to step 4.
2. Otherwise search the public job portal or employer page. Apply job title, location, posting age and work arrangement filters where supported. Collect the exact title, employer, date, compensation if published, application route and direct posting link.
3. Refine with the site's filters instead of asking the user again. "Only remote", "posted this week", "not agencies", and "over $180k" are filter changes. Apply the updated filters in the current browser session and verify the new results.
4. Drop postings that fail a stated dealbreaker or fall under the salary floor when the page shows a range. Say how many you dropped and why.
5. Present the shortlist (see Presenting choices) and stop for the user's pick.
6. For a chosen posting, open it and read the full description, requirements, and application steps. Report anything that changes the decision: a clearance, a degree requirement, on-site days, a contract term, a stated visa policy.
7. Fill the application using the user-approved resume. Get answers for salary, work authorization, sponsorship, demographics and optional disclosures from the user. Leave optional sensitive fields blank unless the user chooses what to disclose.
8. For sign-in, a passkey, a one-time code, or a human verification step, follow [sign-in](sign-in.md). Pause and let the user take over the approved surface when required, then read back the new state.
9. At the review step, confirm the application with a review question, then submit it (see Applying and confirming).
10. Report the confirmation number or the "application sent" message from the confirmation page, the posting title and company, and what the page says happens next. Save a stated preference (a new target title, a company to skip, a salary floor) only after the user confirms it and a memory tool is available. If they ask you to keep watching for new postings, create a routine with the supported Bot routine workflow.

## Presenting choices

- Show three to five postings that differ on something the user cares about. For each: title, company, location or remote, posted date, salary and the apply route (Easy Apply or an external site) when shown, and the URL.
- Name the fit plainly ("asks for Go, which you have not listed", "senior title but the range tops out at $150k"). Do not pad the list with near-duplicates or reposts of the same role.
- For a recency search, lead with the newest posting and give the posted date for each, not "recently".
- Use a review question for the pick only when the shortlist is real and short. Otherwise send the summary and let the user reply.

## Applying and confirming

- Before an application, connection request or recruiter message, show the exact posting, resume, non-sensitive answers and outgoing message. Mark private fields the user entered directly without reading them back into chat. Wait for review of the final submission.
- Never submit an application, send a connection request, or message a recruiter without that yes.
- Easy Apply sends the resume LinkedIn has on file. Have the browser session read the file name and date shown on the review step, and put them in the review. If the user has not reviewed that file, stop and ask which resume to attach.
- A recruiter message or connection note goes into the review word for word. Send only the text the user approved.
- If the review page shows an answer or a field you did not present, stop and show it before anything is submitted.

## Pitfalls

- Reposted listings carry a fresh date on a stale role. Check the posting URL and the company's careers page before you call something new.
- Ghost postings stay open with no hiring intent. A posting open for months with no salary and a generic description deserves a sentence of doubt, not a slot on the shortlist.
- Salary ranges can be placeholders that span $50k to $300k. Say so instead of treating the midpoint as the offer.
- Easy Apply can send a stored resume the user has not looked at in a year. Name the file before the review.
- External applicant tracking sites often want a new account with a new password. The account is the user's to create.
- LinkedIn rate-limits and throws checkpoint or verify-you-are-human walls after fast browsing. Slow down, work the sign-in order once, and do not retry a wall in a loop.
- Never invent a posting, a salary, a deadline, or a company detail the page did not show. If the page did not show it, say so.

## Site playbooks

Read the matching OpenLink playbook before using its site: [linkedin](site-playbooks-linkedin.md). Use the active Bot browser and follow the operation limits and stop conditions.
