# Talaria

Talaria is a self-hosted messaging app for your [Hermes](https://github.com/NousResearch/hermes-agent) agent.
Send a message and leave.
Your inbox shows only the conversations that need you, and your phone gets a notification when one does.

<table>
  <tr>
    <td width="77%"><img src="docs/screenshots/desktop.png" alt="Talaria on a desktop, with the inbox beside an open conversation"></td>
    <td width="23%"><img src="docs/screenshots/inbox.png" alt="The Talaria inbox on a phone"></td>
  </tr>
</table>

- Inbox: Hermes replied, asked something or failed, and it's your turn.
- Working: Hermes is busy.
- Done: you finished with it. It stays searchable.

Talaria is a web app you can install on your phone or computer.
Its server runs next to Hermes, and you reach it over Tailscale.

## Install

You need a Linux host with systemd, Hermes 0.23.2, Node 22.18 or later in the Node 22 series, and Tailscale.

### Ask Hermes to set up Talaria for you

Paste this into a chat with Hermes:

```text
Set up Talaria on this machine. Clone https://github.com/greerviau/talaria,
read docs/install.md, check the requirements and build it. Don't run the
installer: it asks for my password and restarts your gateway. When the build is
ready, give me the exact install and Tailscale commands to run in a terminal.
```

### Install it yourself

Run these commands on the Hermes host, as the user that runs Hermes:

```sh
git clone https://github.com/greerviau/talaria.git
cd talaria
npm ci
npm run build
node dist/talaria.js install
```

The installer asks you to choose a password and restarts the Hermes gateway.
When it finishes, make Talaria available on your tailnet:

```sh
tailscale serve --bg --https=443 http://127.0.0.1:7720
```

Open the HTTPS address that Tailscale prints, sign in and send a message.

## Documentation

- [Install, update, troubleshoot and remove](docs/install.md)
- [Development](docs/development.md)
- [Plugin protocol](docs/protocol.md)
- [Publish a release](docs/releases.md)
- [Design](design/README.md)

## License

[MIT](LICENSE)
