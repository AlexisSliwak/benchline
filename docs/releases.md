# Release verification

Benchline publishes Windows and Linux x64 installers and signed in-app updates in [AlexisSliwak/benchline](https://github.com/AlexisSliwak/benchline/releases). Follow [Build from source](../README.md#build-from-source) for development setup. Use `npm run dist` to build local installers without a signing key.

## Build both channels

Use a clean x64 Linux checkout with Node.js, npm and a C compiler. Linux packages require `dpkg-deb` and `rpmbuild`. Windows setup requires NSIS 3.09 or later and MinGW-w64 for cross-compilation. On Ubuntu the packages are `dpkg`, `rpm`, `nsis` and `gcc-mingw-w64-x86-64`. Set `CC_FOR_WINDOWS` if the compiler has a different name from `x86_64-w64-mingw32-gcc`. The checked-in artwork is ready for packaging. Only `node scripts/icons.mjs` needs `rsvg-convert` and Netpbm.

Keep the Ed25519 PKCS#8 private key outside the repository in `~/.config/benchline-release/ed25519.pem` with mode `0600`. Alternatively set `BENCHLINE_SIGNING_KEY` to its absolute path. The release script checks it against [the bundled public key](../assets/update-public.txt). Keep a secure backup of the private key. Losing it prevents existing installations from trusting future updates. This key signs the in-app updates. The installer files have no OS publisher signature.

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

The build takes the Stable version from [package.json](../package.json). Keep it on the `0.x.y` line and update [package-lock.json](../package-lock.json) with it. Nightly defaults to the next patch with a UTC date and sequence number, such as `0.1.3-nightly.20261218.1`. For another build on the same day, set `BENCHLINE_NIGHTLY_VERSION` to a fresh Nightly version with the same major number. Both channels use the reviewed source. Linux package metadata uses `~nightly` so a final release sorts after its previews. Filenames and the running app retain `-nightly`. These commands create local files only.

Review [the in-app release notes](../shared/releaseNotes.ts) before building. They describe the running build offline and supply the notes for each generated release page. A signed release build always includes both supported platforms. Use `npm run dist` for a platform-only test.

Each version has six downloadable files in `release/`.

| Filename suffix | Purpose |
| --- | --- |
| `-windows-x64-setup.exe` | Per-user Windows installer with a Start menu shortcut and uninstaller |
| `-linux-x64.deb` | Debian and Ubuntu package |
| `-linux-x64.rpm` | Fedora package |
| `-win32-x64.blupdate` | Signed Windows update |
| `-linux-x64.blupdate` | Signed Linux update |
| `-SHA256SUMS.txt` | SHA-256 digests of the other five files |

The build also writes `release/notes/<version>.md` with **What’s New** and direct links to the three installers for that tag. It fails if any installer is missing. Keep the notes directory with the packages when testing a local release folder.

## Exercise the packages

Run the following from the repository root with one fresh Stable and Nightly pair. The Linux test needs Docker with access to the Debian and Fedora package repositories. It mounts `release/` read-only, installs both versions in disposable containers, checks launchers and runtime libraries, and removes the package. The GUI checks run on the host against the installed files copied out of each container.

```bash
(cd release && sha256sum -c Benchline-0.*-SHA256SUMS.txt)
bash tests/linux-installers.sh
```

Windows setup records the installed file and folder names under the per-user uninstall key. An upgrade uses the previous build's list to remove retired files. For the original 0.1.2 and its Nightly build, setup uses the file list shipped with those versions. Only later local builds included a removal helper, so setup checks its fingerprint before deleting it from an installation without a file list. Extra files stay in the previous folder.

On Linux with NSIS, Wine 64-bit and a display, run `node tests/installer-ownership.mjs` after building. It creates a temporary Wine prefix, tests upgrades with and without an installed file list and verifies that unrelated files survive upgrade and removal. Pass the path to `dist/desktop/removal.js` built at `e2a2abf` as the first argument to include that local build. Set `WINE64` and `WINESERVER` to the executable paths if they are outside your PATH. Use `xvfb-run -a node tests/installer-ownership.mjs` on a headless machine.

On a clean Windows test account, use the same checkout, run `npm ci`, copy the release files and notes into `release/` and run `node tests/windows-installer.mjs`. The test verifies Start menu and Installed apps entries, removal and reinstallation. It checks that setup refuses to overwrite a replaced shortcut or a running app and can upgrade as the app finishes closing. Setup and removal allow up to three seconds for Windows to release the executable. The test refuses to touch an existing installation or default profile, checks both cleanup modes on a temporary profile with real app caches, and removes its own installation on exit.

Also exercise interactive removal in a disposable Windows account. Open the installed app with its default data folder, save a task, retain binary output and export a backup. Uninstall with the data box unchecked, reinstall and verify the saved work. Choose deletion on a second uninstall. Check that **Back** returns to the unchecked choice. Confirm **Delete data** and verify that the workspace, recovery copies, downloaded builds and app files are gone while the exported backup and unrelated files remain. Silent removal always retains user data. Linux package managers leave user profiles alone.

Both tests run the benchmark, recovery, layout and channel workflows. Set `BENCHLINE_EXECUTABLE` to an installed executable for individual checks. Run `node tests/desktop.mjs`, `node tests/standards.mjs`, `node tests/look.mjs` or `npm run test:channels`. Add `-- --nightly` to the channel command when starting from Nightly.

The channel test creates an isolated data directory and reads signed bundles from `release/`. It exercises both launch choices, muted alerts, manual checks, automatic downloads, cancellation, typing during a download and offline review. It switches channels directly from the preview and after saving, checks **Later** across ordinary launches and verifies that **Update and Restart** preserves drafts, tasks and runs. It also checks an incompatible workspace, damages only its temporary update copies to verify fallback and runs the native probe. Set `BENCHLINE_RELEASE_DIR` to test another folder. Signature and target checks apply to local files too.

## Publish and verify

When publication is authorized, push the tested source to `main`. Target that commit with each release. Use `v<version>` for its exact tag and the matching `release/notes/<version>.md` as the release description. Keep the installer links prominent. Publish Stable as the latest ordinary release and Nightly as a prerelease. Attach only the six downloadable files for that version. Never reuse a version with different contents.

Check both public tags, their target commit and all asset digests. To exercise the public feed after publication, run the channel test with `--hosted`.

```bash
BENCHLINE_EXECUTABLE="$PWD/release/Benchline-linux-x64/benchline" npm run test:channels -- --hosted
```

The installer supplies the trusted loader, Electron runtime and public key. Windows uses `%LOCALAPPDATA%\Programs\Benchline`. Linux packages install in `/opt/benchline` with an application menu entry, `/usr/bin/benchline` and a root-owned Chromium sandbox helper.

In-app updates put signed application code, workloads, notices and the native probe under the user data directory. A verified download stays inactive until the user requests a restart. The loader checks the signature and target on every launch and keeps the previous build until the trial opens the workspace. The signed `workspaceFormat` must match the supported data format. Legacy bundles without this field use format 1. A new runtime or incompatible loader change requires a new installer. Test that migration separately before publishing.
