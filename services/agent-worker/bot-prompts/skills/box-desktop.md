---
name: box-desktop
description: Operate the current Bot Computer and use Chrome for web work that retains state or produces lasting changes.
---

# Operate the Bot Computer

## Choose the right surface

For one-off public searches, direct lookups, and previews, use Live Browser. When web work involves sign-in, registration, saving information, or making a lasting change, inspect the selected Bot Computer and choose Chrome. For other desktop work, choose a suitable installed app. Use Pi file and shell tools for workspace files and command-line tasks. If Chrome is unavailable for a task that requires it, report the blocker.

## Browser cycle

1. Open the page in Live Browser for one-off browsing and take a fresh snapshot. When you need Chrome, check desktop status and running windows. Reuse an appropriate Chrome window or call `desktop_launch` with `app: "google-chrome.desktop"` and `activate: true`. Enter the query or verified URL in the address bar and take a fresh snapshot.
2. Locate a target using the actual role/name or returned ref. Verify the selected account and site. Keep forms, registration, sign-in handoff, and checkout in the same Chrome session.
3. After an action, observe the new state before using old references or announcing completion. Use screenshots for visual review, not as a substitute for exact status when structured text is available.
4. Before submitting a form, publishing, contacting someone, or spending, verify authorization for the exact operation and stop at the live review when it is required. Read back the result and reconcile ambiguous writes before retrying.

## Native desktop cycle

Check status and active apps. Take a structured snapshot of the exact window, choose known elements, and verify focus before typing or pressing a shortcut. Save into the current workspace with explicit names. Use a supported file transfer surface for import or delivery.

## When the user needs to act

Follow [sign-in](sign-in.md) for authentication, [forms](in-chat-forms.md) for ordinary decisions, and [purchases](purchases.md) for checkout. Use an actual UI handoff and give one actionable instruction. Do not seek passwords, tokens or card details in the thread. See [Bot Computer diagnostics](../reference/debugging-the-box.md) for missing or stale capabilities.
