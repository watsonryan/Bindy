# Bindy verification

## 0.9.0-beta.3

On 1 January 2027 a clean export of the staged source passed all 367 Node tests, the Electron suite and the Apple silicon package checks. The extracted app passed checksum, signature, architecture, icon, license, hook setup and hidden renderer checks. The package test compares all eight runtime files changed since beta 2 with their source files. This beta has an ad-hoc signature and no Apple notarization.

- Routing tests covered multiple Codex sessions in one folder, mixed iTerm and tmux destinations, cancellation and stale selections. A combined simulation selected the requested tmux pane and raised the most recently used supported terminal with two clients attached.
- Desktop tests checked that the alert stays open when the picker is canceled. Notification and inbox previews showed formatted link labels without the web address. Full replies retained the address.

## 0.9.0-beta.2

On 28 December 2026 a clean export of the staged source passed all 359 Node tests, the Electron suite and the Apple silicon package checks. The extracted app passed checksum, signature, architecture, icon, license, hook setup and hidden renderer checks. This beta uses an ad-hoc signature and has no Apple notarization.

- The reaction tests covered different alert types, reports with both passing and failing tests, reduced motion and the full preview duration after waking from idle.
- The notification tests covered paragraph and list boundaries for Codex and Claude Code, clipped bold text and inline code. The package test compares all ten runtime files changed since beta 1 with their source files.

## 0.9.0-beta.1

On 28 December 2026 a clean export of the staged source passed 355 Node tests, the Electron suite and the Apple silicon package checks. The extracted app passed checksum, signature, architecture, resource, hook and hidden renderer checks. This beta uses an ad-hoc signature and has no Apple notarization.

- The Sessions tests covered keyboard search, switching between agents and reviewing the selected request. Terminal tests simulated stale tmux targets, detached sessions and ambiguous panes. A read-only check matched one live Codex process and one live Claude Code process to their tmux panes without switching either pane.
- The desktop tests exercised question shortcuts, multiple selections, custom answers, quiet replies and the terminal fallback after a timeout. Claude Code 2.1.354 accepted multiple selections and custom answers with a local scripted provider.
- The notification tests covered per-session mutes, restoring mutes after restart and hiding successful completion alerts while retaining history.

## 0.8.0-beta.1

On 27 December 2026 the local Apple silicon build passed 326 Node tests, the Electron suite and package checks. The extracted app passed checksum, signature, architecture, resource, CLI, hook and hidden renderer checks. This build uses an ad-hoc signature and has no Apple notarization.

- Codex CLI 0.180.0 with a local scripted provider recovered pending questions on active threads without a new prompt. Tests covered two simultaneous blocking questions, asynchronous steering, approvals, discovery, new messages and images. Claude Code sent a test image to a local model.
- In an isolated tmux terminal, the recovered Codex turn cleared both questions while work continued. This ran three times after adding a cleanup retry to the test harness. A separate check confirmed that one approval could be declined and another accepted after reconnection.
- The desktop tests exercised the local test question with choices and free text. A two-launch test used a mock vault to verify opt-in storage, draft and transcript restoration, fresh model context and deletion. It did not write to the user’s keychain.
- On macOS 15.7.3 with Electron 45.8.2 the native test captured only its own window, checked the two colors, opened Sessions and verified preview content, visibility and focus while the fixture was full-screen. Accessibility was denied, so only the paste fallback was verified. One Retina display was connected. Cross-display placement on physical monitors, successful native selection and the interactive region picker remain [manual checks](docs/mac-verification.md).

### Performance on the same Mac

Medians across three launches per build with **Hide when idle** enabled. The baseline used the development checkout before these optimizations. The `npm run benchmark:memory -- --rounds=3` fixture uses an isolated profile, a stub menu, a real notification helper and synthetic alerts. Listener timing starts at process launch. Alert timing stops at the DOM update. These figures exclude model latency.

| Measurement | Before | 0.8 beta |
| --- | ---: | ---: |
| Startup to listener | 209 ms | 132 ms |
| First alert to DOM | 327 ms | 184 ms |
| Next alert to DOM | 276 ms | 139 ms |
| Initial macOS MEM | 45.2 MiB | 41.1 MiB |
| Idle macOS MEM after dismissal | 58.1 MiB | 53.5 MiB |
| Idle summed working set | 224 MiB | 219.5 MiB |

With the bundled Sessions screenshot, `npm run benchmark:figures` measured a median 0.201 ms for the full preview and 0.075 ms for unchanged-file verification over 21 samples. Serialized replies fell from 251,704 bytes to 18 bytes. This measures local file handling and payload size. The dashboard test separately confirms reuse of the decoded image node. Neither check measures final screen paint.

## 0.7.0-beta.1

On 27 December 2026, 204 Node tests passed on Apple silicon. The desktop suite covered multiple sessions in one directory, the live question upgrade and explicit send button, grouped and failed turns, settings IPC, first-run setup, shortcut conflicts, hidden window recovery, the Sessions dashboard and the offline demo. The dashboard screenshot uses scripted projects. The Apple silicon archive passed checksum, ad-hoc signature, resource, CLI, hook and hidden renderer checks.

Codex CLI 0.180.0 discovered all four hooks in a disposable profile and reloaded an open test chat. Two independent clients submitted replies to separate threads using a scripted local model. The separate `npm run test:steer` check simulated the incoming asynchronous question because the isolated CLI did not advertise it. The resumed Codex connection accepted the reply for the expected active turn and the local provider received the selected option and custom text. Both reply tests passed three consecutive runs after fixing a test that assumed the terminal always received requests before Bindy.

Native delivery of asynchronous questions from a signed-in session still needs verification. The new terminal integrations were exercised with simulated APIs. The earlier iTerm live test is described below. Check each new terminal on real windows before relying on automatic focus silencing. VS Code has no passive focus check. The app is not notarized.

### Idle resource use

One comparison per version on the same Mac with Electron 45.8.2 and Hide when idle enabled. Run `node test/memory.cjs [path-to-checkout]` from the new checkout to repeat. The test uses a real notification helper, an isolated profile and a hidden window. CPU is sampled over four seconds. The first and second alerts both start a new renderer. Timing ends at DOM update, before final display.

| Version | Initial macOS MEM | After dismissal | Idle summed working set | Idle CPU | First / second hook to DOM |
| --- | ---: | ---: | ---: | ---: | ---: |
| 0.4.0-beta.3 | 48.8 MiB | 78.7 MiB | 260.6 MiB | 0.03% | 177 / 214 ms |
| 0.7.0-beta.1 | 43.1 MiB | 55.9 MiB | 222.4 MiB | 0.01% | 204 / 171 ms |

macOS MEM sums rounded estimates from `top`. Summed working sets count shared pages multiple times. Run-to-run variation matters, especially for startup timing. Idle after dismissal exceeded 50 MiB and both cold starts exceeded 150 ms in this run.

## 0.4.0-beta.3

On 27 December 2026, all 171 Node tests and the Electron desktop checks passed on Apple silicon. Tests cover hook discovery and reload, duplicate approval previews, stale iTerm session IDs, ambiguous matches, focused panes and off-screen windows.

The live iTerm2 test used multiple windows across macOS Spaces. The session ID inherited by Codex matched no open pane. Bindy found one foreground Codex client in the project directory, selected its pane and confirmed that its window was on screen. A manual click on a Bindy test notification also returned to the expected terminal.

The read-only focus check returned false while the test window had focus and true after the switch to the matched iTerm pane. The isolated Electron test simulates pane focus and checks that all three alert types stay quiet, pending requests remain in the inbox and a different pane in the same folder can still show an alert.

To repeat the optional live jump, run `node test/resident.cjs --iterm /absolute/path/to/project` from the Bindy checkout in iTerm. This brings the matching terminal forward and may request macOS Automation access. The test uses a temporary Bindy profile. A project directory alone cannot distinguish multiple chats in the same folder.

## 0.4.0-beta.2

Tested on 26 December 2026, Apple silicon, macOS 15.7.3, one display, iTerm2 3.7.6 environment, Node 25.8.0, npm 11.11.0, Electron 45.8.2, Codex CLI and app server 0.180.0. Claude Code 2.1.354 was present. Linux checks ran in a read-only Node 24 Bookworm container without network access.

| Area | Observed | Still to verify |
| --- | --- | --- |
| User installation | The existing app server accepted the diagnostic connection. Codex reported all four hooks installed, enabled and untrusted at installation. A resident process opened the private FIFO. No Claude hooks or login entry were added. | User review in `/hooks`. Real terminal hook delivery and continuation with the signed-in account after trust. |
| Model picker | The signed-in CLI returned nine visible models. Two read-only calls using an explicit GPT-6.3-Astra override answered correctly on the same independent Quick ask thread. Electron used a fixture to verify selection, persistence, resume and returning to the default. | Availability and cost depend on the account. Claude model aliases were tested with a stand-in CLI. |
| Multiple clients | Two separate clients materialized threads in the same temporary directory on a real local Codex Unix socket. Bindy joined both independently. | These clients use the app-server protocol, without terminal windows or real hook trust. |
| Two-way replies | The real server processed two simultaneous questions from a scripted loopback model. One terminal-like client answered directly. Bindy retired that card, rejected repeat submission, replied to the other request with a choice and note, and verified both continuations by tool ID. | Real model-generated terminal questions and interruption from the TUI. |
| Command review | A separate isolated fixture offered **Cancel turn** and **Approve once**. Cancellation produced no completed calculation in one thread. Approval of the fixed calculation returned 42 in the other. | **Deny**, file changes and broader permission decisions exercised by fixtures. No live user operation was approved or denied. |
| Desktop and inbox | The desktop, resident, interactive and offline preview checks passed in Electron with simulated events and responses. Tests cover duplicate IDs, switching cards, retained selections and drafts, uncertain delivery, one-turn edits and handling a request in the terminal first. | Tab activation, real keypresses, full-screen Spaces, multiple monitors, real shortcut conflicts and sign-in launch. |
| Automated tests | 138 Node tests passed on macOS and 128 on Linux. No cases skipped in the full runs. | Linux desktop behavior and native packaging. |

### Beta 2 coverage

The macOS Settings test exercised all themes, accents, animation, idle visibility, refresh and persistence. It tested cancel, installation, mode changes and removal for both providers with a temporary home directory. Claude review ran against a synthetic hook, private socket and real Electron controls. No model or reviewed command ran in that test. Live Claude Code review remains unverified.

On Apple silicon the packaged archive passed checksum, deep signature, architecture, icon and license checks. The bundled CLI installed and removed temporary hooks. A hidden Electron harness loaded the extracted main process, preload and renderer. The ad-hoc signature has no Apple notarization. The hosted release workflow passed. All 35 runtime source files in the downloaded ZIP matched the local checkout. Homebrew resolved the public cask, passed an install dry run and fetched a byte-identical ZIP using a disposable trust store. Clean-machine installation and Gatekeeper behavior remain unverified.

### Hidden resident benchmark

Three isolated macOS launches per version, with the same Electron runtime and Hide when idle enabled. Each sample includes a real helper and private pipe. The shortcut and tray are test doubles. The test measures when the DOM contains the alert text. It does not measure compositor paint or model response time.

| Median | Beta 1 | Beta 2 |
| --- | ---: | ---: |
| Working sets, 3 seconds after launch | 346.6 MiB | 184.4 MiB |
| Working sets, 18 seconds after dismissal | 300.1 MiB | 220.3 MiB |
| Working sets with the panel open | 339.5 MiB | 339.9 MiB |
| First alert | 128 ms | 353 ms |
| First alert after idle | 135 ms | 283 ms |

Electron working sets can count shared pages more than once. The sum of macOS `top` MEM estimates after dismissal went from 117 to 80.6 MiB. The renderer count fell from one to zero while hidden. To reproduce, run `npm run benchmark:memory -- --rounds=3`. An optional checkout path after the round count selects a different build.

The sleep test checks a paused request before window creation, same-name project separation, deliberate inbox access, renderer shutdown, restoration of a draft and a scripted Quick ask conversation. The Settings test covers clearing history, mute persistence and the tray controls. Unit tests advance the snooze clock and verify restart behavior.

## Earlier native Mac sample

In an earlier 0.4 source build, macOS registered ⌘⇧Space. Ten synthetic questions passed through the real hook executable and pipe. Bindy stayed unfocused. Delivery from starting the hook until readable window text took 71–87 ms, median 77.5 ms. The next animation frame occurred after 85–102 ms. This measures local delivery and excludes time inside the original CLI and live attachment.

After three seconds idle, four Electron processes reported 0.97% summed CPU and 377 MiB summed working set. Shared pages can count more than once. This short sample does not measure long-term private memory.

Invoking the shortcut callback focused the input. A local Escape event released it and preserved a draft. The settings panel recorded a temporary alternate shortcut and restored the default. Physical keyboard use and return to a specific external app were outside this test.

With **Hide when idle** on, one beta run using a temporary alternate shortcut showed ten passive questions with no focus change. Median hook-to-DOM time was 129.5 ms. The separate completion disappeared after 9.8 seconds. Quick ask focused the input and preserved an unsent draft through Escape. The three-second idle sample reported 0.02% CPU and 321 MiB summed working set. Shared pages and run-to-run variability limit comparisons.

## Reproduce

After `npm ci`, run from this checkout

```sh
npm run check
npm run test:codex
npm run test:shared
npm run test:replies
```

The shared checks use a disposable Codex profile and private Unix socket. The replies check uses scripted Responses events served only on loopback. It does not need login credentials. The name of the structured question tool and available decisions depend on the installed Codex version.

**Optional isolated command check.** `npm run test:approvals` uses the same isolated server with scripted requests. It explicitly refuses one request and accepts the fixed command `node -p 6+36` in a temporary, read-only test workspace after checking the command and location. A differently wrapped command, an extra sandbox prompt, or a different policy can stop this check. It never changes the normal user's policy.

**Hidden mode.** Run `npm run test:idle` with an unused Control+Option+Shift+J shortcut and keep the pointer away from the card. This opens temporary windows.

**Native test.** Quit the usual resident before `npm run test:native`. The test opens windows and registers shortcuts temporarily. Run `npm run background` afterward.

For the final live check, review the four commands in `/hooks`, run `npm run doctor` and use two Codex terminals in a disposable Git folder. In Plan mode, ask one to use its structured question tool. Leave a draft in Bindy and switch to the other terminal. Check that the draft still belongs to the first session. Answer from the original terminal first on a second run and verify that its controls retire. Test a benign permission request if one occurs under the existing policy. Leave it untested if there is no prompt. Check that Quick ask creates no self-notification or message in either terminal.
