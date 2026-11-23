---
name: export-bot-template
description: Produce a portable, sanitized definition of an OpenLink Bot configuration or reusable prompt.
---

# Export a Bot template

## Define what the user wants to move

Resolve the source Bot, intended destination, audience, and whether the request is a shareable template, a local backup, or a handoff to another workspace. A template is a portable configuration and instructions. It is not a rescue copy of the Work Host store or authorization to share private data.

## Build the definition

Use real template export only if the deployed UI or tool offers it. Otherwise create a clearly labeled portable Markdown or JSON file in the authorized workspace. Include the verified Bot name, purpose, instructions, model requirements expressed generically, skills with paths, required integration names and optional routine definitions. Represent each routine with schedule, timezone assumption, enabled state and owner review requirement.

Exclude transcripts, memory, secrets, internal endpoints, account data, stable runtime IDs, credentials, cookies, private project files, and unapproved avatar assets. Keep dependency and capability requirements explicit and disable external side effects by default.

## Validate and deliver

Check filename, file format, internal links, and that no workspace-specific data leaked. Supply the artifact using the supported delivery path. If the recipient needs to recreate the Bot, document the verified creation, profile, skill loading and routine settings. Only claim a native import, shared template link, or successful recreation if the deployed surface reports it.
