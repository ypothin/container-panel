# Container Panel

[![CI](https://github.com/ypothin/container-panel/actions/workflows/ci.yml/badge.svg)](https://github.com/ypothin/container-panel/actions/workflows/ci.yml)
[![GNOME Shell](https://img.shields.io/badge/dynamic/json?url=https%3A%2F%2Fraw.githubusercontent.com%2Fypothin%2Fcontainer-panel%2Fmaster%2Fmetadata.json&query=%24%5B%27shell-version%27%5D&label=GNOME%20Shell&color=4a86cf&logo=gnome&logoColor=white)](metadata.json)
[![Release](https://img.shields.io/github/v/release/ypothin/container-panel?include_prereleases&sort=semver)](https://github.com/ypothin/container-panel/releases)
[![License](https://img.shields.io/github/license/ypothin/container-panel)](LICENSE)
[![Last commit](https://img.shields.io/github/last-commit/ypothin/container-panel)](https://github.com/ypothin/container-panel/commits/master)

A GNOME Shell extension to manage your **Podman** and **Docker** containers from the top bar:
see what is running and how much it uses, and start, stop, open a shell or read the logs in two
clicks.

<p align="center">
  <img src="docs/screenshot-menu.png" alt="The extension's menu: a compose project &quot;shop&quot; unfolded with its db and web services, CPU and RAM stats, and the web container's actions" width="360">
</p>

## Features

**Overview**
- Top bar icon with the number of running containers.
- The list updates **in real time**. The menu stays open while things change.
- A dot shows the state at a glance: green (running), yellow (paused, or health check starting),
  orange (unhealthy), grey (stopped), empty ring (never started).
- For each container: state, image, uptime, health (health check), published ports.
- Podman and Docker side by side when both are present.

**Resources**
- CPU and memory on each running container. Its submenu adds the process count and network traffic.
- As in `docker stats`, 100 % means one full core.
- Stats are only requested **while the menu is open**.

**Actions**
- Start, stop, restart, pause or resume.
- Open a shell in the container, or follow its logs, in your terminal.
- Open a published port in the browser.
- Copy the container ID.
- **Remove** a stopped container, after confirmation. The dialog says what is lost (files changed
  inside the container) and what is kept (the image, named volumes). A checkbox, unticked by default,
  also removes its anonymous volumes. A running container has no such action: stop it first. If
  another container depends on it (`--requires`), Podman refuses and the message names the one to
  remove first.

**Images and volumes**
- Two submenus at the bottom of the menu, with the count and total size.
- Each image or volume shows its size and the containers using it, stopped ones included.
- What no container uses can be removed: a first click on the trash button turns it into "Remove?",
  a second click within 4 seconds confirms. Nothing is ever forced: an image or volume still in use
  has no button, and the engine would refuse anyway.
- Removing a tagged image removes that tag. The image itself goes when it was its last tag.

**Notifications**
- A container **stops unexpectedly**: a crash (exit code other than 0 or a stop signal), or killed
  for lack of memory. The notification offers **Show logs** and **Restart**.
- A container **stays unhealthy** for 20 s. A database failing a few checks while it starts triggers
  nothing.
- Stops requested from the extension are never reported. A container crashing in a loop is reported
  at most once every 2 minutes.

**Compose projects and pods**
- Containers are grouped by compose project (docker compose or podman-compose) and by Podman pod.
- For each group: running count (`2/3`) and summed stats. Click the header to fold or unfold it.
- The ▶ and ■ buttons start or stop the whole group **in dependency order**. On start, the extension
  waits for a database to be "healthy" before starting the application that depends on it. Stopping
  goes in reverse order.
- Services are shown under their compose service name. The pod's technical "infra" container is hidden.

## Requirements

- **GNOME Shell 46 to 51** (tested on each: 46.10, 47.10, 48.8, 49.10, 50.6, 51.1).
- **Podman 4 or later** (rootless or rootful), and/or **Docker**.
- **The engine's API must be reachable through its socket**:
  - Rootless Podman: `systemctl --user enable --now podman.socket`. The extension also offers a button for it.
  - Docker: be in the `docker` group, or use rootless Docker.
- A terminal for the shell and logs. Ptyxis by default, configurable in the preferences.

The extension looks for sockets in this order: `$DOCKER_HOST` (if it points to a Unix socket),
`$XDG_RUNTIME_DIR/podman/podman.sock`, `$XDG_RUNTIME_DIR/docker.sock`, `/var/run/docker.sock`,
then `/run/podman/podman.sock`.

## Installation

### From source

```bash
git clone https://github.com/ypothin/container-panel.git
cd container-panel
tools/install-dev.sh
```

The script creates a link in `~/.local/share/gnome-shell/extensions/` and compiles the settings
schema. Then **log out and back in**: on Wayland, GNOME Shell only loads a new extension when the
session starts. Then enable it:

```bash
gnome-extensions enable container-panel@ypothin.github.io
```

### From a package

```bash
tools/pack.sh                                   # creates dist/container-panel@ypothin.github.io.shell-extension.zip
gnome-extensions install --force dist/container-panel@ypothin.github.io.shell-extension.zip
```

Then log out, log in and `gnome-extensions enable`, as above.

## Usage

- **Click the icon** to open the list. Running containers come first.
- **Click a container** to see its details and actions.
- **Click a group header** to fold or unfold it. The ▶ and ■ buttons act on the whole group.
- During an action, the container says what is going on: "stopping…", or "waiting for db…" while
  it waits for a dependency.
- If something fails, a notification explains why, for example "mig exited with code 3".

## Preferences

Open them from the menu (**Preferences**) or with `gnome-extensions prefs container-panel@ypothin.github.io`.

| Setting | Effect | Default |
|---|---|---|
| Container engine | Engines shown: every one found, Podman only or Docker only | Auto |
| Top bar icon | Top bar icon, among several drawings or the one from your icon theme | Vertical container |
| Show stopped containers | Also list stopped containers | On |
| Container stopped unexpectedly | Notify crashes and out-of-memory kills | On |
| Container became unhealthy | Notify a container unhealthy for 20 s | On |
| Terminal command | Terminal started for the shell and logs, called as `<terminal> -- <command>` | `ptyxis` |

## Resources and privacy

- The extension only talks to the engine's **local socket**: no network access, no data sent anywhere.
- **Nothing is polled while idle.** Changes come through the engine's event stream, and the list is
  only read again when an event changes it.
- Stats are only requested while the menu is open, once every 2 s.
- Images and volumes are read each time the menu opens (four requests per engine), not continuously.
- If the engine stops, the extension reconnects by itself. It retries after 1 s, then waits a little
  longer after each failure, up to 30 s. It also retries at once each time the menu opens.

## Troubleshooting

| Symptom | Solution |
|---|---|
| "No container engine reachable" | The socket is not active: `systemctl --user enable --now podman.socket`, or the "Enable Podman socket" button in the menu |
| Docker does not show up | Check access to the socket: `docker ps` must work without `sudo` (`docker` group) |
| The extension does not show up after installing | Log out and back in (Wayland), then `gnome-extensions enable …` |
| "Open shell" or "Follow logs" opens nothing | Set the terminal in the preferences. It must accept `-- <command>` (Ptyxis, GNOME Console, GNOME Terminal) |
| A code change is not taken into account | GNOME Shell keeps the code in memory: log in again, or test with `tools/run-nested.sh` (see Development) |
| Anything else | The logs: `journalctl -f -o cat /usr/bin/gnome-shell` |

**Known limitations**
- For a **podman-compose** project, `depends_on` "healthy" conditions are not recorded on the
  containers. "Start all" therefore only waits for dependencies to be started.
- The compose option `restart: true` is not handled. It restarts dependent containers when a
  dependency restarts.
- A `docker stop` or `podman stop` run from the command line, on an application that exits with an
  error code on SIGTERM, is reported as a crash. Stops from the extension are not.
- While the menu is open, the uptime text ("Up 5 minutes") is not updated. It is refreshed each time
  the menu opens.

## Languages

The interface is available in **English** (source language) and **French**. It follows your
session's language. Status texts written by the engine itself ("Up 3 hours", "Exited (0) 5 minutes
ago") stay in English.

## Development

### Architecture

Two structuring choices: the extension talks to the engines through the **Docker-compatible REST
API over their Unix socket** (one client for Podman and Docker, no CLI parsing, live events), and
"start all / stop all" follows the **dependency order** that docker compose and podman-compose
record on the containers.

```
extension.js            enable() / disable()
prefs.js                preferences (libadwaita)
po/                     translations (gettext)
backend/
  client.js             Docker-compatible API over a Unix socket (libsoup 3)
  detect.js             socket discovery, podman.socket activation
model/
  store.js              live state: /events stream → list read again → 'changed' signal
  stats.js              CPU/RAM stats, only while the menu is open
  grouping.js           grouping by compose project / pod
  dependencies.js       reading dependencies, start waves
  groupRunner.js        start all / stop all in dependency order
  alerts.js             what deserves a notification (crash, memory, unhealthy)
  resources.js          rows of the images and volumes submenus
  ports.js              browser link for a published port (IPv6, UDP)
ui/
  indicator.js          top bar button and menu
  containerItem.js      a container's row and its submenu
  groupItem.js          header of a compose project or pod
  notifier.js           GNOME notifications with actions
  removeDialog.js       confirmation before removing a container
  resourcesMenu.js      images and volumes submenus
  style.js              shared opacities
icons/                  symbolic top bar icons
schemas/                GSettings schema
```

`backend/` and `model/` import nothing from GNOME Shell: they can be tested with plain `gjs`.

### Testing without logging out

```bash
sudo dnf install mutter-devkit   # once
tools/run-nested.sh              # GNOME Shell in a window, with the current code
tools/run-nested.sh --reset      # same, starting from default settings
```

To run the end-to-end test on another GNOME version, give a Fedora image (Fedora 40 = GNOME 46,
41 = 47, 42 = 48, 43 = 49, 44 = 50): the Shell then runs in a container, against your Podman.

```bash
CP_SHELL_IMAGE=fedora:40 tests/run-headless.sh   # GNOME 46
```

Close the window and run it again to test the latest code. This windowed Shell keeps its settings
in a separate dconf database (`~/.config/dconf/container_panel_nested`): your session is not changed.

### Translations

Strings are extracted with gettext into `po/container-panel.pot`. Each language has its own
`po/<language>.po` file.

```bash
tools/update-po.sh      # after changing strings: updates the .pot and every .po
tools/compile-po.sh     # compiles into locale/ (also done by install-dev, run-nested and pack)
```

To add a language:
`msginit --locale=de_DE.UTF-8 --input=po/container-panel.pot --output=po/de.po`, then translate the file.

### Linting

ESLint checks the code with its recommended rules, adapted to GJS (configuration in
`eslint.config.js`). It needs Node.js, used for development only: nothing from Node goes into the
extension.

```bash
npm install        # once: installs ESLint into node_modules/
npm run lint
```

### Tests

```bash
gjs -m tests/grouping.js                   # unit tests: grouping
gjs -m tests/dependencies.js               # unit tests: dependencies and waves
gjs -m tests/alerts.js                     # unit tests: notification detection
gjs -m tests/resources.js                  # unit tests: images and volumes
gjs -m tests/ports.js                      # unit tests: port links
gjs -m tests/smoke.js [--events 30]        # client against the real engine (and event stream)
gjs -m tests/store.js 30                   # prints every store change
gjs -m tests/stats.js 10                   # stats of the running containers
gjs -m tests/runner.js start|stop PROJECT  # starts / stops a compose project, with a timeline
tests/run-headless.sh                      # end-to-end test in an isolated headless GNOME Shell
```

`tests/run-headless.sh` starts a GNOME Shell without a screen, with its own D-Bus bus, dconf and
extensions folder. A test extension (`tests/harness@container-panel`) drives the real menu in it:
actions, groups, dependencies, notifications, images and volumes, removal, disabling and enabling
again. The script creates test containers on the local Podman; remove them afterwards:

```bash
podman rm -f cp-test cp-demo-web-1 cp-demo-db-1 cp-dc-web-1 cp-dc-mig-1 cp-dc-db-1 \
  cp-crash cp-oom cp-unh cp-term cp-vol-ctr cp-rm-app cp-rm-db
podman volume rm cp-vol-used cp-vol-unused
```

### Continuous integration and releases

GitHub Actions (`.github/workflows/`) run in a Fedora 45 container, which ships GNOME Shell 51:

- **CI** (every push and pull request): `tools/ci.sh`, i.e. lint, unit tests, shell scripts,
  strict schema compilation, translations (complete, template matching the code) and package build.
  The package is attached to the run as an artifact. Run `tools/ci.sh` locally for the same result.
- **Release** (on a `v*` tag): the same checks, then a GitHub release with the package attached.
- **Dependabot** keeps the actions and ESLint up to date, once a month.

The tests that need a running engine (`tests/run-headless.sh`, `tests/smoke.js`…) are not run by the CI.

To publish a version: set `version-name` in `metadata.json`, commit, then

```bash
git tag v0.2.0 && git push origin v0.2.0
```

The release fails if the tag does not match `version-name`.

## Roadmap

- [x] Real-time list, actions, ports, shell and logs
- [x] CPU and RAM stats
- [x] Compose / pod grouping, start and stop in dependency order
- [x] Notification when a container stops unexpectedly or stays unhealthy
- [x] French translation (and English, the source language)
- [x] Images and volumes: size, usage, removal of what is unused
- [x] Container removal with confirmation
- [ ] Publication on extensions.gnome.org

## License

[GNU GPL version 2 or later](LICENSE) (`GPL-2.0-or-later`), like GNOME Shell.

The extension is free software, at no cost: you may use, study, change and redistribute it. A
changed version you distribute must stay under the same license, with its source code.
