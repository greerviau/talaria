# Install Talaria

Build on a development machine with Node 22.18 or later in the Node 22 series.

```sh
npm ci
npm run build
```

Copy the entire `dist` directory to the Linux host that runs Hermes. Keep `talaria.js`, `web/` and `plugin/talaria/` together.

## Set up the service

Use the account that runs the Hermes gateway. The host needs Node 22.18 or later in the Node 22 series, systemd user services, Hermes 0.23.2 and Tailscale. If you use a custom `HERMES_HOME`, export it before each install or uninstall. Wait for active Hermes turns to finish because setup restarts the gateway.

From the directory that contains `dist`, run the installer in a terminal.

```sh
node dist/talaria.js install
```

Enter the password you will use to sign in. The installer enables user lingering so the service starts at boot. It installs the plugin under `~/.hermes/plugins/platforms/talaria`, adds it to `plugins.enabled` in `config.yaml` and sets its connection and owner in `.env`.

Talaria listens on `127.0.0.1:7720`. To make it available on your tailnet, run the command the installer prints.

```sh
tailscale serve --bg --https=443 http://127.0.0.1:7720
```

Open the HTTPS address that Tailscale reports. Sign in and send a message. A reply from Hermes confirms that the plugin connected.

If setup fails, check the service and its logs.

```sh
systemctl --user status talaria.service
journalctl --user -u talaria.service -n 50
```

## Update or remove Talaria

To update, run `node dist/talaria.js install` from the new build. It replaces the server, web app and plugin. The database (`talaria.db`), password hash and pairing secret (`server.env`) stay in `~/.local/share/talaria/`.

To remove the service and plugin, run the following command.

```sh
node dist/talaria.js uninstall
```

Press Enter to keep conversations, signed-in devices and credentials for a future install. Answer `yes` to delete them. Uninstall leaves user lingering and Tailscale Serve settings in place.
