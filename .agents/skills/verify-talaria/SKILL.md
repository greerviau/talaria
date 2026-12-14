---

name: verify-talaria
description: Verify Talaria's PWA with its production build and an isolated local server.
---

## Launch

Use Node 22.18 or later in the Node 22 series. Run npm ci, npm run build and
npx playwright install chromium --only-shell on a development machine.

    export CAPTURE_DIR="$(mktemp -d "${TMPDIR:-/tmp}/talaria-evidence.XXXXXXXX")"
    npm run browser -- e2e/screenshots.spec.ts --trace on --output="$CAPTURE_DIR/traces" >"$CAPTURE_DIR/browser.log" 2>&1 &
    runner=$!
    echo "$runner"
    wait "$runner"

Each Playwright test starts its own server on a free loopback port with
a new in-memory database and a random password. Independent runs can share
a build with separate output directories. The fixture feeds synthetic
events at the Hermes boundary. No live gateway or user account is needed.

## Doctor

Run node dist/talaria.js version and compare with the root package version.
In the trace, check the port against server.port from the fixture. The
session must load and signIn must reach the new conversation field on that
origin. The production files come from dist/web in the same checkout.

## Drive

Run the specs in features/README.md with the same capture and trace options.
Use signIn and capture from e2e/fixture.ts. Assert both the rendered state
and the resulting messages or prompts through server.core.

## Evidence

Keep the browser log, traces and screenshots in CAPTURE_DIR. Open a trace
with npx playwright show-trace followed by the zip path. Keep these files
private since traces can contain test credentials.

## Cleanup

Playwright closes the browser and the fixture closes its server. Check the
runner exit status and confirm the evidence remains. If interrupted, verify
the recorded PID and its command before stopping only that run.
