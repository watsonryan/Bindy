# Bindy user guide

Bindy keeps track of your AI coding sessions, tells you when you're needed, and takes you straight back to the right terminal. A terminal alert belongs to the session that raised it. **Quick ask** starts a separate conversation.

[Try the demo](https://watsonryan.github.io/Bindy/) · [Installation](#install-or-upgrade) · [Codex alerts](#check-codex) · [Review decisions](#review-decisions) · [Send to session](#send-to-session) · [Chat and changes](#read-a-chat-and-review-changes) · [Multiple terminals](#working-with-multiple-terminals) · [Shortcuts](#keyboard-shortcuts) · [Quick ask](#choose-a-quick-ask-model) · [Notifications](#notifications) · [Settings and privacy](#settings-and-privacy) · [Removal](#remove)

## Try the offline demo

Open `ui/index.html` from a local checkout, or run `npm run preview` and open `dist/Bindy-Interactive.html`. The generated file works on its own. Draft an answer to **Orbit replay**, switch to **Build checks** in the simulated terminal, then send. Check which transcript changed. Try **Approval**, **Finished** and **Quick ask**. The demo uses scripted replies and runs no commands.

Select a personality and a gesture above the demo terminal. Choose **Preview** to try them without waiting for a real event. In the offline demo, try asking “What is Bindy?” in Quick ask to see a formatted sample answer.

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

The paperclip header shows each configured provider separately. Hover for details or open **Settings → Setup**. Green means Codex has a live chat or Claude Code’s reply listener is ready. Amber means alerts only, waiting for a live chat, or setup needs attention. Red means a listener or hook is unavailable. Each request still needs a verified reply connection.

Codex replies need a terminal connected to the [shared app server](https://github.com/openai/codex/blob/main/codex-rs/app-server-daemon/README.md). An embedded server can still send notifications. If the socket is unavailable, check that the terminal and Bindy use the same account and `CODEX_HOME`. Inspect `codex app-server daemon --help`. On supported installations, `codex app-server daemon start` starts the shared service. Reopen Codex after starting it. A client launched with `--no-daemon` cannot join that server. Bindy leaves daemon management to you.

## Replying to a question

Open the question card in the popup or choose **Sessions → Needs you → Review**. Check the project and chat, then pick an option or enter a custom response where offered. Quick ask always opens a separate conversation.

With the picker focused, **1–9** toggle the corresponding numbered options. **↑ ↓** moves focus and **Space** selects. Use **Tab** to reach another question or the send button. Digits and arrows work normally while typing. Selecting an option leaves the answer in draft until you send. An acknowledged question reply closes quietly. Approval receipts and delivery warnings remain visible.

- **Send reply** answers a pending request. Bindy checks the original thread and request before sending.
- **Send to active turn** answers questions while Codex keeps working. Bindy sends your answers together to the original thread and turn. Each answer includes its question ID so [Codex can clear the matching questions](https://github.com/openai/codex/blob/rust-v0.180.0/codex-rs/tui/src/chatwidget/replay.rs#L782-L796) from the terminal.
- **Start new turn** is for a possible question at the end of an idle, verified Codex conversation. It starts another model turn.
- **Terminal only** explains why the reply controls are unavailable. For example, a question written as ordinary chat text has no reply request. Use the terminal button if available.

If you see a delivery warning, check the terminal before sending again. Bindy never retries your response automatically.

### Automatic reconnection

With all four Codex hooks trusted and interactive replies enabled, Bindy checks the shared local Codex server at startup and after wake. It can rejoin active terminal chats and recover pending questions without another prompt. If you just trusted hooks, open **Setup → Check again**. Use **Sessions** to find idle chats that are still loaded.

Bindy checks up to 128 loaded threads and keeps up to 16 live connections. It verifies the current turn and checks the latest 32 items for unanswered follow-up questions after the last user input. It never recreates an approval from an old transcript. Recovered chats need a fresh hook for focused-pane silence. On macOS you can also [find a recovered chat in tmux](terminals.md#jumping-to-a-tmux-session). A terminal using a separate server may remain disconnected.

## Review decisions

Press **⌘⌥B** on macOS or **Ctrl+Alt+B** on Linux, or choose **Review decisions…** from the glasses menu. Bindy collects pending questions and approval requests from the inbox. Each card identifies its session. New requests join the end of the queue.

| Key | Action |
| --- | --- |
| J / K | Next / previous request |
| Enter | Open the current request or activate a focused button |
| R | Focus the answer on a supported question |
| S | Skip for this pass. **Review skipped** brings these requests back. |
| T | Show the original terminal when available |
| Esc | Leave review. On macOS, Bindy tries to return to the previous app if Bindy still has focus. |

While typing a reply, use Tab to move out of the field before using the letter shortcuts. Skipping leaves the request pending. To approve, open the request, inspect the details and use the approval button. Check the scope before selecting **Confirm once** or **Confirm for turn**. For **Terminal only**, answer in the original CLI.

## Send to session

Send a screenshot, log or follow-up to an existing **Codex** chat while you keep testing your app. Use [Bindy from source](#from-source) with the [local shared Codex server](#troubleshooting).

1. Open **Sessions → Send to session** or choose **Message** on a session row. You can also drop files on the paperclip, the Sessions window or the macOS menu bar glasses.
2. Check the project, chat title and last eight characters of the thread ID. **Working** adds instructions to the active turn. **Idle** starts a new turn in the same chat. The chat keeps its current permissions.
3. Paste a screenshot, click **Attach** or type a message. Check each attachment label, then click **Send** or press **⌘Enter** on macOS or **Ctrl+Enter** on Linux. Dropping a file only opens a draft.

<img src="assets/send-to-session.png" width="612" alt="Send to session showing the active Settings redesign chat, its short ID, a log and a screenshot ready for review">

The picker lists top-level terminal chats that Codex has loaded and allows to receive input, even if Bindy missed their hooks. **Last used** suggests the most recently selected chat. Verify the short ID before sending, especially when two sessions share a folder. If a chat is missing, open it in Codex and click **Refresh**. For a pending question or approval, use **Needs you → Review**. Sending a message never grants approval. Claude Code supports [alerts and optional review](claude.md).

### Capture and mark up

On macOS, start from the app you’re testing. Both shortcuts open a draft for review.

- **⌘⌥4** opens the system screenshot picker. Drag over the problem or press **Esc** to cancel. If capture fails, check screen recording access in **System Settings → Privacy & Security** or paste a screenshot into Sessions.
- **⌘⇧S** brings the highlighted text from the focused app into a draft. Bindy requests only the selection through macOS Accessibility and skips secure fields. This needs **Privacy & Security → Accessibility** and an app that exposes selected text. You can always paste instead. If you use this shortcut for **Save As**, [change it or turn it off](#keyboard-shortcuts).

In Sessions on either platform, click **Mark up** on an image. Use **Arrow**, **Rectangle** or **Text** to point out the issue. Draw a **Redact** box over private pixels. Check the result at **100%**, then choose **Apply**. Bindy replaces the draft attachment with a flattened PNG and leaves your original file untouched. Check the image and any text or files for private details before sending.

The [Mac verification guide](mac-verification.md) includes a local practice window for the picker, selected text, displays and full-screen Spaces. Sending is disabled there.

### What gets sent

You can type up to 8,192 characters and add up to five files per message. Bindy rejects selections that include folders or symbolic links.

| Attachment label | What Codex receives |
| --- | --- |
| **Image** | PNG or JPEG data, up to 8 MiB total. Each image can have up to 24 megapixels and 16,384 pixels per side. Paste screenshots as PNG. |
| **Text contents** | The filename and UTF-8 text as it was when attached, up to 64 KiB total. |
| **Local path only** | The full path for other binary files or text that exceeds the remaining budget. Codex may read the file later if its permissions allow. |

If a file fails to attach, sending pauses. Retry it or explicitly continue with the attachments shown. After sending, check the receipt for the destination and counts of images, text files and path references. **Text only** means the message included no attachments. A receipt confirms that Codex accepted the request. The model may still be working on it or unable to read a referenced file.

### Switch sessions without losing a draft

Choose a destination, then **Save draft** to set aside your text and attachments before switching chats. Bindy holds up to eight saved drafts in memory, one per chat. To restore one, open **Send to session** with an empty draft and select a chat marked **Draft**. Starting with a new attachment or selected text keeps a previously saved draft separate.

For text without attachments, check **Keep after restart** before choosing **Save draft**. Bindy can save up to eight encrypted text drafts using your operating system’s secure storage. If it’s unavailable, uncheck the box to save in memory. To restore the last saved text, start with an empty draft and select the same connected chat. Sending or discarding that restored draft removes the saved copy. **Clear saved drafts** clears all copies on disk after confirmation.

**Change** lets you choose a different destination for the current message. **Cancel** or **Esc** asks before discarding it. Closing Sessions or quitting Bindy clears drafts in memory, including all attachments. Only text you explicitly saved for restart survives. Save again to keep later edits.

Bindy checks the chat, folder and turn again before sending. If they changed, use **Recheck session** and review the destination. A simultaneous prompt in an idle terminal can start a turn just before your message arrives. If delivery is uncertain, check that terminal before resending. Bindy never retries automatically.

## Read a chat and review changes

In **Sessions**, choose **Open chat** on a Codex row. The original terminal chat must still be loaded on the [shared app server](#troubleshooting). Bindy reads the six most recent turns on demand, up to 48 items each. Public replies can stream while Bindy has a live connection. Click **Refresh** to check for newer messages. Markdown, code, tables and math use the [Quick ask renderer](#reading-and-copying-replies). Attachments appear as labels. Long or sensitive items can be omitted.

Choose **Follow up** to draft instructions for that chat. If Codex is waiting for a decision, open **Needs you → Review** or use the terminal. **Quick ask** always has its own conversation.

### View a local figure

In **Sessions → Open chat** and **Quick ask**, a reply like `![Residuals](plots/residuals.png)` displays the plot inline. Click the plot to enlarge it. Click a detail to zoom in around that point, or choose **100%** and scroll. **Fit** shows the whole image again. Press Esc to return to the chat. PDF and ZIP links reveal the file in Finder or your Linux file manager.

Bindy accepts absolute and relative paths inside the chat’s working folder. For Quick ask, choose **Attach project** before asking about a project figure. Bindy displays local PNG and JPEG files up to 8 MiB and 24 megapixels each. Missing or unsupported images keep their paths visible. Remote images, links through symlinks, and files outside the project stay unloaded. **Copy reply** preserves the original Markdown.

### Review a patch

1. Choose **View changes** on a Codex completion to review that specific turn, or **Changes** on a row to see the latest turn. Use the turn picker to go back. If a requested turn is outside the recent window, check the original terminal.
2. Expand a file to inspect its patches. When available, the summary shows duration, lines added and removed, and the number of tests Codex reported passing. Bindy does not run the tests.
3. Optionally highlight lines and click **Give feedback**. The draft includes the filename and up to 1,200 selected characters. Edit the draft and verify the destination before pressing **Send**.

The turn view shows completed edits that Codex attributed to that turn. Counts include repeated edits to the same file. **0 observed files** can mean the agent used shell commands instead.

For a second view, choose **Changes → Review Git changes**. Bindy checks the chat’s current folder and lists staged and unstaged changes separately. Expand a tracked file to read its diff. Untracked files appear by name only. The same file can appear twice if you edited it again after staging it.

This view can include your edits and work from other sessions. It cannot attribute changes to a turn. Already committed or reverted work, ignored files, conflicts and submodule changes can be absent. Large lists and patches are limited. For the full picture, check Git in the terminal.

## Keyboard shortcuts

| Glasses menu | macOS | Linux | Action |
| --- | --- | --- | --- |
| **Quick ask** | ⌘⇧Space | Ctrl+Shift+Space | Open an independent chat. |
| **Jump to latest request** | ⌘⇧Enter | Ctrl+Shift+Enter | Find the newest pending question or approval. |
| **Sessions…** | ⌘⇧B | Ctrl+Shift+B | See active and recent coding sessions. |
| **Review decisions…** | ⌘⌥B | Ctrl+Alt+B | Work through pending questions and approvals. |
| **Capture screenshot…** | ⌘⌥4 | — | Select a screen region to attach. |
| **Send selected text…** | ⌘⇧S | — | Start a draft with the current selection. |

Open **Settings → General** and click the key combination beside an action to change it. Hold Command, Control or Option on macOS, or Ctrl or Alt on Linux, and press a letter, digit, Enter or Space. You can add Shift. Escape cancels recording. Choose **Off** to release a shortcut, **Set keys** to record another or **↺** to restore the default. The glasses menu still works with shortcuts off.

If a combination is unavailable, Bindy keeps the previous working one. A conflict at launch appears under the affected action in Settings. The `BINDY_SHORTCUT` environment variable overrides only Quick ask. Unset it and restart Bindy to edit that shortcut in Settings.

## Working with multiple terminals

Open **Sessions…** and type words from a project, agent, session label or verified tmux window. Terms can appear in any order. **↑ ↓** selects a row and **Enter** jumps to its terminal on macOS. Use **Ctrl+R** in search or **R** on a row to review the selected request. **⌘F** or **Ctrl+F** returns to search. **Esc** clears the search, then closes Sessions. Opening a request never submits a decision.

Select **Needs you** to see questions and approvals. **Pin** keeps a session at the top of its group. **Rename** sets a short label in Bindy. The terminal chat title stays unchanged. Pins and names survive restarts. **Saved** lists sessions waiting to reconnect. Bindy waits for fresh session information before offering actions for them.

Filter by **Working** or **Finished** to see elapsed time and recent activity. **Check** collects sessions that might need attention without sending extra pop-ups.

| Status | What to check |
| --- | --- |
| **Possibly stalled** | No activity for ten minutes. A long command may still be running. |
| **Possibly abandoned** | No activity or confirmation of work for 30 minutes. Check whether the terminal closed. |
| **Open** | Bindy found a running terminal but couldn’t confirm whether it’s working or idle. |
| **Monitor offline** | Bindy couldn’t refresh the session list for this agent. The agent may still be working. |
| **Not listed** | A previously listed session was missing from a successful refresh. Check the original terminal. |

When you open **Sessions**, click **Refresh**, or leave the window visible for 30 seconds, Bindy checks both local sources independently. Search by project or agent. The header shows the agents in the current view. Select **Idle** to find a chat you can continue.

- **Claude Code** sessions can appear before the first hook arrives, including after a Bindy restart. Bindy matches the local session registry against running interactive terminals. On macOS, choose **Terminal ↗** to return to a matching terminal or tmux pane. [Claude Code hooks](claude.md) supply alerts and optional interactive review.
- **Codex** discovery reads metadata from the shared app server, skipping child agents and chats waiting on decisions. If a chat has no terminal link and a local tmux server is running, **Find in tmux** can locate a unique Codex client in that folder.

Durations, file counts and reported test results appear when available. Bindy keeps up to 64 sessions in memory. Unanswered previews expire after 30 minutes without updates. Live requests remain until they close.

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

For an image question, paste a screenshot, choose the image button or drop images **inside the open Quick ask chat**. Dropping onto the paperclip opens **Send to session** instead. Check the thumbnails and click one to remove it. With no text, Bindy asks for a description. Codex and Claude Code accept up to five PNG or JPEG images totaling 8 MiB. Choose a model that supports images. Custom commands accept text only.

Bindy saves model choices per provider in `~/.bindy/models.json`. A selected model is passed with `--model` on each Quick ask turn. **CLI default** leaves the choice to the CLI. Resumed sessions can retain earlier settings. Changing models within a provider keeps the conversation. Switching provider or project starts a new chat. This does not change the original terminal’s model.

Quick ask starts in `~/.bindy/quick`. Codex requests a read-only shell sandbox by default. Attach a trusted project and confirm **Edit once** to request workspace write access for a single turn. Claude Code uses restricted mode with Read, Glob and Grep. CLI extensions can have their own access. Stopping a turn cannot undo changes. A custom executable set with `BINDY_CLI=/absolute/path` reads a prompt on stdin and returns text on stdout. It runs with your account permissions after confirmation.

### Restore Quick ask chats

In **Quick ask → History**, turn on **Keep chats after restart** to save draft text and previous Codex or Claude Code conversations. This is off by default. Open Quick ask after a restart to restore the latest chat, or select an earlier one from History. For project chats, attach the same project first.

The transcript is for you to read. The next question starts with fresh model context, so include any details the model needs. Reattach images before sending. Bindy stores up to 12 chats and 2 MiB of text in total, with a limit of 80 exchanges and 512 KiB per chat. Older chats drop off as the archive fills.

**Clear saved chats** also clears the open chat. Turning off history deletes saved copies and leaves the open chat in memory. Bindy needs a working OS keychain or keyring to save history. Private mode skips the archive.

### Reading and copying replies

Quick ask formats bold, italics, headings, lists, quotes, simple tables and code as the response arrives. [Local figures](#view-a-local-figure) appear when the reply finishes. Code stays literal, web links are readable text and remote images in replies never load. Very long answers fall back to plain text to keep the window responsive.

Bindy uses local KaTeX to display inline math in `\(...\)` or `$...$` and separate equations in `\[...\]` or `$$...$$`. Choose **Expand** to read a wide equation. **Copy reply** preserves the original Markdown and TeX. Unsupported expressions stay readable as source text.

## Personality

Choose **Settings → General → Appearance → Personality**. Click **Preview** to try a reaction. Click again to cycle through more. If you hide Bindy when idle, Preview briefly shows the paperclip and leaves your preference unchanged.

| Mode | What you’ll see |
| --- | --- |
| Professional | An occasional blink and straightforward alerts |
| Friendly | Curious tilts, springy landings, winks and an occasional joke |
| Chaotic | Bigger reactions, more frequent antics and jokes |

With **Hide when idle** on, Bindy still reacts when an alert opens. He leans toward questions, peers over his glasses for an approval and does a double take if something fails. An ordinary daytime completion gets a bounce and a wink. A report of passing tests can earn a victory dance.

Friendly is the default. Move the pointer inside the widget to catch Bindy’s eye. Leave the folded clip visible to see it polish its glasses, fall asleep or occasionally unravel. A visible clip can check its watch after ten minutes of observed work. A question left open gets one closer look. Typing or clicking cancels that reminder. These reactions never answer a question or approve a command.

Jokes use built-in lines and local information such as time of day and elapsed minutes. They make no model calls. Automatic gestures never open a hidden window. Do Not Disturb, snooze, the system’s Reduce Motion setting and switching off **Animate paperclip** pause the antics. Muted and silenced alerts stay quiet.

## Notifications

Check the explanation beside each event for the active quiet rule, grouping, inbox delivery, reminder or display error. **Shown** means the paperclip rendered the card. Bindy cannot tell whether you saw it. An unconfirmed delivery lacks a display acknowledgment. If the event is missing entirely, check **Setup** for hook trust and connection status.

Choose **Settings → Notifications → Ask test question** to answer a sample in the paperclip. Pick a color or type your own. The question expires after two minutes. Your answer stays local and does not change Bindy’s appearance. This tests the pop-up and reply controls. To test the CLI connection too, send a prompt in your terminal.

Open **Notification history** from the glasses menu or choose **Settings → Notifications**. Bindy remembers the last 50 questions, approval requests and completions in memory, including silenced alerts. Approval details stay out of history. Quitting Bindy clears history. **Clear history** leaves outstanding requests and project mutes alone.

### Choose when to interrupt

- **Notify when a task succeeds** is on by default. Turn it off to skip successful completion pop-ups and sounds. History still records them. Failure, question and approval alerts follow their usual settings.
- **Show completions after** filters successful completions by task duration. Choose **Any duration** (the default), 5, 10, 30 or 60 seconds. History marks filtered completions **Short task**. A failure, question, approval or completion with an unknown duration can still appear. A reported failure shows **Task failed** in history.
- **Group completions** is on by default. When several sessions finish within about two seconds, the first pop-up appears immediately and updates as more results arrive. Each result still has its own history entry.
- **Notification sounds** starts with all four sounds muted. Expand it to set individual volumes for completions, questions, approvals and failures. **Preview** plays the sound at your selected level, or 35% for a muted sound, without changing your settings. Sound playback uses `afplay` on macOS and `paplay` on Linux.

### Silence the pane you’re using

On macOS, turn on **Silence alerts for the focused pane** to skip pop-ups for questions, approvals and finished turns while you’re working in that pane. The setting starts off. History marks these alerts **Focused pane**. Pending Codex requests stay available under **Review alerts**. A waiting Claude Code hook returns control to the terminal.

Bindy checks for a focused pane in [supported local terminals](terminals.md). If it can’t confirm a match, the usual notification settings apply. It never reads terminal text, switches windows during a focus check, or answers a request because of focus. Private mode disables the check.

With focused-pane silence on, **Remind me when I leave** can bring back a pending question or approval after you switch away. Choose **Never** (the default), 5, 10, 30 or 60 seconds. Bindy checks periodically while a reminder is pending, so the delay is approximate. Returning to the pane resets the delay. A reminder expires after 30 minutes and never repeats for the same pending alert.

### Pause alerts

- **Mute session** on a Codex or Claude alert silences future alerts from that one session. Other chats in the same directory keep their own settings. Choose **Settings → Notifications → Muted sessions** to unmute, even after a restart.
- **Mute project** on an alert or history entry silences pop-ups from that exact working folder. Folders that share a name get a short identifying suffix. Symlink aliases and different subfolders are distinct. A local agent that supplies only a project label is grouped by that label.
- **Do Not Disturb** pauses all new pop-ups until you resume. **Snooze** replaces it with a timer for 15 minutes, 30 minutes, 1 hour or 4 hours. Restarting Bindy keeps the remaining time. **Resume notifications** ends the pause without replaying old alerts. Project mutes remain in force.
- **Review alerts** opens pending requests. History is read-only. Silencing never accepts or denies an action. For a silenced synchronous Claude hook, Bindy immediately returns control to the terminal.

Bindy saves notification preferences and mutes in `~/.bindy/notifications.json`. Mutes contain a hashed identifier, the folder name and, for session mutes, the provider. Bindy saves no alert previews or terminal pane IDs there. Private mode hides mute controls and strips history text and folder names.

<img src="assets/notifications.png" width="420" alt="Bindy Notifications with snooze, project mutes and a history of silenced alerts">

## Settings and privacy

- **Appearance.** Choose Auto, Light or Dark and a color for the controls and glasses. Auto follows the system. Turn off **Animate paperclip** for a still companion. Bindy also respects reduced motion.
- **Hide when idle** is off by default. Turn it on in the glasses menu or Settings to hide the folded clip. The listener stays active. After four seconds, Bindy can release the hidden window and restore Quick ask text, a draft and terminal-only alerts from memory. Live decisions, active work, errors, edit mode and very large conversations keep the window loaded. The next alert may take a fraction of a second longer to appear.
- **General** lets you [customize shortcuts](#keyboard-shortcuts) and enable **Open at login**. Login uses a user LaunchAgent on macOS or an XDG autostart entry on Linux. Disable it before moving or deleting Bindy.
- **Menu bar and displays.** On macOS, source launches with `npm start` or `npm run background` use a private menu-bar copy of Electron. If you enabled **Open at login** on an older checkout, switch it off and back on to use the new launcher at sign-in. Quick ask, Settings and Sessions follow the pointer when you open them. Incoming alerts stay on the paperclip’s display.
- **Updates.** In **Settings → General**, choose **Check for updates** to check GitHub, or enable daily checks. Source and ad-hoc builds link to the release for manual installation. On notarized builds, **Check & download** can stage a signed update to install on quit. Automatic downloads have their own opt-in. Both preferences start off.
- **Data.** The local notification pipe carries bounded previews and routing IDs. The prompt-submit hook omits the prompt. Interactive review can expose commands, paths, patches and questions on your desktop. A possible final Codex question triggers a read of the latest turn. The inbox and drafts stay in memory by default. Pins and custom names use `sessions.json` with hashed session identifiers. Optional encrypted text drafts use `drafts.json`. Optional Quick ask history uses `quick-history.json`. There is no offline queue. Your CLI’s network, history and billing policies still apply.

The default state directory is `~/.bindy`. If you set `BINDY_HOME`, keep it consistent across the app and terminals. Quit the running app before trying one of these source launch options.

```sh
BINDY_ALERTS_ONLY=1 npm run background
BINDY_PRIVATE=1 npm run background
BINDY_SHORTCUT=CommandOrControl+Shift+K npm run background
```

Alerts-only and private modes disable interactive replies, **Send to session**, capture shortcuts, chat and patch viewing. Private mode also hides preview text, project names and full thread IDs and disables session renaming. Quick ask still sends prompts you submit to your chosen CLI. Keep sensitive data out of screenshots and reports. See [Security and privacy](../SECURITY.md).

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
