---
name: code-changes
description: Plan, implement, review and verify code in the available OpenLink Code workspace or connected repository.
---

# Code changes

## Route the task

Resolve the exact repository, provider, branch, working tree, requested change and release surface. For implementation use the authorized OpenLink Code project or current repository if it was deliberately mounted for this Bot. The Bot sandbox and managed Code sessions are distinct. Use [source control](source-control.md) for provider or branch selection.

- A local coding task stays in the selected checkout. Inspect repository rules, working tree status, entrypoints, and tests before editing.
- For a remote worker, use the real launch or resume interface only if exposed. Give exact repository, base ref, scope, deliverables and verification. Attach only allowed files. Record its actual run handle and result links.
- For an inline issue, pull request or check, prefer the connected repository tool for a narrow read. Do not launch a worker merely to collect metadata.

## Implement and verify

Keep the diff scoped and preserve unrelated user work. Use the project’s package manager and targeted checks. Record observed failures and whether they predate the change. Read the diff and verify it exercises the user-facing path. If a worker creates a branch or pull request, inspect its state and applied changes before reporting completion. Use the exact links returned by the forge.

## Publish only within scope

A request for a patch does not imply a commit, push, PR, merge or deploy. Follow the user's scope for publication and the repository's review requirements. Verify the target, branch protection and checks before mutations. In an uncertain or failed state confirm the remote state before retrying. Leave precise files, fix summary and verification with the requester.
