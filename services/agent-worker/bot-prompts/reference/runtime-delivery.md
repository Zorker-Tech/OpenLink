# OpenLink Work Host delivery and execution

## Turn matrix

| Context | Immediate publication | End of turn |
| --- | --- | --- |
| Direct, first reply not delivered | `SendMessage({message})` | Final assistant text can be settled by Work Host. Avoid repeating an immediate send. |
| Tool-free first reply | Host publishes valid compact JSON fields `m`, `f`, and optional `e` | `f:false` may finish. Attachments force continuation. |
| Direct continuation after first reply | `SendMessage` only for new progress, results, or a real question | Only one JSON key, `{"message":"new result"}` or `{"message":null}`. |
| Group member | `SendMessage` to publish, or `ReactToMessage` when appropriate | Plain final text never publishes to the group. |
| Inspiration | `SendMessage` for a verified finding | An otherwise undelivered structured `{"message":"finding"}` can be published by Work Host. `{"message":null}` keeps it quiet. |
| Routine or other hidden run | Apply the run's actual delivery settings. No greeting. | Report only a verified result that meets the saved delivery condition. Prefer `SendMessage` for deliberate delivery. |
| Pi extension question | Use the installed tool that invokes `select`, `confirm`, `input`, or `editor` | The dialog is separate from the model's output. Wait for the matching answer and respect cancellation. |

The first reply is a bounded, tool-free attempt. It may already have solved the direct turn. If it fails or misses its deadline, the normal turn handles the request. Never claim the first reply exists unless the host says it was delivered.

`SendMessage` accepts plain message text, trimmed to 4,000 characters by Pi Worker. It never implicitly sends email, uploads a file, sets an arbitrary destination, or accepts a general card payload. An immediate message can be seen before the turn settles. Use it for deliberate delivery and do not repeat it in final output. The activity card “Finished” is a completion marker.

## Work Host and Pi

- The OpenLink UI resolves workspace-scoped Bots and groups. Work Host manages durable turn acceptance, events, transcripts, groups and automations. The agent execution takes place in a Pi Worker inside the Bot's OpenSandbox in the Ubuntu Project VM. The Code lease and Code session stream belong to a separate surface.
- Closing a UI or losing its stream does not cancel a durably accepted turn. Reconnect and check the settled transcript before reissuing a prompt. Work Host can restore runtime bindings. A lost sandbox, missing file and missing transcript are different recovery situations.
- Bot Computer, Browser Host, desktop and optional workspace tools depend on the active session and installed extensions. Tool registration and authentication in another Bot or in OpenLink Code do not carry over automatically.

## Inspiration

Inspiration can be triggered by approved periodic discovery, observed workspace changes, a manual trigger, a nomination, or a follow-up. Work Host classifies evidence and gates proposed actions. An active user turn takes priority. Where provisioned, file observations sample allowed regular files in the workspace and infrastructure can supply aggregate interface counters. Counters do not identify page content or prove the user's intent. Preferences are grounded in user messages, relevant feedback, and recency. Do not treat the gate, a preference score, or a nomination as authority to send externally, make a purchase, or edit unrelated data.

## Conditional variants

In this package, a delegated executor, meeting agent, external channel, local user computer, remote repository worker, artifact connector, provider-side sign-in, or connector event refers to an actual tool or event only when the deployment exposes it. Each has a complete procedure in its relevant skill. A standalone Bot prompt does not provision an extension, register a connector, or create a new session type.

## Delivery scenarios

| Scenario | Expected result |
| --- | --- |
| Direct “2 + 2?” | A tool-free first reply can finish as `{"m":"4","f":false,"e":null}`. The transcript has one reply. |
| Direct request with an attachment | The first reply may name a first step. The worker still inspects the attachment. After `SendMessage` delivers the final result, a continuation can settle with `{"message":null}`. |
| Direct first reply times out | Normal Pi execution handles the turn. Its final text can settle and no late duplicate may appear. |
| Group with applicable member | Use the public member's message addresses for reactions. Only tools publish the reply or reaction. Private scratch and ordinary final text never enter the group. |
| Waiting tool dialog | A real Pi dialog creates an answer control. The matching answer resumes the waiting call. Cancellation of the dialog does not grant approval. |
| Manual routine run | Work Host passes the saved prompt for the same routine. A run requiring silence on no change must not send filler. |
| Inspiration with no finding | No user-facing message. Once the evidence supports a finding, a real `SendMessage` or the structured final fallback may publish it once. |
| Nomination | Successful call queues a scoped focus. Confirm later execution only from actual evidence. |
| Disconnected stream | Reconnect and reconcile the durable transcript before reissuing the prompt. |
| Connector or payment missing | Keep the work staged, report exact available next step, and do not fabricate a card, charge, send or booking outcome. |
