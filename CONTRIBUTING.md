# Contributing to Bindy

The most useful bug reports describe a small, repeatable case. Include your OS, architecture, Bindy version, installation method and CLI version. Replace real prompts, sessions, paths and commands with invented examples. For a possible security issue, follow [SECURITY.md](SECURITY.md).

## Set up a checkout

Use Node.js 22.12+ and npm on macOS or Linux. From the repository root, run

```sh
npm ci
npm test
```

You can open `ui/index.html` in a browser to work on the scripted demo. Run `npm run preview` to generate a standalone `dist/Bindy-Interactive.html`. The [user guide](docs/guide.md) explains the desktop app and hook setup. You can work on the demo or unit tests without installing hooks.

## Verify a change

| Change | Suggested check |
| --- | --- |
| Core behavior | `npm test` runs the Node unit tests. |
| Codex questions | `npm run test:steer` checks two answers with a scripted local provider. Add `-- --tui` with tmux installed to check that the terminal clears both questions before the turn ends. |
| Send to session | `npm run test:dashboard` checks the Electron composer. `npm run test:send` uses a local Codex CLI and scripted provider to send a screenshot and log to one of two chats in the same folder, then add instructions to the active turn. |
| Automatic reconnection | `npm run test:recovery` uses a temporary Codex server and local model to recover pending questions without a new prompt. |
| Codex terminal queue | With tmux installed, `npm run test:steer -- --recover --tui` checks that both questions clear in a disposable Codex terminal. `npm run test:approvals -- --recover` checks a refusal and an acceptance after reconnect. |
| Diagnostics and saved chats | `npm run test:settings` exercises the local question. `npm run test:quick-history` launches two isolated residents with a test vault. |
| Plot refresh | `npm run benchmark:figures -- path/to/plot.png` compares full transfer and unchanged-file validation. The desktop suite also checks decoded image reuse. |
| Chat and changes | `npm run test:dashboard` also checks loaded sessions after a restart, streaming, patch feedback and preservation of an unsent draft. |
| Quick ask images | `npm run test:send` checks new and resumed Codex turns. `npm run test:claude:images` checks Claude Code. Both use installed CLIs and local model fixtures. |
| macOS capture and placement | `npm run test:mac:verify` runs the hidden check. Follow the [Mac verification guide](docs/mac-verification.md) to try the picker, selection and full-screen Spaces. |
| Capture and review | `npm run test:markup` verifies redacted image pixels and draft isolation. `npm run test:interactive` checks keyboard navigation and the extra approval step. |
| Idle memory | `npm run benchmark:memory -- --rounds=3` measures a hidden window with a pending terminal alert and the delay until the next alert. Compare the same memory metric across runs. |
| Desktop UI or IPC | `npm run check` also runs Electron tests for Quick ask, the resident app, interactive routing, Settings and the offline demo. |
| Layout or motion | Check both themes, reduced motion, a narrow screen and a folded clip. Try a second alert while typing in the first. |
| macOS packaging | On the target Mac, run `npm run build:mac` followed by `npm run test:mac` to test the packaged archive. |

Keep tests isolated from real profiles. Use temporary directories, mock sessions and invented requests. The optional `test:native` script uses a real desktop shortcut. The optional Codex integration scripts need a local CLI. Review what they run before using them. The [release guide](docs/releasing.md) covers signing, notarization and the update feed.

## Send a pull request

- Explain the user-visible change and how you tested it. Add a regression test for a bug fix.
- Keep approvals tied to the original request. Test overlapping sessions, late events and failed delivery when changing routing.
- Keep the demo self-contained. Use scripted data and avoid remote assets or model calls.
- Include only relevant source, tests and documentation. Leave out local profiles, generated archives, logs and credentials.

Bindy uses the [MIT license](LICENSE).
