# Security

Hangar runs programs from the repositories you connect, with your rights. Connect only repositories whose every writer you trust.

| Risk                                       | What Hangar does                                                                                                                                                |
| ------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Someone gets the token                     | It is encrypted for the Windows account, never shown or logged, and sent only to `api.github.com`. Make it read-only, for a few repositories, with an end date. |
| A repository is replaced by a namesake     | GitHub's numeric id of the repository is kept, and another id is refused.                                                                                       |
| A download is damaged                      | Its SHA-256 must match the one GitHub gives. A file outside the app's folder is refused.                                                                        |
| `hangar.json` asks for too much            | It can only name a program inside the zip and needs Hangar knows. It can't give an install command.                                                             |
| A page takes over the window               | The window is sandboxed, loads nothing remote, and each of its messages is checked.                                                                             |
| Another device on the network uses the app | The app asks for a pairing code. The firewall opens one port, on private and work networks only.                                                                |

## Reporting a vulnerability

Report it privately: on this repository's **Security** tab, choose **Report a vulnerability**. Never open a public issue for it, and never put a token in a report. Fixes go into the newest version only.

## Limits

- The checksum proves the download is the file GitHub holds, not that the GitHub account is safe. Keep two-factor sign-in on.
- `Hangar.exe` is Electron's signed program, but Hangar's own code beside it is not signed. Any program running as you could change it.
- Hangar can't check that a token is read-only. It only warns about classic tokens and about the end date.
- A merge to `main` publishes a release, which installed copies then update to. `main` must stay protected by GitHub's rules: pull requests only, with CI green.
- Never register a self-hosted runner on this repository: it is public, so a stranger's pull request could run code on it.
