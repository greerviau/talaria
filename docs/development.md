# Develop Talaria

Use Node 22.18 or later in the Node 22 series, npm, Python 3 and uv.
Run `npm ci` to install the dependencies.

## Run the app

Start the development servers with an in-memory database and a disposable password.

```sh
export TALARIA_PASSWORD_HASH="$(node --input-type=module -e "import {hashPassword} from './server/src/auth.ts'; console.log(await hashPassword('local-demo'))")"
npm run dev
```

Sign in with `local-demo`.
Without a paired gateway, messages stay in Working.
Use the production build to test offline mode and notifications.

The server listens on loopback port 7720.
Vite forwards requests under `/api`.
The [plugin protocol](protocol.md) describes the gateway connection.

## Run the checks

CI runs these commands and the [gateway tests](#run-the-gateway-tests).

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

## Run the gateway tests

Clone [Hermes v0.23.2](https://github.com/NousResearch/hermes-agent/tree/v0.23.2) into a scratch directory.
Set `HERMES_SRC` to that directory and run these commands from the Talaria root.

```sh
(cd "$HERMES_SRC" && uv sync --locked --python 3.14)
PYTHONPATH=plugin "$HERMES_SRC/.venv/bin/python" -m unittest discover -v -s plugin/tests -p 'live*.py'
```

The tests start a gateway in a temporary home.
A local model stub answers the requests, so the tests need no account or API key.

## Update the README screenshots

The browser tests capture synthetic conversations from the production build.

```sh
npm run build
export CAPTURE_DIR="$(mktemp -d)"
npm run browser -- e2e/screenshots.spec.ts
cp "$CAPTURE_DIR/desktop.png" "$CAPTURE_DIR/inbox.png" docs/screenshots/
```
