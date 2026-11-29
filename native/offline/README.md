# Token Monitor Offline for macOS

This target uses the original Electron widget and Edge Dock with local token usage, models, sessions and history. It runs the MAS variant of Electron inside Apple's App Sandbox with **no incoming or outgoing network entitlement**. The scanner and Electron helpers inherit that restriction. The normal `npm start` and upstream packages remain online-capable.

## Build and open

On macOS with Xcode Command Line Tools and the repository's supported Node version:

```sh
npm ci
npm run pack:mac:offline
open "dist/offline/mas-dev-arm64/Token Monitor Offline.app"
```

Use `mas-dev-x64` on Intel. The build downloads the pinned scanner and Electron runtime; the installed application cannot download anything. This is an ad-hoc signed local build, not a notarized distribution or App Store submission. Its `group` signing prefix is for local IPC only, not an Apple Developer Team identity. Distribution requires proper signing and provisioning.

## Offline behavior

- Account discovery, sign-in, subscription quotas, status feeds, device sync, plugins, automatic updates and external browser links are disabled. The app does not show invented quota percentages or reset timers.
- Local Codex, Claude Code, Gemini, Antigravity and Grok usage folders have narrowly scoped read exceptions listed in `mas.entitlements`. Other sources can require a folder selected under **Settings → Tools**. Selected source folders use security-scoped bookmarks for reopening.
- The app stores preferences, history and selected-folder grants inside its own container at `~/Library/Containers/com.woolfi.tokenmonitor.offline/`. This is separate from the ordinary Electron installation and the simpler Swift `Token Monitor Local` app. It is not an in-memory-only monitor.
- Price catalogs and exchange rates are not refreshed. Missing prices are not evidence of free usage; token counts are the primary offline measurement.
- The default Edge Dock shows today's tokens, monthly tokens and sessions. Choose **Settings → Window → Edge → Always visible** to keep it expanded; custom item layouts remain editable.
- Source folders are read-only. A source requiring an online export or local self-sync must already have readable saved usage records. Permission-denied sources cannot contribute complete counts.

The app refuses startup if its inherited network probe can connect or bind IP sockets. It also uses a kernel-managed file lock so a direct executable launch cannot start a second collector. It does not use `--no-sandbox` or `sandbox-exec`.

## Local acceptance check

After closing the app, run:

```sh
node scripts/offline/run.js --offline-diagnostics
```

This checks IPv4/IPv6 TCP and UDP connection denial and TCP listener denial, saves a widget screenshot and JSON report under the container's `Library/Application Support/Token Monitor Offline/offline-diagnostics`, then quits. The screenshot contains local session labels; do not publish it without checking its contents.

Also verify that a custom source folder remains readable after reopening and that a second launch exits without another collector. `npm run verify` covers the ordinary application plus the offline policy and collector regression tests.
