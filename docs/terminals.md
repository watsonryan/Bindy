# Returning to your terminal

On macOS, use the terminal button on an alert. Its label tells you whether Bindy can try to select a particular tab or pane, or can only open the app. You can also enable focused-pane silencing in Settings. When Bindy can confirm you are looking at the source, it suppresses all alerts from that pane, including questions and approvals.

| Terminal | What a click does | When an alert can stay quiet |
| --- | --- | --- |
| [iTerm2](https://iterm2.com/documentation-url-scheme.html) | Reveals the session. For Codex, Bindy also checks the project to handle stale session IDs. | The matching session is visible and frontmost. |
| Apple Terminal | Selects the tab with the matching terminal device and brings its window forward. | The same tab is selected in the visible front window. |
| [Ghostty](https://ghostty.org/docs/features/applescript) | Focuses the matching terminal. Older scripting versions can match a unique working folder on a click. | Ghostty exposes the [terminal device](https://github.com/ghostty-org/ghostty/blob/main/macos/Ghostty.sdef) and reports that pane focused in the front window. |
| [WezTerm](https://wezterm.org/cli/cli/activate-pane.html) | Activates a local pane through its CLI and opens WezTerm. | Exactly one [GUI client](https://wezterm.org/cli/cli/list-clients.html) reports the matching pane focused and WezTerm is frontmost. |
| [tmux](https://man.openbsd.org/tmux) | Selects the window and pane on the local default server. Bindy can also bring forward an identifiable iTerm2 or Apple Terminal host. With other hosts, switch back to the terminal app yourself. | The pane and window are active and the attached client is in the focused iTerm2 or Terminal tab. |
| VS Code | Opens VS Code. The optional extension below also selects the integrated terminal. | Alerts stay on. An active terminal could be behind the editor. |

**If the button cannot find your session**, make sure the agent is still running in the original project. The new integrations look for one foreground Codex or Claude Code process in that directory. Several clients in the same folder can make the match ambiguous. A private alert or a hook without usable terminal metadata may offer only the app. Linux and Windows have no terminal navigation or automatic focus silencing.

macOS may ask for Automation access for iTerm2, Terminal or Ghostty. Review permissions in **System Settings → Privacy & Security → Automation**. If access is unavailable or the 600 ms focus check times out, the alert stays visible. A passive check never switches apps or tabs.

### Requirements

- Ghostty needs macOS AppleScript support. Enable scripting if you disabled it in Ghostty.
- WezTerm needs its CLI inside `/Applications/WezTerm.app` or a standard Homebrew bin directory. The CLI inventory can include window titles. Bindy uses pane metadata and discards the inventory.
- tmux needs a standard Homebrew install, the default local socket and one attached client. Bindy checks the server process ID, pane ID and terminal device again before selecting. Custom sockets, remote sessions and nested multiplexers may lack a usable target.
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
