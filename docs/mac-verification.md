# Verify Bindy on macOS

Run these checks from the source checkout after `npm ci`. They use a temporary Electron profile, the real Sessions composer and an offline destination list. Send stays disabled. You can leave your normal Bindy running. The verifier registers no global shortcuts and makes no connection to Codex.

## Hidden check

```sh
npm run test:mac:verify
```

This reads the existing Screen Recording and Accessibility status without requesting access. It uses a hidden window’s own rendered content for a test PNG. It never starts the system picker or looks up another app’s selection. It checks the decoded colors, text, disabled Send button, Sessions workspace flag and hidden window placement on each attached display. When the selection helper lacks Accessibility access it also checks that Sessions offers paste as a fallback.

A successful exit covers the automated checks only. A Mac with one display prints a cross-display skip. The all-workspaces flag alone cannot prove that Sessions appeared above a full-screen app.

## Automated native check

```sh
npm run test:mac:verify -- --native
```

This opens a temporary blue and orange test window, moves it between attached displays and enters a full-screen Space. With Screen Recording access, the macOS capture command targets just the test window by ID. The Accessibility lookup is limited to the test process. The check verifies the decoded colors, the Sessions preview, focus and visibility while the test window is full-screen. It reports permission blocks and missing displays separately. It cannot confirm the interactive region picker or how a different app appears to the user.

## Guided check

```sh
npm run test:mac:verify -- --guided
```

This opens **Bindy · Local Mac checks**. Use the unmodified keys below while that window has focus. Close **Sessions** after each preview to discard its draft. Close the test window to finish. The terminal reports outcomes without printing the selected text or image. macOS may prompt when you start the picker. You can decline or skip any check.

| Check | Action | Expected result |
| --- | --- | --- |
| Cancel | Press **P**, then Esc in the macOS picker. | No draft opens. If the picker never appeared, record it as unavailable. |
| Screenshot | Press **P** and drag around just the blue and orange rectangle. | Sessions shows a two-color thumbnail. Open **Mark up** to inspect it. An unrelated image or blank capture can fail the color check. |
| Selected text | Select the full sample in the field and press **S**. | Sessions shows exactly `Bindy sample · Δ 17`. Without Accessibility access, it offers paste. The lookup is limited to the test process. |
| Multiple displays | Keep the test window focused, move only the pointer to a second display and press **V**. Repeat on the first display. | Sessions opens on the pointer’s display with a readable sample and thumbnail. Check all controls remain reachable, including at different display scales. |
| Full-screen Spaces | Use the green window button to enter full screen on the test window. Wait for the transition, leave the pointer there and press **V**. | Confirm visually that Sessions opens over the test surface in the same Space. Close it and confirm the test surface remains visible. Exit full screen. |

**P** invokes the real system picker, which can select any visible content. Keep private windows out of the selection. The color check helps spot a wrong capture and cannot guarantee what is inside a region. The picker file is temporary. **V** reuses the synthetic image and needs no capture permission.

### Interpreting results

- Screen Recording status applies to the runtime and launch context under test. If the picker fails, record whether it opened, the status line and the fallback message. A silent picker failure can look like cancellation.
- Electron and the `osascript` helper report Accessibility separately. If the helper reports access but the text is missing, reselect the sample, keep the fixture focused and retry. A blocked check does not establish successful pickup.
- Record the macOS and Electron versions, available displays and scales, and each result as passed, blocked, failed or skipped. A visible Space transition needs an observer even when the preview check passes.
- A packaged Bindy app may have different permissions. To check that build, use its own screenshot and selected-text shortcuts on a disposable sample in another app. Inspect **Send to session** and discard without sending. Repeat over a full-screen app and on each display. Use the bindings shown in that build’s Settings.
