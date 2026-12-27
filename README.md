# Bindy

Bindy is a desktop paperclip for **Codex and Claude Code**. It pops up when a terminal finishes a turn, asks a question or needs approval. See which session needs you, then reply in the bubble or return to that terminal.

[Try the interactive demo](https://watsonryan.github.io/Bindy/) · [User guide](docs/guide.md) · [Claude Code setup](docs/claude.md) · [MIT license](LICENSE)

[![Bindy showing a terminal question and a command review](docs/assets/bindy.gif)](https://watsonryan.github.io/Bindy/)

[Download the interactive demo](https://github.com/watsonryan/Bindy/releases/download/v0.4.0-beta.3/Bindy-Interactive.html) or open [ui/index.html](ui/index.html) in a local checkout. Switch between the two simulated terminals while drafting a reply. The demo uses scripted conversations and runs no commands.

## Everyday use

- **Two terminals, one folder.** Click the bell to choose a session by name and short ID. Each pending question keeps its own draft.
- **Jump back to iTerm.** Click **Show iTerm tab** on a Codex alert to return to a pane across full-screen macOS Spaces. [How Bindy finds the tab](docs/guide.md#working-with-multiple-terminals).
- **Skip pop-ups while you’re there.** In [Settings → Notifications](docs/guide.md#notifications), turn on **Silence alerts for the focused iTerm pane**. Questions, approvals and completions from other panes still pop up.
- **Review before approving.** Inspect commands, working directories, permissions and available patches. Cards marked **Terminal only** need an answer in the CLI.
- **Quick ask.** Press **⌘⇧Space** on macOS or **Ctrl+Shift+Space** on Linux for a separate conversation with your installed CLI.
- **Pause alerts.** Snooze pop-ups for 15 minutes to 4 hours or turn on Do Not Disturb. [Notification history](docs/guide.md#notifications) shows missed alerts and lets you mute a noisy project.
- **Hide when idle.** Keep Bindy in the menu bar and release the hidden window between alerts. Press the shortcut to bring back a Quick ask draft.

## macOS beta

The Homebrew package targets **Apple silicon on macOS 13 or later**. This beta has an ad-hoc signature only and lacks Apple notarization. If macOS blocks the package, leave its protections enabled and use the [source instructions](docs/guide.md#from-source) or wait for a notarized release.

Install from the [Homebrew tap](https://github.com/watsonryan/homebrew-bindy) or download the [Apple silicon prerelease](https://github.com/watsonryan/Bindy/releases/tag/v0.4.0-beta.3).

Review the [cask](https://github.com/watsonryan/homebrew-bindy/blob/main/Casks/bindy.rb) first. If you trust it, use the following commands. On older Homebrew versions without `brew trust`, omit the middle line.

```sh
brew tap watsonryan/bindy
brew trust --cask watsonryan/bindy/bindy
brew install --cask watsonryan/bindy/bindy
```

## Get an alert when Codex finishes

1. With the Codex CLI installed, open Bindy. Click the glasses in the menu bar and choose **Set up Codex alerts…** or **Settings & hook status… → Setup**. If the hooks are missing, click **Install** beside Codex.
2. Click **Copy /hooks**. Paste it at the Codex prompt and press **Enter**. If you see “No hooks installed for this event,” click **Reload open chats** in Bindy, close the old menu with **Esc** and reopen `/hooks`.
3. Select **Stop** and press **Enter**. Highlight **Bindy · Turn finished**. Older installs may say **Unnamed hook · new**. Check that the command runs your copy of Bindy’s `bin/notify.cjs` and ends in `codex --bindy-hook-v2`. Press **t** on that entry to trust it.
4. Press **Esc** twice and ask Codex to “Reply with OK.” Bindy should pop up when the reply finishes. **Test pop-up** shows a local example only.

**Stop** is enough for completion alerts. [Set up all four Codex hooks](docs/guide.md#check-codex) for questions, approvals and session connections. On older versions of Bindy, look under **Settings & hook status… → Terminal hooks** and type `/hooks` directly in Codex.

For [Claude Code](docs/claude.md), choose **Install alerts** in Settings. **Enable replies** turns on interactive review. **Remove** disconnects a provider’s hooks.

You can use Quick ask without installing terminal hooks. Your provider’s usual usage charges still apply.

## From source

For macOS or Linux, use Node.js 22.12+ and npm. Run `npm ci` and `npm start` in the checkout. The [guide](docs/guide.md) covers hook setup, privacy, updates and removal.

[Contributing](CONTRIBUTING.md) · [Report a security concern](SECURITY.md)
