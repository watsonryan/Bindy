# Bindy user guide

Bindy keeps track of your AI coding sessions, tells you when you're needed, and takes you straight back to the right terminal. A terminal alert belongs to the session that raised it. **Quick ask** starts a separate conversation.

[Try the demo](https://watsonryan.github.io/Bindy/) · [Installation](#install-or-upgrade) · [Codex alerts](#check-codex) · [Multiple terminals](#working-with-multiple-terminals) · [Shortcuts](#keyboard-shortcuts) · [Quick ask](#choose-a-quick-ask-model) · [Notifications](#notifications) · [Settings and privacy](#settings-and-privacy) · [Removal](#remove)

## Try the offline demo

Open `ui/index.html` from a local checkout, or run `npm run preview` and open `dist/Bindy-Interactive.html`. The generated file works on its own. Draft an answer to **Orbit replay**, switch to **Build checks** in the simulated terminal, then send. Check which transcript changed. Try **Approval**, **Finished** and **Quick ask**. The demo uses scripted replies and runs no commands.

## Install or upgrade

Choose one installation and keep it in a stable location. Hooks point to a specific copy of Bindy. Quit the previous instance before upgrading. After moving the app or changing Node installations, run setup again and review the updated hook commands in the CLI.

### Homebrew on macOS

The beta cask targets Apple silicon Macs running macOS 13 or later. It uses an ad-hoc signature and lacks Apple notarization. If macOS blocks the app, keep [macOS security protections](https://support.apple.com/en-us/102445) enabled. You can run from reviewed source or wait for a notarized release.

Review the [cask](https://github.com/watsonryan/homebrew-bindy/blob/main/Casks/bindy.rb) first. If you trust it, use the following commands. On older Homebrew versions without `brew trust`, omit the middle line.

```sh
brew tap watsonryan/bindy
brew trust --cask watsonryan/bindy/bindy
brew install --cask watsonryan/bindy/bindy
```

Open Bindy from Applications or run `bindyctl start`. Install the Codex CLI and sign in before [setting up Codex alerts](#check-codex). For a later cask update, quit Bindy and run `brew upgrade --cask watsonryan/bindy/bindy`.

### From source

Use Node.js 22.12+ and npm on macOS or Linux. From the root of the checkout, install dependencies and start Bindy. Use `npm start` in place of the background command for foreground diagnostics.

```sh
npm ci
npm run background
```

### Connect a terminal

Start with **Welcome to Bindy** on first launch. To reopen the guide, click the gear or open **Settings & hook status…** from the glasses menu, then choose **Setup → Setup guide**.

1. Check for **Listener ready**. Bindy looks for common terminal installations and checks whether it can find Codex and Claude Code. Finding an app doesn’t establish a connection. Choose the CLI you use.
2. Install the hooks for that CLI and review them in the terminal. You decide which hooks to trust. Choose **Check again** if the status is out of date.
3. Keep the guide open while you ask that CLI to reply with “OK.” Look for **Codex alert received** or **Claude Code alert received** in the guide. A silenced alert still counts. **Test pop-up** only checks the desktop preview.

Choose **All providers** to manage both connections.

- **Codex** offers **Install** for a new connection or **Repair** for an incomplete setup. [Review the alerts you want in Codex](#check-codex).
- **Claude Code** offers **Install alerts** for notifications. **Enable replies** opts in to reviewing supported questions and Bash commands. A waiting hook can pause Claude Code for up to 55 seconds. **Use alerts only** turns replies back off.
- **Remove** disconnects that provider’s hooks.

You can also use the commands below. Setup changes the selected CLI’s user configuration. Bindy backs up existing files before changing them and preserves unrelated hook entries.

| Goal | macOS package | Source checkout |
| --- | --- | --- |
| Install Codex hooks | `bindyctl setup install codex` | `npm run setup -- install codex` |
| Claude Code alerts only | `bindyctl setup install claude` | `npm run setup -- install claude` |
| Opt in to Claude Code review | `bindyctl setup install claude-interactive` | `npm run setup -- install claude-interactive` |
| Inspect both configurations | `bindyctl setup status both` | `npm run setup -- status both` |
| Test a passive notification | `bindyctl demo-alert question` | `npm run demo-alert -- question` |

After command-line setup, choose **Setup → Reload open chats** for Codex. Restart Claude Code if you changed its hooks. If you change Claude Code review mode from the command line, also restart Bindy. Installing `both` selects Codex plus **passive** Claude alerts, even if you previously enabled interactive Claude review. See [Claude Code setup](claude.md) for supported requests, versions and time limits.

### Check Codex

#### Get a pop-up when a turn finishes

1. Click **Finish setup** on the paperclip, or open the glasses menu and choose **Set up Codex alerts…** or **Settings & hook status… → Setup**. Click **Install** beside Codex if the hooks are missing. **0 of 4 ready** after installation means you still need to review them in Codex.
2. Click **Copy /hooks**. Paste or type `/hooks` at the Codex prompt and press **Enter**. If the event is empty, [reload the open chats](#troubleshooting).
3. Use the arrow keys to highlight **Stop**. Press **Enter** to see its commands, then highlight **Bindy · Turn finished**. Bindy keeps older entries in place, so yours may say **Unnamed hook · new**.
4. Read the whole command. It should run your Node executable or Bindy’s `bindy-node`, point to this installation’s `bin/notify.cjs` and end with `codex --bindy-hook-v2`. If you recognize the command, press **t** while that entry is highlighted. If it’s already trusted but disabled, press **Space** to enable it.
5. Press **Esc** twice. Ask Codex to “Reply with OK.” Look for the alert in the guide or in **Notification history**. If you’ve enabled focused-pane silence, switch away from the terminal before Codex finishes to see a pop-up.

Return to the **Setup** tab or window to refresh the status, or click **Check again**. If **Turn finished** is ready, you can leave the other three off. **Test pop-up** shows a local example. A real Codex reply checks the full connection. If you see an alert in [Notification history](#notifications) but missed the pop-up, check Do Not Disturb, snooze, project mutes, focused-pane silence and the minimum task duration.

<img src="assets/setup.png" width="420" alt="Bindy Setup showing the Stop instructions and all four Codex alerts awaiting review">

#### Turn on all Codex alerts

In `/hooks`, open each event below with **Enter**. Skip entries that are already trusted and enabled. Check the command as above, press **t** on the Bindy entry, then **Esc** to return to the event list.

| Codex event | Bindy entry | What it does |
| --- | --- | --- |
| **Stop** | Bindy · Turn finished | Shows the result when Codex finishes a turn. |
| **PreToolUse** | Bindy · Questions | Shows a structured question from Codex. |
| **PermissionRequest** | Bindy · Approvals | Shows a request for permission. |
| **UserPromptSubmit** | Bindy · Connect session | Connects Bindy to the session when you send a prompt. |

On the main event list, **t** means **Trust all**. Only use it after verifying that every command awaiting review in this project belongs to Bindy and you want all of them. Return to **Setup** to check for **4 of 4 ready**.

**Automatic reviews.** On a verified Codex connection with automatic review enabled, Bindy ignores early permission notices. Actual approval requests still appear. When Bindy only has a terminal preview, it groups identical Codex permission notices for the same chat, turn and command for 30 seconds. This never sends a decision.

#### Troubleshooting

**“No hooks installed for this event”** can appear in a chat that was open before installation. Bindy’s **Install** and **Repair** buttons ask the local Codex server to reload settings for all its open chats. You can also choose **Setup → Reload open chats**. Press **Esc** until you reach the Codex prompt, then reopen `/hooks`. Reloading leaves the hook files and your trust decisions unchanged.

If the server is unavailable, leave the current chat open and run `codex` in a new terminal tab in the same folder. Use `/hooks` there. Clients running without the shared server need a fresh session to pick up the change.

Run `bindyctl doctor` from a second terminal in the project. From source, run `npm run doctor` in the checkout or `node /path/to/Bindy/bin/doctor.cjs` from your project. Doctor checks the same hook list as the terminal when `CODEX_THREAD_ID` is available. Otherwise it checks what's installed for that folder. It never joins a conversation.

To check questions, ask Codex in Plan mode to offer two choices using a structured question. Confirm that the card shows the right session. The sample alert commands above also accept `approval` or `done`. These samples can never authorize an action.

The paperclip header reports connection status. **Interactive** indicates an active Codex connection. **Alerts only** is normal before the first Codex connection. **Finish setup** means one or more hooks still need review. If you enabled only **Turn finished**, the other three can keep this reminder visible. **Offline** means the local listener is unavailable.

Codex replies need a terminal connected to the [shared app server](https://github.com/openai/codex/blob/main/codex-rs/app-server-daemon/README.md). An embedded server can still send notifications. If the socket is unavailable, check that the terminal and Bindy use the same account and `CODEX_HOME`. Inspect `codex app-server daemon --help`. On supported installations, `codex app-server daemon start` starts the shared service. Reopen Codex after starting it. A client launched with `--no-daemon` cannot join that server. Bindy leaves daemon management to you.

## Replying to a question

Open the question card in the popup or choose **Sessions → Needs you → Review**. Check the project and chat, then pick an option or enter a custom response where offered. Quick ask always opens a separate conversation.

- **Send reply** answers a pending request. Bindy checks the original thread and request before sending.
- **Send to active turn** appears when Codex sends a supported asynchronous question over a verified live connection. Bindy sends the question and your answer together as an ordinary chat message using [turn steering](https://developers.openai.com/codex/app-server/). The destination includes the original thread and active turn. A terminal question may still be visible after your message is accepted.
- **Start new turn** is for a possible question at the end of an idle, verified Codex conversation. It starts another model turn.
- **Terminal only** means Bindy has a preview, the connection is missing, or the prompt cannot be handled safely in the popup. Use the terminal button. After a Bindy restart, send your next prompt in the terminal to reestablish the connection.

If you see a delivery warning, check the terminal before sending again. Bindy never retries your response automatically.

## Keyboard shortcuts

| Glasses menu | macOS | Linux | Action |
| --- | --- | --- | --- |
| **Quick ask** | ⌘⇧Space | Ctrl+Shift+Space | Open an independent chat. |
| **Jump to latest request** | ⌘⇧Enter | Ctrl+Shift+Enter | Find the newest pending question or approval. |
| **Sessions…** | ⌘⇧B | Ctrl+Shift+B | See active and recent coding sessions. |

Open **Settings → General** and click the key combination beside an action to change it. Hold Command, Control or Option on macOS, or Ctrl or Alt on Linux, and press a letter, digit, Enter or Space. You can add Shift. Escape cancels recording. Choose **Off** to release a shortcut, **Set keys** to record another or **↺** to restore the default. The glasses menu still works with shortcuts off.

If a combination is unavailable, Bindy keeps the previous working one. A conflict at launch appears under the affected action in Settings. The `BINDY_SHORTCUT` environment variable overrides only Quick ask. Unset it and restart Bindy to edit that shortcut in Settings.

## Working with multiple terminals

Open **Sessions…** and search for a project or agent. Select **Needs you** to see questions and approvals, then choose **Review** on a row to open that request. Filter by **Working** or **Finished** to check progress. Bindy builds this list from events received while it runs. Durations, file counts and test results appear when available. Bindy keeps up to 64 sessions in memory and clears them when you quit. After 30 minutes with no updates, an unconfirmed working session becomes **Unknown** and unanswered previews expire from this list. Live requests remain until they close.

**Jump to latest request** tries to bring forward the terminal with the newest pending question or approval. If there’s no pending request or Bindy can’t confirm the destination, it opens **Sessions** with an explanation. Jumping never sends an answer or approval.

On macOS, see [Terminal support](terminals.md) for iTerm2, Terminal, Ghostty, WezTerm, tmux and the optional VS Code extension. The destination in the button label tells you whether Bindy can target a specific tab or pane.

| Control | What happens |
| --- | --- |
| Bell or **Review alerts** | Choose a session from the inbox. Check the project, label and short ID, especially for two terminals in the same folder. **Next** cycles through cards. Drafts stay with their pending requests. |
| **Send reply** | Return your choice and, where supported, a note or custom answer. |
| **Start new turn** | Send a new message to the verified idle Codex chat after a possible final question. Enter adds a line. Use the button to start the model turn. Another terminal message can arrive during this check. |
| **Approve once**, **Deny** or **Cancel turn** | Check the exact command, directory, permissions and file changes. Expand a file to read its patch. A managed network approval can release multiple requests for the same destination. **Cancel turn** stops the turn when offered. |
| **Allow for turn** | Grant the listed permissions for the rest of this Codex turn. Unsupported requests stay in the terminal. |
| **Use terminal** | Release a waiting Claude Code hook without sending a decision. |
| **Later** | Leave the request pending. With several cards, return to the inbox. Otherwise fold the bubble. The original request can still expire. |
| **Original chat** or **Show** | Inspect a Codex thread ID or copy its resume command. Choose **Show iTerm tab** to jump across macOS Spaces. **Show iTerm** without “tab” can only bring the application forward. |
| Escape, paperclip, **×** | Escape folds the bubble. Click the clip to toggle it, drag to move it, or click **×** to fold it. To stop the resident, choose **Quit Bindy** in the glasses menu. |

For a local Codex alert, **Show iTerm tab** may ask for macOS Automation access to iTerm. When you click, Bindy compares the saved pane ID with iTerm and checks the terminal devices and working directories of foreground Codex clients. This helps when the [shared Codex server gives hooks an old terminal ID](https://github.com/openai/codex/issues/64518). Bindy reads no terminal text and sends no keystrokes.

If the ID is stale, a single matching pane in the project folder is a best guess. Check the thread before you act. If several panes match and the ID can’t distinguish them, the alert stays open. Use **Original chat** to check the thread ID or copy its resume command. This lookup only changes which window you see. Replies and approvals still use the original request.

If you decline Automation, **Try iTerm link without Automation** uses [iTerm’s reveal link](https://iterm2.com/3.7/documentation-url-scheme.html#reveal). This can only work with a current ID. If the window stays on another desktop, check [Mission Control’s Space switching setting](https://support.apple.com/guide/mac-help/work-in-multiple-spaces-mh14112/mac).

**Terminal only** means the card is a notification. Answer in the original CLI, then dismiss the card. A later completion does not resolve an unanswered structured question. When a completion pops up over the folded clip, it normally clears after **9.5 seconds**. Hovering over the card or selecting text keeps it open. Pending questions, approvals and delivery warnings do not use that timer.

A resolved request may have been handled elsewhere. A finished turn does not prove a command succeeded. If delivery is uncertain, check the original terminal before trying again. Bindy keeps the warning in the inbox and does not automatically retry the decision.

## Choose a Quick ask model

1. Press **⌘⇧Space** on macOS or **Ctrl+Shift+Space** on Linux, or choose **Quick ask** from the glasses menu.
2. Select a provider. Open **CLI default** to choose a model. Bindy gets the Codex list from your installed CLI. Use **Refresh models…** after switching accounts. Claude Code offers Sonnet, Opus and Haiku aliases. Availability depends on your CLI and account.
3. Enter sends a prompt. Shift+Enter inserts a newline. Escape folds the bubble and keeps your draft. Press **+** to start a fresh chat.

Bindy saves model choices per provider in `~/.bindy/models.json`. A selected model is passed with `--model` on each Quick ask turn. **CLI default** leaves the choice to the CLI. Resumed sessions can retain earlier settings. Changing models within a provider keeps the conversation. Switching provider or project starts a new chat. This does not change the original terminal’s model.

Quick ask starts in `~/.bindy/quick`. Codex requests a read-only shell sandbox by default. Attach a trusted project and confirm **Edit once** to request workspace write access for a single turn. Claude Code uses restricted mode with Read, Glob and Grep. CLI extensions can have their own access. Stopping a turn cannot undo changes. A custom executable set with `BINDY_CLI=/absolute/path` reads a prompt on stdin and returns text on stdout. It runs with your account permissions after confirmation.

## Notifications

Open **Notification history** from the glasses menu or choose **Settings → Notifications**. Bindy remembers the last 50 questions, approval requests and completions in memory, including silenced alerts. Approval details stay out of history. Quitting Bindy clears history. **Clear history** leaves outstanding requests and project mutes alone.

### Choose when to interrupt

- **Show completions after** filters successful completions by task duration. Choose **Any duration** (the default), 5, 10, 30 or 60 seconds. History marks filtered completions **Short task**. A failure, question, approval or completion with an unknown duration can still appear. A reported failure shows **Task failed** in history.
- **Group completions** is on by default. When several sessions finish within about two seconds, the first pop-up appears immediately and updates as more results arrive. Each result still has its own history entry.
- **Notification sounds** starts with all four sounds muted. Expand it to set individual volumes for completions, questions, approvals and failures. **Preview** plays the sound at your selected level, or 35% for a muted sound, without changing your settings. Sound playback uses `afplay` on macOS and `paplay` on Linux.

### Silence the pane you’re using

On macOS, turn on **Silence alerts for the focused pane** to skip pop-ups for questions, approvals and finished turns while you’re working in that pane. The setting starts off. History marks these alerts **Focused pane**. Pending Codex requests stay available under **Review alerts**. A waiting Claude Code hook returns control to the terminal.

Bindy checks for a focused pane in [supported local terminals](terminals.md). If it can’t confirm a match, the usual notification settings apply. It never reads terminal text, switches windows during a focus check, or answers a request because of focus. Private mode disables the check.

With focused-pane silence on, **Remind me when I leave** can bring back a pending question or approval after you switch away. Choose **Never** (the default), 5, 10, 30 or 60 seconds. Bindy checks periodically while a reminder is pending, so the delay is approximate. Returning to the pane resets the delay. A reminder expires after 30 minutes and never repeats for the same pending alert.

### Pause alerts

- **Mute project** on an alert or history entry silences pop-ups from that exact working folder. Folders that share a name get a short identifying suffix. Symlink aliases and different subfolders are distinct. A local agent that supplies only a project label is grouped by that label.
- **Do Not Disturb** pauses all new pop-ups until you resume. **Snooze** replaces it with a timer for 15 minutes, 30 minutes, 1 hour or 4 hours. Restarting Bindy keeps the remaining time. **Resume notifications** ends the pause without replaying old alerts. Project mutes remain in force.
- **Review alerts** opens pending requests. History is read-only. Silencing never accepts or denies an action. For a silenced synchronous Claude hook, Bindy immediately returns control to the terminal.

Bindy saves notification timing, sound levels, Do Not Disturb, the focused-pane preference and muted folder names with hashed identifiers in `~/.bindy/notifications.json`. It saves no alert previews or terminal pane IDs there. Private mode hides project controls and strips history text and folder names.

<img src="assets/notifications.png" width="420" alt="Bindy Notifications with snooze, project mutes and a history of silenced alerts">

## Settings and privacy

- **Appearance.** Choose Auto, Light or Dark and a color for the controls and glasses. Auto follows the system. Turn off **Animate paperclip** for a still companion. Bindy also respects reduced motion.
- **Hide when idle** is off by default. Turn it on in the glasses menu or Settings to hide the folded clip. Bring Bindy back with Quick ask, the menu or a new alert. The listener stays active. After 8 seconds with an empty inbox, Bindy can release the hidden window and restore a Quick ask draft and chat text from memory. Active work, unresolved alerts, errors, edit mode and very large conversations keep the window loaded. A cold alert can take a fraction of a second longer to appear.
- **General** lets you [customize shortcuts](#keyboard-shortcuts) and enable **Open at login**. Login uses a user LaunchAgent on macOS or an XDG autostart entry on Linux. Disable it before moving or deleting Bindy.
- **Data.** The local notification pipe carries bounded previews and routing IDs. The prompt-submit hook omits the prompt. Interactive review can expose commands, paths, patches and questions on your desktop. A possible final Codex question triggers a read of the latest turn. Bindy holds the inbox and drafts in memory. There is no offline queue. Your CLI’s network, history and billing policies still apply.

The default state directory is `~/.bindy`. If you set `BINDY_HOME`, keep it consistent across the app and terminals. Quit the running app before trying one of these source launch options.

```sh
BINDY_ALERTS_ONLY=1 npm run background
BINDY_PRIVATE=1 npm run background
BINDY_SHORTCUT=CommandOrControl+Shift+K npm run background
```

Alerts-only mode skips interactive attachment. Private mode also hides preview text, project names and full thread IDs. Quick ask still sends prompts you submit to your chosen CLI. Keep sensitive data out of screenshots and reports. See [Security and privacy](../SECURITY.md).

Other local applications can send passive alerts through the source bridge.

```sh
printf '%s\n' '{"source":"Local agent","kind":"question","text":"Which dataset?","project":"demo","session_id":"run-1"}' | node bin/notify.cjs api
```

## Remove

Disable **Open at login**, remove the hooks while Bindy is still installed, quit Bindy and restart affected CLIs. Use **Remove** in Settings or choose the command for your installation. Substitute `codex` or `claude` for `both` to remove just one integration.

```sh
bindyctl setup remove both
bindyctl setup status both
```

For a source checkout, run `npm run setup -- remove both` and `npm run setup -- status both`. For the Homebrew package, finish with `brew uninstall --cask watsonryan/bindy/bindy`.

Check for backups beside `$CODEX_HOME/hooks.json` or `$CLAUDE_CONFIG_DIR/settings.json`, normally under `~/.codex` and `~/.claude`. Hook removal leaves backups, local preferences and CLI history in place. Login entries normally live at `~/Library/LaunchAgents/app.bindy.desktop.plist` or `~/.config/autostart/bindy.desktop`.

See the [verification report](../VERIFICATION.md) for test coverage and limitations.
