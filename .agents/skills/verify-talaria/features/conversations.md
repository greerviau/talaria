# Conversations

## Sub-features

Inbox, Working, Done, search, drafts and offline delivery.

## How to reach it

Sign in, send a new message, open its row, reply and mark it done.
Use Search conversations to find it again.

## Driving it

Run npm run browser -- e2e/keyboard.spec.ts e2e/modern.spec.ts e2e/inbox.spec.ts e2e/desktop.spec.ts e2e/offline.spec.ts.
Check the route, transcript and message count after reconnecting.

## Gotchas

Wait for the service worker to control the page before going offline.
The keyboard test simulates a docked keyboard. Check the native opening and closing animation in the installed Android app.
