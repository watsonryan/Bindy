# Review Claude Code requests in Bindy

**Upgrading from 0.4** · Existing alerts and reviews still work. To track working sessions and failures, reinstall your existing mode with `bindyctl setup install claude` or `bindyctl setup install claude-interactive`, then restart Claude Code. This adds UserPromptSubmit and StopFailure. Bindy discards the prompt text.

Interactive review is optional. Use Claude Code 2.1.335 or newer on macOS or Linux for the [Interrupt hook](https://code.claude.com/docs/en/hooks#interrupt). You can keep using your normal terminal and project.

## Enable review

Run this command from the Bindy checkout in the same account and environment you use for Claude Code.

```sh
npm run setup -- install claude-interactive
```

Restart Bindy and Claude Code. Review the configured commands in Claude Code’s `/hooks` screen. Only enable commands pointing at the Node executable and Bindy checkout you trust. The setup command uses your selected Claude profile (`CLAUDE_CONFIG_DIR`, otherwise `~/.claude`). It backs up changed existing settings and preserves unrelated hooks.

- **Answer a question.** Select one offered option for each question, then choose **Send reply**. No option is chosen for you.
- **Review a Bash command.** Check the command and working directory. **Approve once** applies only to this request. **Deny** declines this request. Bindy never saves a permission rule or changes Claude’s permission mode.
- **Use terminal** releases the waiting hook without a decision, so Claude Code can continue its ordinary prompt flow. **Later** hides the card while its timer continues.

A synchronous hook can wait up to 55 seconds. If Bindy is unavailable, the hook expires, or the connection closes before you choose, Bindy returns no decision. Claude Code’s normal checks still apply. An interrupt or session end closes pending cards for that session. If you already responded elsewhere, rely on the original terminal for the outcome.

A **Reply sent to hook** receipt means the helper wrote the selected response to its output. Claude Code and other installed hooks can still affect what happens. Check the original terminal after uncertain delivery. Bindy never retries a decision.

## Supported requests

| Claude Code event | Bindy behavior |
| --- | --- |
| [PreToolUse for AskUserQuestion](https://code.claude.com/docs/en/hooks#tools-that-require-user-interaction) | One to four single-choice questions with two to four options each. The hook returns the original questions with an `answers` map in `updatedInput`, using the exact selected labels. |
| [PermissionRequest for Bash](https://code.claude.com/docs/en/hooks#permissionrequest-decision-control) | A foreground, single-line Bash command with an absolute working directory. Only an explicit one-time allow or deny decision is returned. |
| [Interrupt](https://code.claude.com/docs/en/hooks#interrupt) and [SessionEnd](https://code.claude.com/docs/en/hooks#sessionend) | Cancel outstanding reviews. These hooks never make decisions. |
| Other tools, multiple selections, free text, background execution, sandbox overrides, unfamiliar or sensitive payloads | Use the original terminal. Bindy may show a passive preview when available. |

Review supports top-level sessions in default, manual, plan and acceptEdits modes. Claude Code decides when a permission prompt is required. Bindy cannot force a prompt for an already allowed command.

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
