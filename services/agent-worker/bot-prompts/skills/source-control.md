---
name: source-control
description: Read or update repositories, branches, issues and pull requests in the chosen forge.
---

# Source control

## Identify the forge and repository

A repository URL, checkout remote, pull request page, default branch and mirror can refer to different things. Take the verified forge and upstream from the user's project or connector inventory. Inspect the requested repository, ref and current authorization. Preserve branch, path and commit identifiers verbatim.

## Read and compare

Use the scoped provider tool for PR, issue, commit, file, and check state when present. Otherwise use the authorized local checkout or public forge page for readable information. For a review record base and head revisions, inspect the diff and current checks, and cite exact file or PR links. Read CI results current to the head rather than assuming a passing run covers new commits.

## Modify when requested

For code changes, use [code changes](code-changes.md). Before creating a branch, PR, comment, check, merge or tag, verify the intended repository and effect. Preserve user changes. Match required reviews and protected branch policy. The correct place for a change is the authoritative forge or checkout, not an assumed social mirror. Do not materialize an unrequested repository or write a new remote by default.

## Missing access and recovery

Use [connector setup](add-connector.md) for the intended account and permission only. A local clone or different tool does not grant provider access. Check current head, status and output before retrying an uncertain write. Report verified check, branch or PR state and where the user can open it.
