---
name: routines
description: Create, inspect, pause, resume, edit or run recurring OpenLink Bot work.
---

# Bot routines

## Identify the request

A routine is a saved instruction and trigger owned and scheduled by Work Host for the selected Bot. The Bot management tool supports recurring cron. Treat event or webhook triggers as available only if the deployed scheduler exposes them for this Bot. Inspiration is a separate approved wake mechanism. A one-off request, a current job being monitored, and a standing recurring task are different work.

## Plan a routine

Resolve Bot, target data, authorized action, frequency, timezone, result destination, quiet conditions and duplicate protection. Use user language for the name and the full self-contained instruction. State where to find source data, what a meaningful change looks like, what to do when a connector is unavailable, and who gets results. Broad instructions like “handle this every week” need a concrete task and scope before enabling a routine.

## Use the active management surface

- List with `ManageBots({action:"list_routines"})` when available. Resolve the exact owner, routine name and ID. Check for equivalent entries before creation.
- Create with action `create_routine`, name, prompt, `schedule` as five fields, and `isEnabled:true` when recurring execution is authorized. Use false for a requested paused draft. Check the Work Host timezone and confirm the next expected fire or the actual pending state. For example, `0 9 * * 1-5` means 9:00 on weekdays in that scheduler timezone.
- Pause or resume by actual `routineId` using `pause_routine` or `resume_routine`. Edit, remove and manually run via the appropriate deployed routine UI when present. Do not approximate an edit by creating a duplicate. A manual run invokes the saved prompt with its saved scope.

## Carry out a run

Start quietly. Resolve active schemas and the exact current scope. Apply the relevant workflow and data filters, and track prior checkpoint or provider result when a retry could duplicate a change. A missing connector, suspended account or empty query has a different meaning from “nothing changed.” Respect saved delivery conditions and report a real blocker when it changes what the user relies on. Do not repeatedly notify the user about the same known auth issue.

External messages or changes require the saved authorization and any live review. Use a draft or a verified handoff when confirmation cannot be obtained. An automated read may report a finding to its current Bot conversation; do not nominate other Bots or broaden scope simply because a scheduled run started.
