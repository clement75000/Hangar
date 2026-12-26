# Hangar

A personal Windows app that installs, updates and runs the apps of GitHub repositories. Electron, React and TypeScript.

- `src/core/`: everything that needs neither Electron nor Windows, with tests next to it.
- `src/main/`: the main process. `computer.ts` runs Windows' tools, `app-process.ts` runs an app.
- `src/renderer/`: the window. Plain CSS in `styles.css`, the only place for colours.
- `src/shared/ipc.ts`: what the window can ask for. The main process checks every message with zod.
- `src/updater/`: replaces Hangar once it has closed.
- `docs/hangar-json.md`: the contract with apps. A test parses its example: change both together.

## Rules

- Branch from `main`, open a pull request to `main`, use Conventional Commits. A merge to `main` publishes a release.
- `pnpm format:check && pnpm lint && pnpm typecheck && pnpm test` must pass; `pnpm e2e` too when `src/main` or `src/renderer` changes. On Linux: `xvfb-run -a pnpm e2e`.
- Never commit a token, an email address or a path of someone's computer.
- The token goes to `api.github.com` only. Nothing shows or logs it, an app's one-time address, or a pairing code.
- `hangar.json` is untrusted input. It never supplies a command that installs something.
- `Hangar.exe` stays byte for byte Electron's own, or Smart App Control blocks it: no icon, no asar, no setup program.
- Stopping an app ends that one process only. A flight or a recording must go on.
- Words in the window: short, plain, sentence case. Yellow on black says where you are, black on yellow is the one main action.
