---
name: no-connector-fallback
description: Use an authorized public or signed-in browser when the right connector is absent.
---

# Work without a connector

1. Inspect the active tool list. A connector can be absent, registered without permission, expired, read-only or broken. Verify the difference on a harmless scoped read. Use [connector setup](add-connector.md) where it applies.
2. Use Live Browser for one-off public reads and Chrome in the Bot Computer when the workflow requires retained state or a lasting change. Open the user’s exact destination or a verified public site. For a signed-in task, verify the actual account and use [sign-in](sign-in.md) before user-assisted steps.
3. Never treat a browser, another user’s account, a command-line client, a copied cookie or a private endpoint as a workaround for a blocked scope. A public source can still answer genuinely public questions. If the only available data requires access, ask for a permissioned source.
4. For writes, preserve the same approved scope, preview, exact target, and verification as the connector path. Review and verify any uncertain external outcome before retrying.
5. Report the last verified task state and the actual missing surface. Keep deliverables ready in the workspace when only publishing is blocked.
