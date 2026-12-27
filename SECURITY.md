# Security and privacy

## Report a concern privately

For a possible security issue, open [Bindy’s Security tab](https://github.com/watsonryan/Bindy/security) and choose **Report a vulnerability** if available. If the option is missing, open a public issue asking for a private contact channel. Leave the technical details out of the public issue.

In the private report, include the affected version, OS, installation method, expected behavior, observed impact and a minimal reproduction using invented data. Omit credentials, session IDs, private source code, transcripts and full settings files.

If a reply may have gone to the wrong session, stop sending decisions through Bindy. Check the original terminals before retrying. Quit Bindy and use the [removal steps](docs/guide.md#remove) to disconnect its hooks if needed.

## What to review before enabling Bindy

- **Installation.** The macOS beta uses an ad-hoc signature and lacks Apple notarization. Keep [macOS security protections](https://support.apple.com/en-us/102445) enabled. If the package is blocked, use reviewed source or wait for a notarized release.
- **Hooks.** Setup writes commands into the selected CLI’s user settings and backs up existing files it changes. Review the paths and commands in the CLI before trusting them. Run only copies of Bindy that you control.
- **Terminal actions.** Passive notifications can come from other programs running under your account. Check the destination and full scope before responding to an interactive request. An approval can allow work in the original session. For uncertain delivery, inspect that session before taking further action.
- **Private data.** Commands, paths, questions and patches may appear over other windows. The inbox and drafts live in memory. The last 50 alert previews are in memory until cleared or the app quits. Preferences, muted folder names and hashed identifiers, and hook backups persist on disk. CLI tools may store history and send prompts or project context to their providers. Quick ask uses the CLI you select.
- **Screen sharing.** Quit Bindy before sharing sensitive work, or use the [private launch option](docs/guide.md#settings-and-privacy) to hide alert previews and disable interactive review. Hiding the idle paperclip still allows new alerts to appear.

See the [user guide](docs/guide.md) and [Claude Code review guide](docs/claude.md) for configuration and limitations.
