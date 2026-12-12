# Talaria

Talaria is a self-hosted messaging app for your [Hermes](https://github.com/NousResearch/hermes-agent) agent. You send a thought and leave. The app shows only the conversations that need you, and notifies your phone when one does.

![The Talaria inbox on a desktop](design/mockups/desktop-inbox.png)

| Inbox                                          | Conversation                                                 | Approval                                                            |
| ---------------------------------------------- | ------------------------------------------------------------ | ------------------------------------------------------------------- |
| ![Phone inbox](design/mockups/phone-inbox.png) | ![Phone conversation](design/mockups/phone-conversation.png) | ![Approval and question prompts](design/mockups/phone-approval.png) |

Each conversation is in one of three states:

- Inbox: the agent replied, asked something or failed, and it's your turn.
- Working: the agent is busy.
- Done: you finished with it. It stays searchable.

Version 1 is an installable web app, Android first and Mac second, with a small server that runs next to Hermes. You reach it over Tailscale.

The logo, mockups and design tokens are in [design/](design).

[Install or update Talaria](docs/install.md) on the host that runs Hermes.
The installer configures the user service and the platform plugin. It prints
the command to enable HTTPS on your tailnet.

## Development

Use Node 22.18 or later in the Node 22 series, npm, Python 3 and uv.
Run `npm ci`. To try the UI with an in-memory database, start the development
servers with a disposable password.

```sh
export TALARIA_PASSWORD_HASH="$(node --input-type=module -e "import {hashPassword} from './server/src/auth.ts'; console.log(await hashPassword('local-demo'))")"
npm run dev
```

Sign in with `local-demo`. Without a paired gateway, messages stay in Working.
Use the production build to test offline mode and notifications.

The server listens on loopback port 7720. Vite forwards requests under `/api`.
The [plugin protocol](docs/protocol.md) describes the gateway connection.

Run the same checks as CI with the following commands.

```sh
npm run lint
npm run typecheck
npm test
npm run build
npx playwright install chromium --only-shell
npm run browser
uvx ruff@0.17.7 check plugin
uvx ruff@0.17.7 format --check plugin
PYTHONPATH=plugin python3 -m unittest discover -s plugin/tests
```

## License

[MIT](LICENSE). The mockups use Inter, under the SIL Open Font License in [design/source/Inter-LICENSE](design/source/Inter-LICENSE).

## Gateway tests

Clone [Hermes v0.23.2](https://github.com/NousResearch/hermes-agent/tree/v0.23.2)
into a scratch directory. Set `HERMES_SRC` to that directory and run the
following from the Talaria root.

```sh
(cd "$HERMES_SRC" && uv sync --locked --python 3.14)
PYTHONPATH=plugin "$HERMES_SRC/.venv/bin/python" -m unittest discover -v -s plugin/tests -p 'live*.py'
```

The tests start a gateway in a temporary home. A local model stub answers the
requests. The tests need no account or API key.
