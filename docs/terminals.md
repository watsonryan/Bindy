# Returning to your terminal

On macOS, use the terminal button on an alert. Its label tells you whether Bindy can try to select a particular tab or pane, or can only open the app. You can also enable focused-pane silencing in Settings. When Bindy can confirm you are looking at the source, it suppresses all alerts from that pane, including questions and approvals.

| Terminal | What a click does | When an alert can stay quiet |
| --- | --- | --- |
| [iTerm2](https://iterm2.com/documentation-url-scheme.html) | Reveals the session. For Codex, Bindy also checks the project to handle stale session IDs. | The matching session is visible and frontmost. |
| Apple Terminal | Selects the tab with the matching terminal device and brings its window forward. | The same tab is selected in the visible front window. |
| [Ghostty](https://ghostty.org/docs/features/applescript) | Focuses the matching terminal. Older scripting versions can match a unique working folder on a click. | Ghostty exposes the [terminal device](https://github.com/ghostty-org/ghostty/blob/main/macos/Ghostty.sdef) and reports that pane focused in the front window. |
| [WezTerm](https://wezterm.org/cli/cli/activate-pane.html) | Activates a local pane through its CLI and opens WezTerm. | Exactly one [GUI client](https://wezterm.org/cli/cli/list-clients.html) reports the matching pane focused and WezTerm is frontmost. |
| [tmux](https://man.openbsd.org/tmux) | Selects the session, window and pane. Bindy can bring forward the hosting iTerm2, Terminal or Ghostty tab when it can match the client’s terminal device. With other hosts, bring the terminal app forward yourself. | A hook identifies the active pane and window, and Bindy confirms that the attached client is visible and focused. |
| VS Code | Opens VS Code. The optional extension below also selects the integrated terminal. | Alerts stay on. An active terminal could be behind the editor. |

**When several Codex sessions share a folder**, a shared server can report the same tab ID for different chats. Click the terminal button in an alert or in Sessions to choose an available iTerm or tmux pane. The menu shows iTerm window, tab and pane numbers with the session name when available, or the tmux session, window and pane. Names help you choose. Bindy checks the process, folder, terminal device and pane ID again before switching. Press **Esc** to cancel and leave the alert open.

**If the button cannot find your session**, make sure the agent is still running in the original project. A pane that has closed or that the terminal no longer lists won’t appear in the picker. The picker is off in private and alerts-only modes. A private alert or a hook without usable terminal metadata may offer only the app. Linux and Windows have no terminal navigation or automatic focus silencing.

macOS may ask for Automation access for iTerm2, Terminal or Ghostty. Review permissions in **System Settings → Privacy & Security → Automation**. If access is unavailable or the 600 ms focus check times out, the alert stays visible. A passive check never switches apps or tabs.

### Jumping to a tmux session

On macOS, Sessions shows the verified tmux session, window name and pane index when available. Search by any of those names, select a result with the arrow keys, and press **Enter**. Names are for display and search only. Bindy checks the live terminal again before switching, so moving a pane or resuming a session can be handled when the match is unique. Private and alerts-only modes disable label discovery.

Use the terminal button in **Sessions** or on an alert. **Jump to latest request** (⌘⇧Enter) uses the same lookup. For discovered Claude Code sessions, **Terminal ↗** checks the running process and working directory again, then matches the terminal device to the tmux pane. This can distinguish two Claude Code terminals in the same folder.

For Codex, Bindy checks the live terminal device even when a shared server reports an old iTerm tab or tmux pane. For recovered chats without terminal information, **Find in tmux** searches the default server when you click. Bindy hides this option if another known Codex chat shares the folder.

If the destination session is detached and exactly one regular, writable client is connected to the server, Bindy switches that client to the destination. The previous session keeps running. If no client is attached, attach one in your terminal first. If several clients are available, attach to the intended session yourself.

If several clients are attached to the destination session, such as Terminal and a VS Code terminal, Bindy selects the pane for all of them. It then brings forward the most recently used client hosted by iTerm2, Terminal or Ghostty. Alerts are not silenced while several clients are attached. Bindy skips linked windows, control-mode clients and read-only clients.

### Requirements

- Ghostty needs macOS AppleScript support. Enable scripting if you disabled it in Ghostty.
- WezTerm needs its CLI inside `/Applications/WezTerm.app` or a standard Homebrew bin directory. The CLI inventory can include window titles. Bindy uses pane metadata and discards the inventory.
- tmux needs a standard Homebrew install and the default local socket. Bindy checks the server process ID, pane ID and terminal device, then verifies the selection. Custom sockets, remote sessions and nested multiplexers are unsupported.
- Bindy uses local process names, terminal devices and working directories to match clients. It never reads terminal buffers or types into a shell.

### Optional VS Code extension

For local macOS windows, you can install the included [Bindy Terminal extension](../src/vscode-bridge). It uses the [VS Code terminal API](https://code.visualstudio.com/api/references/vscode-api#Terminal). You choose whether to install it. No extension is needed to open VS Code itself.

With Bindy installed in Applications, quit VS Code and run

```sh
bridge="/Applications/Bindy.app/Contents/Resources/app/src/vscode-bridge"
destination="$HOME/.vscode/extensions/bindy-local.bindy-terminal-0.1.0"
test -f "$bridge/extension.cjs" && mkdir -p "$HOME/.vscode/extensions" && \
  test ! -e "$destination" && ln -s "$bridge" "$destination"
```

For a source checkout use `bridge="$PWD/src/vscode-bridge"` from the repository root. Restart VS Code, create a **new** integrated terminal and launch your agent there. The extension tags new terminals with its process ID. A private local socket in `~/.bindy` accepts only terminal device names. The extension checks the shell process ID and asks VS Code to show the one matching terminal. VS Code controls which editor window comes forward. Remote windows are unsupported.

To uninstall, quit VS Code and remove only the extension link you created.

```sh
destination="$HOME/.vscode/extensions/bindy-local.bindy-terminal-0.1.0"
test -L "$destination" && unlink "$destination"
```
