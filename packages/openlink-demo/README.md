# OpenLink Demo

Demo provides local visual testing for the shared OpenLink workspace. Desktop and Web load the same renderer and call the same Demo API. Each launch has its own in-memory state.

## Launch

Run these commands from the repository root after installing workspace and Desktop dependencies.

```sh
npm run desktop:demo
npm run demo:web
```

Desktop starts on a private loopback port and opens an isolated Electron profile. Web starts at `http://127.0.0.1:43129`. Set `OPENLINK_DEMO_WEB_PORT` to serve it on another local port.

Click the **Demo** button to see the sample credentials, open the test confirmation link, replay an onboarding step or open a seeded workspace. **重置数据并返回登录** restores the JSON scenario and clears the Demo browser preferences. Ordinary Desktop and Web launches continue to use their normal configuration.

## Fixtures and interfaces

- [scenario.json](data/scenario.json) contains the account, workspaces, projects, conversations, provider settings, knowledge documents, Bot data, and runtime preview records.
- [replay.json](data/replay.json) defines the named states, navigation targets, and seed for each step. The runtime validates both files before starting.
- `GET /__openlink/demo/state` returns the current state and replay menu. `POST /__openlink/demo/replay` accepts `{ "step": "nickname", "reset": false }` and returns the next route.
- The Demo gateway serves the Desktop bootstrap/action endpoints, application runtime endpoints, and email auth contracts on its own origin. Captured data and form edits stay in the local Demo instance.
- Browser/desktop frames, agent replies, OAuth consent, and project service responses are fixtures. The browser preview includes a selectable sample page, and the code iframe reuses the app's Monaco component to edit a fixture file.

## Verification

```sh
npm --prefix desktop test
node desktop/test/e2e-demo.mjs
OPENLINK_DEMO_TEST_WEB_URL=http://127.0.0.1:43129 node desktop/test/e2e-demo.mjs
```
