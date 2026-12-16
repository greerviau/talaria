# Attachments

## Sub-features

File selection, image preview, removal, downloads and files sent by Hermes.

## How to reach it

Open Add attachments in a new conversation or a reply. On a phone, tap Camera to take a photo.
Use Photo library or Choose files for existing files. Open a thumbnail to zoom.
Use the filename to download the original.
Ask Hermes for a file in a conversation. The file arrives as a message below the reply.
Tap anywhere on a received file's card, or on the row below a received image, to download it.

## Driving it

Run npm run browser -- e2e/modern.spec.ts e2e/images.spec.ts e2e/updates.spec.ts.
Check that restored files reach the server once and previews do not download files.
For files sent by Hermes, run the gateway tests in docs/development.md. The browser fixture has no gateway.

## Gotchas

Playwright checks the file input. Verify the system picker separately on Android.
