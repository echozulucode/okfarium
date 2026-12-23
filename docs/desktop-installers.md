# OKFarium desktop installers

Both installers contain OKF-arium Desktop and the native CLI/stdio MCP executable. No Node installation, background service, API account, or hosted OKFarium endpoint is required. Installers do not edit PATH on Windows or register MCP clients, and do not include anyone's knowledge bundles. The Linux container image is a separate headless delivery for CI and OpenCode containers; see [container installation](ubuntu-opencode.md).

## Windows x64

Choose one setup file, then open OKFarium from Start:
- **Most users:** `OKFarium_0.1.6_x64-online-setup.exe` (about 6 MiB) uses the installed Microsoft Edge WebView2 Runtime. If it is missing, setup downloads Microsoft's bootstrapper. Only that fallback needs internet access.
- **Disconnected machines without WebView2:** `OKFarium_0.1.6_x64-setup.exe` carries the offline Microsoft WebView2 installer, which accounts for most of its roughly 291 MiB download.

Both carry the same OKFarium features and versions, CLI, MCP, PDF guide, and examples. The app does not need an internet connection after installation. Both setups default to the current user and use Windows Apps settings for uninstall. Local candidates are unsigned.

The default CLI/MCP path is `%LOCALAPPDATA%\OKFarium\okfarium.exe`. If you selected another installation directory, use that folder instead. The Desktop executable is `okfarium-desktop.exe` in that same directory. For a quick check from PowerShell:

    $okf = Join-Path $env:LOCALAPPDATA 'OKFarium\okfarium.exe'
    & $okf --version
    & $okf validate 'C:\path\to\bundle'

For MCP use the console executable with separate arguments **mcp** and **--saved**. New and existing saved folders are available by default. Clear **Available to assistants** under a folder in Desktop to exclude it. The app remembers that choice if you add the same folder again. For a restricted client use **mcp --bundle** followed by an absolute folder path instead.

### Clean Windows release check

On a disposable VM, record baseline WebView2 availability, test the offline setup as a standard user, and select the fictional Bench Notes bundle stored outside the install and app-data directories. Run the CLI and the named MCP clients from the actual installed binary, not a source checkout. Then close Desktop while keeping an installed MCP instance connected. Observe reinstall and uninstall behavior with that process active, then close the client and verify a clean finish. Confirm the Start shortcut and both installed executables are removed and the external bundle hashes still match. Check the optional app-data deletion separately with a disposable cache. This lifecycle is not covered by the extracted-payload smoke test.

## Ubuntu 24.04 x86-64

Run this from the directory containing the installer:

    sudo apt install ./OKFarium_0.1.6_amd64.deb

APT resolves the system libraries such as WebKitGTK 4.1 and GTK 3. On an air-gapped workstation, supply those dependencies through the approved Ubuntu mirror or preinstalled packages. No WebKit or Ubuntu libraries are needed for the separately built headless container image. Open OKFarium from your app menu or run `okfarium-desktop`. The CLI and MCP command is `/usr/bin/okfarium`:

    okfarium --version
    okfarium validate /absolute/path/to/bundle

For OpenCode 2.x set the MCP command array to `["/usr/bin/okfarium", "mcp", "--saved"]` in the existing local server config. The native package is managed by dpkg; use `sudo apt remove ok-farium` to uninstall (this does not remove the user's knowledge files or local cache). Ubuntu 22.04 headless source builds are a separate path; the desktop DEB is built for and tested against Ubuntu 24.04 only.

## Find the version, preferences and help

Select the information icon at the top right to open **About & Setup**. It shows the Desktop and CLI/MCP build versions separately, the configured index mode and location, and a **Reset layout** button for the saved card size and Bundles panel settings. Connection settings stay in each MCP client. Close test clients using the installed CLI before a Windows reinstall or uninstall.

**Open getting started PDF** opens the offline Typst manual. **Open MCP examples** opens the folder of editable templates. If needed, open the same files directly under the Windows installation folder's help directory, or under /usr/lib/OKFarium/help on Ubuntu. A PDF viewer and folder handler are supplied by your desktop environment, not by OKFarium. To generate a standalone copy from the source tree, use just build-help; the PDF and examples go to dist/help/. A source-only Desktop build may not include installed help resources.

## Saved bundle folders

Starting with Desktop 0.1.3, **Add bundle** remembers the selected folder for this user. The app restores saved folders at startup. For Windows upgrades, close Desktop and any MCP client using the installed CLI, choose to install without uninstalling when Setup offers that choice, and leave any option to remove app data unchecked. A folder on a disconnected drive stays saved and is marked unavailable; reconnect the drive and restart, or use **Forget** to remove the entry without touching its files. Folders passed with `--open-bundle` are session-only. Add folders once again after upgrading from 0.1.2 or earlier, which did not record selections.

Only folder paths are stored in a per-user `bundles.json` separate from the shared index and app installation. Leaving the Windows uninstaller’s app-data removal option unchecked preserves them on uninstall. A user can use `OKFARIUM_CONFIG_HOME` with an absolute path to isolate settings for testing. The live **--saved** mode reads this list and the separate **assistant-access.json** sharing preferences on every request. Both programs use the **com.echozed.okfarium** directory under Local AppData on Windows or the user configuration directory on Linux. Set **OKFARIUM_CONFIG_HOME** identically for both if you override it. Desktop alone writes these settings. Keep both files when migrating the profile. Earlier apps can read the unchanged version 1 list but cannot manage the switches. Clients configured with **--bundle** ignore both files.

## Regenerate app icons

From the repository root, use the same Tauri CLI to regenerate the full set from the source PNG:

    cargo tauri icon "assets/Aquarium File Search Icon.png" --output desktop/src-tauri/icons

The generated desktop icons are referenced in the Tauri bundle configuration. Rebuild the installers to apply updates to the operating-system icons.

## Rebuild the local candidates

From the repository root run `just setup`, then `just package-installer` (or `node scripts/build-installers.mjs`). Requires Node.js 22+, Rust 1.95.0, Typst 0.14.2, and Tauri CLI 2.11.2 (install with `cargo install tauri-cli --version 2.11.2 --locked` if not present). On Windows use the MSVC toolchain and Visual Studio C++ build tools; the first Tauri build downloads NSIS and the offline WebView2 payload. The [Tauri build prerequisites](https://v2.tauri.app/start/prerequisites/) list the Linux development libraries. Native build outputs and SHA-256 files are staged in `dist/installers/`. The old Windows portable ZIP workflow remains separate. Passing `--offline` to the Node build script restricts Cargo; it does not make Tauri's first-time platform tool downloads offline.

On Windows, run `node scripts/build-installers.mjs --online-webview` for the smaller setup. Add `--offline` if the Cargo dependencies are already cached; that flag does not control how the resulting installer provisions WebView2. The small installer is written under a distinct filename so it does not replace the offline installer.

The Ubuntu desktop build can also run in an isolated builder, leaving the headless container recipe unchanged:

    just package-ubuntu-desktop docker
    # Or, for Podman including its Windows remote VM:
    just package-ubuntu-desktop podman

Without just, use node scripts/package-ubuntu-desktop.mjs podman (or docker). It sends only the source inputs to the builder and copies the DEB and checksum to dist/installers/. Package smoke: run `node scripts/test-installed-cli.mjs <absolute executable path>` from the repository using the fictional Bench Notes fixture. Verify Desktop separately after installing in a clean, disposable environment. Code signing, dependency-notice sign-off, upgrade/rollback, and publication are separate release gates.

References: [Tauri Windows installers](https://v2.tauri.app/distribute/windows-installer/), [Tauri Debian packages](https://v2.tauri.app/distribute/debian/), [Tauri external binaries](https://v2.tauri.app/develop/sidecar/).
