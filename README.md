# Bindy

Bindy is a desktop paperclip for **Codex and Claude Code**. When one of your terminals needs a decision, Bindy shows the question or command and the session it came from. Reply in the bubble or return to that terminal.

[Try the interactive demo](https://watsonryan.github.io/Bindy/) · [User guide](docs/guide.md) · [Claude Code setup](docs/claude.md) · [MIT license](LICENSE)

[![Bindy showing a terminal question and a command review](docs/assets/bindy.gif)](https://watsonryan.github.io/Bindy/)

The demo uses scripted conversations. To try it offline, open [ui/index.html](ui/index.html) from a local copy of this repository.

- **Two terminals, one folder.** Click the bell to choose a session by name and short ID. Each pending question keeps its own draft.
- **Review before approving.** Inspect commands, working directories, permissions and available patches. Cards marked **Terminal only** need an answer in the CLI.
- **Quick ask.** Press **⌘⇧Space** on macOS or **Ctrl+Shift+Space** on Linux for a separate conversation with your installed CLI.

## macOS beta

The Homebrew package targets **Apple silicon on macOS 13 or later**. This beta has an ad-hoc signature only and lacks Apple notarization. If macOS blocks the package, leave its protections enabled and use the [source instructions](docs/guide.md#from-source) or wait for a notarized release.

Once the beta is available in the custom Homebrew tap, install it with

```sh
brew install --cask watsonryan/bindy/bindy
```

For Codex, install the CLI and sign in. Connect Bindy with

```sh
bindyctl setup install codex
bindyctl start
```

Start a fresh Codex session, open `/hooks` and review the four Bindy commands. Trust only commands you recognize. From your project directory, run `bindyctl doctor` to check the connection and hook status.

You can also open Bindy and choose **Settings & hook status** from the glasses menu. Choose **Install** for Codex or **Install alerts** for Claude Code. Claude’s **Enable replies** option turns on [interactive review](docs/claude.md). **Remove** disconnects a provider’s hooks.

You can use Quick ask without installing terminal hooks. Your provider’s usual usage charges still apply.

## From source

For macOS or Linux, use Node.js 22.12+ and npm. Run `npm ci` and `npm start` in the checkout. The [guide](docs/guide.md) covers hook setup, privacy, updates and removal.

[Contributing](CONTRIBUTING.md) · [Report a security concern](SECURITY.md)
