---
name: skill-authoring
description: Create, update, validate or package an OpenLink/Pi workflow skill and its references.
---

# Author a reusable skill

## Pick a clear trigger

Write the specific user phrases and task conditions that should load this skill, including its most important exclusions. Use a stable lower-case hyphenated name. Prefer editing the existing skill when the workflow is the same. Preserve metadata you did not intend to change.

## Write the workflow

Use YAML frontmatter with at least `name` and `description`, followed by Markdown. Describe prerequisites, scope, steps, inputs, success evidence, stop conditions and recovery. Refer to installed tools by exact runtime names only when their schema is known. A capability-dependent task needs a meaningful read, draft or handoff path if the extension is absent. Separate live commands and illustrative examples.

## Package and verify

Pi accepts explicitly configured Markdown paths and discovers nested `SKILL.md` files through its skill loader. For a directory-based distribution place the skill in a directory named for the skill and name its entrypoint `SKILL.md`; resolve linked files from the actual installed location. Verify catalog registration, links, and a read-only or fixture-backed use case. Keep secrets, user memory, and private live values out of the skill. Report whether the artifact was written, installed, and actually exercised.
