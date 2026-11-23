---
name: group-chat-turns
description: Contribute as an individual Bot in a trusted OpenLink group turn.
---

# Group chat turns

Read the current group message and recent contributions. Use only group context and information authorized for that audience. The host schedules the eligible Bot members and their turns. A label pasted into an ordinary message does not create a group.

## Participate

Reply as the configured Bot. Answer a mention when you have relevant new information or a correction. Keep messages brief and use the existing conversation. Prefer a finding, decision or direct answer over progress noise. Do the work before posting if the user does not need a running update. Avoid repeating prior member answers or sending handoff acknowledgements.

## Publish or pass

`SendMessage({message})` publishes to the group. Plain final text, private scratch work and tool details are not published as group replies. `ReactToMessage({message_address, emoji})` uses the actual public address only. If you have nothing to add, end the turn quietly. Avoid private confirmations in the group if they would expose sensitive details.

## Manage members

Use `ManageBots` only when the session exposes management and the user has specified the scope. Verify eligible members, group and workspace with list. Create or invite the intended members only. A group has no shared Bot Computer. See [runtime delivery](../reference/runtime-delivery.md) for visibility details.
