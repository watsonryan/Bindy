# Review Claude Code requests in Bindy

Open **Sessions** to find running Claude Code terminals, including ones started before Bindy. Discovery uses the current profile’s `sessions` directory and checks the process and working directory. It works without notification hooks when Claude Code publishes compatible local session metadata. On macOS, **Terminal ↗** can select the corresponding tmux pane. If a session is missing, check that both programs use the same `CLAUDE_CONFIG_DIR` and click **Refresh**.

Discovery doesn’t read transcripts or recreate pending questions. Install hooks for new alerts and enable interactive review to answer supported requests. **Send to session** and **Open chat** remain available for connected Codex chats only.

**Upgrading from 0.4** · Existing alerts and reviews still work. To track working sessions and failures, reinstall your existing mode with `bindyctl setup install claude` or `bindyctl setup install claude-interactive`, then restart Claude Code. This adds UserPromptSubmit and StopFailure. Bindy discards the prompt text.

Interactive review is optional. Use Claude Code 2.1.335 or newer on macOS or Linux for the [Interrupt hook](https://code.claude.com/docs/en/hooks#interrupt). You can keep using your normal terminal and project.

## Enable review

Run this command from the Bindy checkout in the same account and environment you use for Claude Code.

```sh
npm run setup -- install claude-interactive
```

Restart Bindy and Claude Code. Review the configured commands in Claude Code’s `/hooks` screen. Only enable commands pointing at the Node executable and Bindy checkout you trust. The setup command uses your selected Claude profile (`CLAUDE_CONFIG_DIR`, otherwise `~/.claude`). It backs up changed existing settings and preserves unrelated hooks.

- **Answer a question.** Select an option for each question, or several where marked **Select one or more**. Number keys toggle choices. Choose **Write my own answer** to send text instead of the listed options. **Back to choices** restores your selections. Choose **Send reply** when ready.
- **Review a Bash command.** Check the command and working directory. **Approve once** applies only to this request. **Deny** declines this request. Bindy never saves a permission rule or changes Claude’s permission mode.
- **Use terminal** releases the waiting hook without a decision, so Claude Code can continue its ordinary prompt flow. **Later** hides the card while its timer continues.

A countdown on the card and in Sessions shows how much of the 55-second reply window remains. When time runs out, use the terminal button on the expired card to continue. Bindy sends no decision on timeout, disconnect or interruption. Claude Code’s normal checks still apply.

Question replies close quietly once the helper acknowledges writing the answer. For approvals, **Reply sent to hook** confirms the helper wrote your decision. Claude Code and other installed hooks can still affect the outcome. Check the original terminal after uncertain delivery. Bindy never retries a decision.

## Supported requests

| Claude Code event | Bindy behavior |
| --- | --- |
| [PreToolUse for AskUserQuestion](https://code.claude.com/docs/en/hooks#tools-that-require-user-interaction) | One to four questions with two to four options each. Bindy returns selected labels in option order, joined with commas for multiple selections, or a custom answer up to 2,048 characters. |
| [PermissionRequest for Bash](https://code.claude.com/docs/en/hooks#permissionrequest-decision-control) | A foreground, single-line Bash command with an absolute working directory. Only an explicit one-time allow or deny decision is returned. |
| [Interrupt](https://code.claude.com/docs/en/hooks#interrupt) and [SessionEnd](https://code.claude.com/docs/en/hooks#sessionend) | Cancel outstanding reviews. These hooks never make decisions. |
| Other tools, background execution, sandbox overrides, unfamiliar or sensitive payloads | Use the original terminal. Bindy may show a passive preview with a brief explanation. |

In top-level sessions, Bindy supports questions and Bash review in default, manual, plan and acceptEdits modes. **Auto mode** also supports questions. Claude Code keeps control of Bash decisions in Auto mode.

Claude must use `AskUserQuestion` to open the picker. A numbered list in a chat message has no reply hook. If a question has already opened in the terminal, answer it there. Bindy can handle the next supported question.

## Privacy and routing

Each waiting hook uses a separate Unix socket connection to the resident Bindy app. The directory and socket are private to your account. Bindy binds an opaque ticket to that invocation, so two sessions in the same folder and multiple commands in one session remain separate. The hook validates the selected answer against the original request before returning it to Claude Code. The reviewed command, path, questions and choices stay in memory. Bindy does not read transcripts or log responses.

Keep the app and terminal on the same `BINDY_HOME` (default `~/.bindy`). An unsafe or overlong socket path disables interactive review. Start Bindy with `BINDY_ALERTS_ONLY=1` for alerts alone, or `BINDY_PRIVATE=1` to also hide preview text and project names. Text filters cannot detect every secret. Use private mode when appropriate.

## Change or remove the integration

```sh
npm run setup -- status claude
npm run setup -- install claude
npm run setup -- remove claude
```

The first command checks configuration. Choose the second for passive alerts only, or the third to remove Bindy’s Claude hooks. Installing `both` also selects passive Claude alerts. Restart Bindy and Claude Code after changes.
