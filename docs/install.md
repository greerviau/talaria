# Install Talaria

Build on the Linux host that runs Hermes, or on another machine, with Node 22.18 or later in the Node 22 series.

```sh
git clone https://github.com/greerviau/talaria.git
cd talaria
npm ci
npm run build
```

To enable signed updates, follow the [release guide](releases.md) first. Put the verified public key in `dist/release.pub`. Without a key, a fresh install supports manual updates only. Reinstalling keeps the existing key unless you supply a replacement.

If you built on another machine, copy the entire `dist` directory to the Hermes host. Keep `talaria.js`, `web/` and `plugin/talaria/` together.

## Set up the service

Use the account that runs the Hermes gateway. The host needs Node 22.18 or later in the Node 22 series, systemd user services, Hermes 0.23.2 and Tailscale. Wait for active Hermes turns to finish before you install, update or uninstall Talaria. Each command restarts the gateway.

If you use a custom `HERMES_HOME`, export the same path before each command. For a path ending in `profiles/<name>`, the installer restarts that profile's gateway. For a root Hermes home, it selects the default profile even if Hermes saved a different one.

From the directory that contains `dist`, run the installer in a terminal. Hermes can prepare the build from a chat, but you must run this command yourself. The password prompt needs a terminal, and Hermes refuses to restart its gateway from inside the gateway.

```sh
node dist/talaria.js install
```

Enter the password you will use to sign in. The installer enables user lingering so the service starts at boot. It installs the plugin under `~/.hermes/plugins/platforms/talaria`, adds it to `plugins.enabled` in `config.yaml` and sets its connection and owner in `.env`.

Before restarting Hermes, the installer checks that `talaria.service` is active and that its main process answers `http://127.0.0.1:7720/api/health`. If startup fails or Hermes refuses the restart, the installer rolls back its changes.

To make Talaria available on your tailnet, run the command the installer prints.

```sh
tailscale serve --bg --https=443 http://127.0.0.1:7720
```

Open the HTTPS address that Tailscale reports. Sign in and send a message. A reply from Hermes confirms that the plugin connected.

If setup fails, check the service and its logs.

```sh
systemctl --user status talaria.service
journalctl --user -u talaria.service -n 50
```

## Install a signed update from Settings

Open Settings to check for a stable release. Talaria checks at most once a day unless you select Check for updates. Review the release notes and the services that will restart. Select Install update and enter your Talaria password. You can close the app after it shows the queued job.

Talaria waits for you to retry if the gateway has active work or a prompt needs an answer. It restarts Hermes only when the plugin changes. Open Settings on any signed-in device to see the result. Select Reload when the web app offers the new version.

Publishing a release never installs it automatically. The updater leaves Node, Hermes itself, the operating system and Tailscale unchanged.

## Refresh the Android navigation bar color

Chrome updates the installed Android app separately from the web page. If the gesture bar stays green after a Talaria update, open Talaria online and reload it. Keep the phone plugged in and connected to Wi-Fi.

Close Talaria and force stop it in Android Settings. In Chrome, open `about://webapks` and select Update for Talaria. Open Talaria once, then close and force stop it again. Check for Successful under Update Status before reopening it. See [Chrome's manifest update instructions](https://web.dev/articles/manifest-updates).

## Recover an interrupted update

With a release key, the installer enables `talaria-update.path`. It starts a separate user service when a confirmed request appears. The worker stays outside the app directory. A manual installation refreshes the worker and its Hermes executable path.

Plugin changes require a systemd-managed Hermes gateway. A manually started gateway can still receive web and server updates without a restart. Use the manual installer for plugin changes on that setup.

If the worker stops during a switch, it uses the journal to restore the previous files. It takes a temporary SQLite snapshot while Talaria is stopped. Both releases must use the same database schema. Recovery keeps the live database and discards the snapshot after the health check.

The worker retries recovery up to eight times if the gateway is unavailable. If automatic recovery fails, check the log and correct the cause. Wait until Hermes is idle. Retry recovery with the following commands.

```sh
journalctl --user -u talaria-update.service -n 100
systemctl --user start talaria-update.service
systemctl --user status talaria.service talaria-update.path
```

Leave the cutover journal in place until recovery finishes. It blocks writes while the installation is incomplete. If you change Node or Hermes, install a compatible build manually.

## Update or remove Talaria

To update, run `node dist/talaria.js install` from the new build. It replaces the server, web app and plugin. The database (`talaria.db`), password hash and pairing secret (`server.env`) stay in `~/.local/share/talaria/`.

To remove the service and plugin, run the following command.

```sh
node dist/talaria.js uninstall
```

Press Enter to keep conversations, queued deliveries, signed-in devices and credentials for a future install. Answer `yes` to delete them, including the plugin's pending deliveries in `HERMES_HOME/talaria/outbox.db`. Uninstall leaves user lingering and Tailscale Serve settings in place.

If Hermes refuses the restart, the service and plugin stay removed. When the gateway can restart, run the command in the warning with the same `HERMES_HOME`.
