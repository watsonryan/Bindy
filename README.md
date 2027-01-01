# Bindy

Bindy keeps track of your AI coding sessions, tells you when you're needed, and takes you straight back to the right terminal.

A desktop paperclip for **Codex and Claude Code**. Review questions and approvals across projects. With a connected **Codex** terminal you can also send screenshots, read live replies and inspect changes without leaving the app you’re testing.

[Try the interactive demo](https://watsonryan.github.io/Bindy/) · [User guide](docs/guide.md) · [Claude Code setup](docs/claude.md) · [MIT license](LICENSE)

[![Bindy showing a terminal question and a command review](docs/assets/bindy.gif)](https://watsonryan.github.io/Bindy/)

[Download the interactive demo](https://github.com/watsonryan/Bindy/releases/download/v0.9.0-beta.3/Bindy-Interactive.html) or open [ui/index.html](ui/index.html) in a local checkout. Switch between the two simulated terminals while drafting a reply. The demo uses scripted conversations and runs no commands.

## Find the session that needs you

Press **⌘⇧B** and start typing a project, agent or tmux window name. Use **↑ ↓** to select a session, then press **Enter** to jump to its terminal on macOS. Press **R** on a selected row to review a request. Use **Ctrl+R** while the search field has focus.

Pin or rename a chat to find it after a restart. The **Check** filter shows chats that have gone quiet or lost contact. Press **⌘⌥B** to [review decisions](docs/guide.md#review-decisions) one at a time, or **⌘⇧Enter** to jump to the latest request. On Linux, use Ctrl for ⌘ and Alt for ⌥. [Customize the shortcuts](docs/guide.md#keyboard-shortcuts).

<img src="docs/assets/sessions.png" width="612" alt="Sessions dashboard with example Codex and Claude Code projects, a question, an approval, a working turn and a finished turn">

## Everyday use

- **[Send to session](docs/guide.md#send-to-session).** Drop a screenshot onto Bindy, mark the problem with an arrow and add “Fix this alignment.” Choose a working or idle Codex chat, then click **Send**. A receipt shows the destination and what Codex accepted. You can also save an encrypted text draft for later.
- **[Capture from any app](docs/guide.md#capture-and-mark-up).** On macOS, press **⌘⌥4** to select a screen region or **⌘⇧S** to bring selected text into a draft. You can also paste or attach a file.
- **[Read the reply and check the patch](docs/guide.md#read-a-chat-and-review-changes).** Choose **View changes** on a completion to inspect recorded edits. **Review Git changes** also catches uncommitted shell edits in that folder. Highlight a hunk and choose **Give feedback** to draft a follow-up for that chat.
- **Two terminals, one folder.** Click the bell to choose a session by name and short ID. Each pending question keeps its own draft.
- **Return to your terminal.** Bindy supports iTerm2 across full-screen macOS Spaces, Terminal, Ghostty, WezTerm, tmux and VS Code. [Check which destinations support exact selection](docs/terminals.md).
- **Answer in the popup.** Press a number to select an option, or type your own answer when offered. Claude Code questions support multiple selections when the question allows them. [How replies work](docs/guide.md#replying-to-a-question).
- **Skip pop-ups while you’re there.** In [Settings → Notifications](docs/guide.md#notifications), turn on **Silence alerts for the focused pane**. You can ask for a reminder when you leave, group finished tasks, skip short completions and set a separate sound for each alert type.
- **Review before approving.** Inspect commands, working directories, permissions and available patches. Cards marked **Terminal only** need an answer in the CLI.
- **Quick ask.** Press **⌘⇧Space** on macOS or **Ctrl+Shift+Space** on Linux for a separate conversation with your installed CLI. Paste a screenshot into the open chat and ask about it. [Expand wide equations or copy the original Markdown](docs/guide.md#reading-and-copying-replies).
- **Choose a personality.** Try Professional, Friendly or Chaotic in [Settings → General](docs/guide.md#personality). Preview a gesture or leave the paperclip visible to discover the rarer ones.
- **Pause alerts.** Mute a session or a whole project, snooze pop-ups, or turn off successful task alerts in [Notifications](docs/guide.md#notifications).
- **Hide when idle.** Keep Bindy in the menu bar and release the hidden window between alerts. Press the shortcut to bring back a Quick ask draft.

## macOS beta

**New in beta 3** — When Codex sessions share a folder, choose the [iTerm or tmux pane](docs/terminals.md) you want to open. Bindy checks the pane again before switching. If several terminals are attached to the same tmux session, Bindy raises the most recently used supported terminal. Compact previews show linked commit hashes without the long URL.

**New in beta 2** — Friendly leans in for questions, peeks over his glasses for approvals and celebrates passing tests. These [reactions](docs/guide.md#personality) work with **Hide when idle** enabled. Codex and Claude Code popups now preserve bold text, inline code, paragraphs and lists.

**New in 0.9** — Search Codex and Claude Code sessions together and jump to the [matching tmux pane](docs/terminals.md#jumping-to-a-tmux-session). Answer [Claude Code questions](docs/claude.md) with number keys, multiple choices or your own text. Mute one session or turn off successful completion alerts in **Settings → Notifications**.

The Homebrew package targets **Apple silicon on macOS 13 or later**. This beta has an ad-hoc signature only and lacks Apple notarization. If macOS blocks the package, leave its protections enabled and use the [source instructions](docs/guide.md#from-source) or wait for a notarized release.

Install from the [Homebrew tap](https://github.com/watsonryan/homebrew-bindy) or download the [Apple silicon prerelease](https://github.com/watsonryan/Bindy/releases/tag/v0.9.0-beta.3).

Review the [cask](https://github.com/watsonryan/homebrew-bindy/blob/main/Casks/bindy.rb) first. If you trust it, use the following commands. On older Homebrew versions without `brew trust`, omit the middle line.

```sh
brew tap watsonryan/bindy
brew trust --cask watsonryan/bindy/bindy
brew install --cask watsonryan/bindy/bindy
```

## Get an alert when Codex finishes

1. With the Codex CLI installed, open Bindy and choose Codex in the setup guide. To return later, click the glasses in the menu bar and choose **Set up Codex alerts…** or **Settings & hook status… → Setup**. If the hooks are missing, click **Install** beside Codex.
2. Click **Copy /hooks**. Paste it at the Codex prompt and press **Enter**. If you see “No hooks installed for this event,” click **Reload open chats** in Bindy, close the old menu with **Esc** and reopen `/hooks`.
3. Select **Stop** and press **Enter**. Highlight **Bindy · Turn finished**. Older installs may say **Unnamed hook · new**. Check that the command runs your copy of Bindy’s `bin/notify.cjs` and ends in `codex --bindy-hook-v2`. Press **t** on that entry to trust it.
4. Press **Esc** twice and ask Codex to “Reply with OK.” Bindy should pop up when the reply finishes. **Test pop-up** shows a local example only.

**Stop** is enough for completion alerts. [Set up all four Codex hooks](docs/guide.md#check-codex) for questions, approvals and session connections. On older versions of Bindy, look under **Settings & hook status… → Terminal hooks** and type `/hooks` directly in Codex.

For [Claude Code](docs/claude.md), choose **Install alerts** in Settings. **Enable replies** turns on interactive review. **Remove** disconnects a provider’s hooks.

You can use Quick ask without installing terminal hooks. Your provider’s usual usage charges still apply.

## From source

For macOS or Linux, use Node.js 22.12+ and npm. Run `npm ci` and `npm start` in the checkout. The [guide](docs/guide.md) covers hook setup, privacy, updates and removal.

[Contributing](CONTRIBUTING.md) · [Report a security concern](SECURITY.md)
