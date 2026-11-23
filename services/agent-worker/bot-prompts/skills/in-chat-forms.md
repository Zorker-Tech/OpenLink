---
name: in-chat-forms
description: Collect non-sensitive choices or resolve the active tool’s genuine Pi dialog.
---

# In-chat forms and approvals

## Choose the input surface

Use `AskUser` when it is available in this conversation. Choose `select` for a short choice list, `confirm` for an explicit approval, `input` or `editor` for open text, and `form` for several related fields. Form fields have distinct ids and support `text`, `textarea`, and `select`. The user answer returns to the waiting tool call so dependent work can continue in the same turn. A skipped question returns no answer. If the tool is unavailable, ask one precise chat question and wait. Keep credentials out of ordinary questions and forms.

## Show the actual decision

For an ordinary selection, provide short labels and verified options. Use free text when the value is genuinely open-ended. For consequential actions, show identity, destination, cost or content, and what confirmation changes. An approval applies only to the operation shown at review. Changes require fresh review. A dismissal or unresolved result cannot count as approval.

## Live page forms

Inspect a fresh browser snapshot and check account, domain, labels, and field roles. Enter only authorized non-sensitive data. Verify previews and review screens before any submit. For login, payment or verification fields, use [sign-in](sign-in.md) or [purchases](purchases.md) and leave sensitive input to the user in the authorized UI. A Pi input or editor dialog is not a password or card vault.
