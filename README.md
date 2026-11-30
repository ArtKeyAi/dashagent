# Dashagent

Import agent workflows as AI Suites and run them on your own agents (Claude Code, Codex, OpenCode, Antigravity).
Dashagent runs the agent CLIs you've installed and signed in to; it never ships or signs in to one for you.

## Install

### Windows

Run `Dashagent-Setup-<version>-x64.exe`. It installs for your user only, with no admin prompt.

### macOS

Open `Dashagent-<version>-arm64.dmg` and drag Dashagent to Applications. Apple silicon only for now.

### Linux

**Ubuntu, Debian and their derivatives:** use the `.deb`. It adds Dashagent to the app menu, and on Ubuntu 24.04
it sets up what Chromium's sandbox needs.

```bash
sudo apt install ./Dashagent-<version>-amd64.deb
```

**Other distributions:** use the AppImage. Make it executable, then open it.

```bash
chmod +x Dashagent-<version>-x86_64.AppImage
```

It needs FUSE 3, which most desktops install. If it says FUSE is missing, install `fuse3` with your package manager,
or start it with `--appimage-extract-and-run`. An older AppImage that fails with `error loading libfuse.so.2` needs
FUSE 2 instead, or a newer build:

```bash
sudo apt install libfuse2t64
```

(On Ubuntu 22.04 the package is `libfuse2`.)

**Good to know on Linux:**

- **The tray.** Closing the window keeps Dashagent running in the tray, so schedules still fire. Plain GNOME (Fedora,
  Debian) shows no tray icons: Dashagent still keeps running when you close it, so open it again from the app menu,
  and quit from its Settings. The AppIndicator extension adds the tray icon; Ubuntu ships it.
- **Keys** are stored in your system keyring (GNOME Keyring or KWallet). Without one, keys can't be saved, and the
  Keys page says so.

## Build from source

You need Node 24 and pnpm.

```bash
pnpm install
```

```bash
pnpm dev
```

```bash
pnpm dist:linux
```

`pnpm dist:win` and `pnpm dist:mac` build the other installers. They land in `apps/desktop/release`.

## Licence

Apache-2.0. See [LICENSE](LICENSE).
