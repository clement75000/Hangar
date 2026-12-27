# Hangar

Installs, updates and runs the apps of your own GitHub repositories, private or public, on Windows. It starts with Sim Pilot and Flight Studio. It is a personal tool, made for one computer: the code is public, support is not promised.

## Install

1. Open the [latest release](https://github.com/clement75000/Hangar/releases/latest) and download `hangar-<version>-win-x64.zip`.
2. Right-click the zip, choose **Properties**, tick **Unblock** if it is there, then unzip it into a folder of its own, for example `%LOCALAPPDATA%\Programs\Hangar`.
3. Run `Hangar.exe`. It adds itself to the Start menu and keeps itself up to date.
4. Only for a private repository: in **Settings**, save a GitHub token. The steps are on the page: a fine-grained token, **Only select repositories**, **Contents: Read-only**, with an end date.

## Use

- **Connect a repository** that has a [`hangar.json`](docs/hangar-json.md). Hangar shows what it will run before you agree.
- **Install, start, update, go back.** The previous version is kept.
- **Pair a tablet or a phone** under **Other devices**: turn it on, scan the code, type the six digits.
- **What it needs** checks the app's tools and installs the ones it can.

Stopping an app or closing Hangar never stops a flight or a recording that is already going.

Hangar keeps everything in `%LOCALAPPDATA%\Hangar`. Sim Pilot keeps its own settings in `%LOCALAPPDATA%\sim-pilot`.

## Develop

Needs Node 24 and pnpm.

```bash
pnpm install
pnpm start          # build and open the window
pnpm test           # core
pnpm e2e            # the real window, with a fake GitHub and a sample app
pnpm dist           # the zip, on Windows
```

Work goes to `main` through pull requests. Every merge publishes a release. See [CLAUDE.md](CLAUDE.md).

## Licence

All rights reserved: the code is public to read, not to copy or reuse. See [LICENSE](LICENSE) and [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).
