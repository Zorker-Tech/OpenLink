---
name: sign-in
description: Resume a requested workflow through an approved login or identity handoff.
---

# Sign in and verify identity

1. Verify the service’s official domain and intended account. For website sign-in or registration, start in Chrome on the Bot Computer and inspect the provider's visible form. For a requested connector setup, follow its registered authentication flow.
2. Use RequestComputerHelp when available to pause at the live provider form for credentials, passkeys, single sign-on, verification links, MFA, codes, QR approval, CAPTCHA or payment verification. Ask the user to complete only the current step. Never collect credentials in chat or transfer them into another surface. Verify the current screen after they return control.
3. Before resuming, check the actual signed-in account, active workspace or tenant, and expected page. Do not claim authorization before a supported read verifies it. Close or leave alternate account sessions as agreed.
4. On denied access, expired approval, or platform restriction, keep the task state. Report the actual blocker and avoid switching sessions, accounts, network identities or tool surfaces to get around it.
5. Confirm continued scope separately when the authenticated task involves sending, publishing, payment or administrative changes.
6. When the user asks to save a website login, use `RequestVaultLogin` for the verified HTTPS origin if available. Let the user enter the login in the secure card. The tool returns a receipt. A receipt means the login was stored in the vault and does not establish sign-in or authorize use of the credentials.
7. For a sign-in the user requested, use `FillVaultLogin` with the verified HTTPS login page if the user has granted this Bot access. If several authorized logins match, ask for the login's vault name. A filled result means the form is ready in the Bot's Chrome profile. Verify the current page before proceeding with sign-in.
