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
3. The repository is public, so the app reads updates from the latest release's
   `latest.json` by default. Another source, or `""` to turn checks off, goes in
   `~/.harness/settings.json`:

   ```json
   { "updates": { "endpoint": "https://.../latest.json", "checkDelaySeconds": 600 } }
   ```

   A build without a key never checks. An open app looks again every `checkEveryHours`, six by
   default. `0` checks once per start.

## Each release

1. Check that **Unreleased** in [CHANGELOG.md](../CHANGELOG.md) says what changed for the user.
   Each pull request that changes something they notice adds a line there. The app shows the file,
   and the release takes its notes from it.
2. On a branch `release/<version>`: `harness release prepare <version>`, commit, open a pull
   request. The command moves the unreleased notes to the new version and refuses if there are none. CI runs `harness release check`, and the update rehearsal builds the candidate,
   installs an older build on a clean Windows runner, updates it through the real updater and
   starts it without a window.
3. Merge, then tag the merge commit `v<version>` and push the tag. The release workflow builds
   the signed installer and `latest.json`, publishes a non-draft release marked Latest, and runs
   `harness release verify <version>`.

   Without a Git client (for example from a phone): after the merge, open Actions → Release →
   Run workflow on `main`. The run takes the version from the manifests, refuses one that is
   already tagged, and creates the tag `v<version>` on that commit when it publishes.

`harness release verify <version> --repo <owner/name> --public-key <file>` can be run by hand
too. It checks the release is Latest, its files are attached, `latest.json` announces this
version and points at its installer, and the installer's signature matches the key and the
version.

## Dependencies

The workflows name each action by commit and `rust-toolchain.toml` names the compiler. Dependabot
proposes updates to actions, npm packages and crates. Raise Rust in `rust-toolchain.toml` and the
workflows together. The policy test compares them. The Audit workflow checks the locked
dependencies for known vulnerabilities every week and when a lockfile changes.

## Retiring the old Agent OS stages

New threads do not use the Agent OS stages and evidence reports. The gate keeps them so threads
started by older versions still open and finish. They go in the first release after 31 March 2027:
`run_gate/goal.rs`, `run_gate/reports.rs`, the stage tables and `begin_stage` in
`run_gate/stages.rs`, `agent_os.rs` and their settings. Before removing them, check that an old
thread still opens for reading.
