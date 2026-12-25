# hangar.json

This file makes a repository installable by Hangar. Put it at the root of the repository **and** at the root of the release zip. Hangar reads the first one when you connect the repository and before each install. It runs an installed build with the one from its zip.

```json
{
  "schema": 1,
  "id": "sim-pilot",
  "name": "Sim Pilot",
  "description": "Plan, fly and film flights in Microsoft Flight Simulator.",
  "asset": "sim-pilot-*-win-x64.zip",
  "run": {
    "command": "python/python.exe",
    "args": ["-B", "app/app.py", "--no-open", "--port", "{port}", "--repo", "{folder:flights}"],
    "env": { "PYTHONUNBUFFERED": "1" },
    "path": ["python"],
    "port": 4391,
    "ready": { "output": "^Open:\\s+(http://127\\.0\\.0\\.1:\\S+)" }
  },
  "pairing": { "path": "/api/lan", "port": 4392 },
  "folders": [{ "id": "flights", "label": "Flights folder" }],
  "needs": ["claude-code", "plugin:media@clement75000/Claude-Skills", "ffmpeg?", "msfs?"]
}
```

| Field         | Meaning                                                                                                                                                                            |
| ------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`          | Lowercase letters, digits and dashes. Never change it: Hangar refuses a zip whose `id` is not the repository's.                                                                    |
| `asset`       | The release file to install. `*` stands for the version.                                                                                                                           |
| `run.command` | The program to start, inside the zip, with forward slashes. It must be signed, or Smart App Control may block it: the official `node.exe` and `python.exe` are.                    |
| `run.args`    | Its arguments. `args` and `env` may hold `{port}`, `{build}` (the unpacked zip), `{data}` (a folder that survives updates) and `{folder:<id>}`.                                    |
| `run.cwd`     | The folder to start in, inside the zip. The zip's root when left out.                                                                                                              |
| `run.path`    | Folders of the zip added to `PATH`. Tools the computer already has come first.                                                                                                     |
| `run.port`    | The usual port. The person can choose another one.                                                                                                                                 |
| `run.ready`   | How Hangar knows the app is up. Either `output`, a pattern for the line that gives the address (its first group), or `health`, a path that answers 2xx. Only local addresses open. |
| `pairing`     | For an app a tablet or a phone can use. See below.                                                                                                                                 |
| `folders`     | Folders the person chooses before the first start.                                                                                                                                 |
| `needs`       | `claude-code`, `ffmpeg`, `node`, `git`, `gh`, `msfs`, or `plugin:<plugin>@<owner>/<repo>` for a Claude Code plugin. A `?` at the end makes one optional.                           |

A field Hangar doesn't know is an error. It never runs an install command from this file: it has its own for each entry of `needs`.

The marketplace of a `plugin:` need must be named after its repository in lowercase (`Claude-Skills` is `claude-skills`).

## Releases

- **Stable** is the repository's latest release. Its tag is `v1.2.3`.
- **Development** is a prerelease with the fixed tag `dev-build`, which the app's CI moves to the newest commit and refreshes.

Each holds one zip named like `asset`. GitHub gives every release file a SHA-256 checksum, and Hangar refuses a download that doesn't match it.

## Pairing

Hangar shows the address, the QR code, the pairing code and the paired devices, and opens Windows Firewall for `pairing.port`. The app does the rest: it listens on the network, checks the codes and keeps the devices.

Hangar opens the app's address the way the browser does, keeps the cookies it is given, and calls `pairing.path` with them and an `Origin` header:

| Request                                          | What the app does                |
| ------------------------------------------------ | -------------------------------- |
| `GET`                                            | Answers with the view below      |
| `PUT {"on": true}` or `{"on": false}`            | Lets devices in, or not          |
| `POST {"code": true}`                            | Makes a new code                 |
| `POST {"remove": "<id>"}` or `{"remove": "all"}` | Forgets a device, or all of them |

```jsonc
{
  "on": true,
  "port": 4392, // the port devices use now
  "error": null, // or what is wrong, in words
  "addresses": ["http://192.168.1.20:4392/"],
  "code": { "digits": "123456", "until": 1798230000 }, // or null; seconds since 1970
  "devices": [{ "id": "ab12", "name": "iPad, Safari", "at": 1798220000, "seen": 1798229000 }],
}
```

An error is any other status, with `{"error": "what is wrong"}`. These requests must work from this computer only: a paired device must not be able to pair or remove others.

## Stopping

**Stop**, an update and closing Hangar end `run.command` itself, at once, and nothing it started. Work that must go on, such as a recording, belongs in a process of its own that the app finds again when it starts.
