# Release verification

Benchline publishes portable Windows and Linux x64 builds and signed in-app updates in [AlexisSliwak/benchline](https://github.com/AlexisSliwak/benchline/releases). Standard development and portable builds need no signing key. Follow [Build from source](../README.md#build-from-source) for setup.

## Build both channels

Use a clean x64 Linux checkout with Node.js, npm, a C compiler and MinGW-w64 for Windows. Keep the Ed25519 PKCS#8 private key outside the repository in `~/.config/benchline-release/ed25519.pem` with mode `0600`. Alternatively set `BENCHLINE_SIGNING_KEY` to its absolute path. The release script checks it against [the bundled public key](../assets/update-public.txt). Keep a secure backup of the private key. Losing it prevents existing installations from trusting future updates.

Run these commands from the repository root.

```bash
npm ci
npm run typecheck
npm test
npm run test:ui
npm run test:standards
npm run test:layout
npm run release -- --windows
```

The build takes the Stable version from [package.json](../package.json). Keep it on the `0.x.y` line and update [package-lock.json](../package-lock.json) with it. Nightly defaults to the next patch with a UTC date and sequence number, such as `0.1.1-nightly.20261218.1`. For another build on the same day, set `BENCHLINE_NIGHTLY_VERSION` to a fresh Nightly version with the same major number. Both channels use the reviewed source. The channel, version and signed payload differ. This command creates local files only.

Each version has five files in `release/`.

| Filename suffix | Purpose |
| --- | --- |
| `-windows-x64.zip` | Extractable Windows app |
| `-linux-x64.tar.gz` | Extractable Linux app |
| `-win32-x64.blupdate` | Signed Windows update |
| `-linux-x64.blupdate` | Signed Linux update |
| `-SHA256SUMS.txt` | SHA-256 digests of the other four files |

## Exercise the packages

Run the following from the repository root after building. A fresh release directory avoids accidentally testing older archives. If a different version is present, use its matching checksum file.

```bash
(cd release && sha256sum -c Benchline-0.*-SHA256SUMS.txt)
BENCHLINE_EXECUTABLE="$PWD/release/Benchline-linux-x64/benchline" npm run test:channels
BENCHLINE_EXECUTABLE="$PWD/release/nightly/Benchline-linux-x64/benchline" npm run test:channels -- --nightly
```

Extract the full archives and repeat on each target OS. Point `BENCHLINE_EXECUTABLE` at the extracted binary, including the `.exe` suffix on Windows. Run `node tests/desktop.mjs` and `node tests/standards.mjs` against the packaged build with that environment variable. Use a separate dependency installation on each OS.

The channel test creates an isolated data directory, reads signed bundles from `release/`, installs the other channel, reopens the workspace and runs the native probe. It also checks fallback by damaging only its temporary installed copy. Set `BENCHLINE_RELEASE_DIR` to test another folder. Signature and target checks apply to local files too.

## Publish and verify

When publication is authorized, push the tested source to `main`. Target that commit with each release. Use `v<version>` for its exact tag. Publish Stable as the latest ordinary release and Nightly as a prerelease. Attach only the five files for that version. Never reuse a version with different contents.

Check both public tags, their target commit and all asset digests. To exercise the public feed after publication, run the channel test with `--hosted`.

```bash
BENCHLINE_EXECUTABLE="$PWD/release/Benchline-linux-x64/benchline" npm run test:channels -- --hosted
```

The portable app contains the trusted loader, Electron runtime and public key. In-app updates replace application code, workloads, notices and the native probe under the user data directory. The loader verifies the signature and target every launch. It promotes a trial once the application opens the workspace. A new runtime or incompatible loader change requires a full portable download. Test that migration separately before publishing.
