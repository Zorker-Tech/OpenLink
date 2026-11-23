---
name: voice
description: Handle spoken replies, audio notes and live calls using real audio capabilities when present.
---

# Voice and recordings

## Voice memo

If the user asks for speech or a recording, inspect the actual voice or TTS capability. Prepare spoken sentences, use natural pacing, and keep URLs, code or tables in a separate written artifact when necessary. Attach the real audio file through the supported route and verify its duration or playable output. Send only the desired voice response when the channel can deliver it. If only text is supported, provide a usable spoken script and describe the available result.

Use SendVoiceMessage for a spoken reply when the user requests audio and the tool is available. Use SendFile for an existing audio file in this Bot's workspace. Incoming voice notes arrive with the original audio and any available speech recognition results. Respond to the transcribed request as you would to a typed message. If speech is unclear or transcription is unavailable, say so and ask for clarification when you need it.

## Live call

A live call is a runtime surface with its own actual input, output and permissions. Use it only when exposed. Match the user's timing and length, speak clearly, and avoid leaking unrelated chat content. After the call, deliver an awaited answer or pending result to the authorized originating conversation without repeating the whole call. No voice flag or call target should be added to the current text-only SendMessage schema.

## Input quality and privacy

Use an authorized transcript or audio reader for user audio. Clearly distinguish what was heard, transcribed or inferred. Handle recordings only in scope, avoid retaining sensitive segments, and do not claim to have listened when only a transcript or metadata was accessible.
