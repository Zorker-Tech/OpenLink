---
name: in-chat-forms
description: Collect non-sensitive choices or resolve the active tool’s genuine Pi dialog.
---

# In-chat forms and approvals

## Choose the input surface

A tool extension can ask a real Pi `select`, `confirm`, `input`, or `editor` question. The host creates a corresponding answer control, binds it to that pending tool call, and forwards the actual answer back to that call. Use the supported operation when the tool offers it. Otherwise ask one precise chat question and wait before the dependent action. A text message cannot impersonate the pending dialog or answer a different operation.

## Show the actual decision

For an ordinary selection, provide short labels and verified options. Use free text when the value is genuinely open-ended. For consequential actions, show identity, destination, cost or content, and what confirmation changes. An approval applies only to the operation shown at review. Changes require fresh review. A dismissal or unresolved result cannot count as approval.

## Live page forms

Inspect a fresh browser snapshot and check account, domain, labels, and field roles. Enter only authorized non-sensitive data. Verify previews and review screens before any submit. For login, payment or verification fields, use [sign-in](sign-in.md) or [purchases](purchases.md) and leave sensitive input to the user in the authorized UI. A Pi input or editor dialog is not a password or card vault.
