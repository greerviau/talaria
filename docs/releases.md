# Publish a Talaria release

Use Node 22.18 or later in the Node 22 series on the signing machine. Release
only builds that work with Hermes 0.23.2 and database schema 1. If an update
needs a migration or a runtime change, arrange a manual upgrade.

## Set up the signing key once

Run these commands from the repository root on a machine separate from the
Hermes host. Use a new directory outside the checkout.

```sh
keys="$HOME/.talaria-signing"
node scripts/release.mjs keygen "$keys"
```

Keep the Ed25519 private key `release.key` on the signing machine. Back it up
securely. Use the same key for all releases. Hosts trust the public key from
the manual installation. A new signing key requires a manual trust change.

## Build and verify

Set the root package version to a new stable `X.Y.Z` and commit the change.
Start from a clean checkout of that commit. Run the [development and gateway
checks](development.md#run-the-checks), including a fresh build and browser tests.
Stop if any check fails. Use that same checkout and build for signing.

Write the public release notes in `$HOME/talaria-notes.md`. The app displays
these notes. Tag the tested commit locally, sign the build and verify it offline.

```sh
keys="$HOME/.talaria-signing"
tag="v$(node -p 'require("./package.json").version')"
out="$HOME/talaria-$tag"
notes="$HOME/talaria-notes.md"
git tag "$tag" HEAD
node scripts/release.mjs create "$keys/release.key" "$notes" "$out"
node scripts/release.mjs verify "$keys/release.pub" "$out"
git rev-parse HEAD
```

Check that the verified version and commit match the tag and HEAD. The
signer rebuilds the server, web app and plugin from the tagged checkout.
It checks the working tree, tag and server version. Run the tests separately.

Verification checks the signature on `manifest.json` with `manifest.sig`,
checks the SHA-256 digest of `talaria.json.gz` before decompression and stages
the files in a temporary directory. The gzip payload holds up to 4096
path and base64 content pairs as JSON. The limits are 32 MiB compressed and
64 MiB uncompressed. A separate plugin digest excludes Python bytecode and
cache directories.

For the first [manual install](install.md), copy the public key into the
verified build before transferring `dist` to the Hermes host.

```sh
cp "$keys/release.pub" dist/release.pub
```

## Publish manually

After the tests and verification pass, push the tag to the
`greerviau/talaria` remote and publish the three verified files. Keep the
notes and assets unchanged between verification and publication.

```sh
git push origin "refs/tags/$tag"
gh release create "$tag" --repo greerviau/talaria --verify-tag --latest \
  --title "$tag" --notes-file "$notes" \
  "$out/manifest.json" "$out/manifest.sig" "$out/talaria.json.gz"
```

Talaria checks the latest stable release and downloads the bundle from the
version tag in the signed manifest. Publish corrections under a new version.
