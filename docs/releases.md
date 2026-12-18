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

Each version has six files in `release/`.

| Filename suffix | Purpose |
| --- | --- |
| `-windows-x64-setup.exe` | Per-user Windows installer with a Start menu shortcut and uninstaller |
| `-linux-x64.deb` | Debian and Ubuntu package |
| `-linux-x64.rpm` | Fedora package |
| `-win32-x64.blupdate` | Signed Windows update |
| `-linux-x64.blupdate` | Signed Linux update |
| `-SHA256SUMS.txt` | SHA-256 digests of the other five files |

## Exercise the packages

Run the following from the repository root with one fresh Stable and Nightly pair. The Linux test needs Docker with access to the Debian and Fedora package repositories. It mounts `release/` read-only, installs both versions in disposable containers, checks launchers and runtime libraries, and removes the package. The GUI checks run on the host against the installed files copied out of each container.

```bash
(cd release && sha256sum -c Benchline-0.*-SHA256SUMS.txt)
bash tests/linux-installers.sh
```

On a clean Windows test account, use the same checkout, run `npm ci`, copy the six files for each release into `release/` and run `node tests/windows-installer.mjs`. The test verifies Start menu and Installed apps entries, removal and reinstallation. It checks that setup refuses to replace a running app and can upgrade as the app finishes closing. Setup and removal allow up to three seconds for Windows to release the executable. The test refuses to replace a pre-existing installation, uses a temporary workspace and removes its own installation on exit.

Both tests run the benchmark, recovery, layout and channel workflows. Set `BENCHLINE_EXECUTABLE` to an installed executable for individual checks. Run `node tests/desktop.mjs`, `node tests/standards.mjs`, `node tests/look.mjs` or `npm run test:channels`. Add `-- --nightly` to the channel command when starting from Nightly.

The channel test creates an isolated data directory and reads signed bundles from `release/`. With scheduled checks disabled, it verifies that selecting a different channel shows the release immediately. It installs from the preview or after saving the choice, reopens the workspace and runs the native probe. It also checks fallback by damaging only its temporary installed copy. Set `BENCHLINE_RELEASE_DIR` to test another folder. Signature and target checks apply to local files too.

## Publish and verify

When publication is authorized, push the tested source to `main`. Target that commit with each release. Use `v<version>` for its exact tag. Publish Stable as the latest ordinary release and Nightly as a prerelease. Attach only the six files for that version. Never reuse a version with different contents.

Check both public tags, their target commit and all asset digests. To exercise the public feed after publication, run the channel test with `--hosted`.

```bash
BENCHLINE_EXECUTABLE="$PWD/release/Benchline-linux-x64/benchline" npm run test:channels -- --hosted
```

The installer supplies the trusted loader, Electron runtime and public key. Windows uses `%LOCALAPPDATA%\Programs\Benchline`. Linux packages install in `/opt/benchline` with an application menu entry, `/usr/bin/benchline` and a root-owned Chromium sandbox helper. In-app updates place application code, workloads, notices and the native probe under the user data directory. The loader verifies the signature and target every launch. It promotes a trial once the application opens the workspace. A new runtime or incompatible loader change requires a new installer. Test that migration separately before publishing.
