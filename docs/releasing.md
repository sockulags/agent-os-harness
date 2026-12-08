# Releasing Harness

Updates are signed. The app carries the release public key from the moment it is built, so a
download whose signature does not match is refused and nothing is installed.

## Once, before the first release

1. Make a key pair on your own machine and keep the private key and its password somewhere safe.
   Losing it means installed apps can no longer be updated and must be reinstalled once.

   ```
   pnpm --dir apps/desktop tauri signer generate -w ~/.tauri/harness.key
   ```

2. In the repository settings, add the secret `TAURI_SIGNING_PRIVATE_KEY` (the content of
   `harness.key`), the secret `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`, and the variable
   `HARNESS_UPDATER_PUBKEY` (the content of `harness.key.pub`).
3. Decide where the app downloads updates from and set it in `~/.harness/settings.json`:

   ```json
   { "updates": { "endpoint": "https://.../latest.json", "checkDelaySeconds": 600 } }
   ```

   A private repository's release files cannot be downloaded without a token, so the endpoint
   must be public. Without an endpoint, or in a build without a key, the app never checks.

## Each release

1. On a branch `release/<version>`: `harness release prepare <version>`, commit, open a pull
   request. CI runs `harness release check`, and the update rehearsal builds the candidate,
   installs an older build on a clean Windows runner, updates it through the real updater and
   starts it without a window.
2. Merge, then tag the merge commit `v<version>` and push the tag. The release workflow builds
   the signed installer and `latest.json`, publishes a non-draft release marked Latest, and runs
   `harness release verify <version>`.

`harness release verify <version> --repo <owner/name> --public-key <file>` can be run by hand
too. It checks the release is Latest, its files are attached, `latest.json` announces this
version and points at its installer, and the installer's signature matches the key and the
version.
