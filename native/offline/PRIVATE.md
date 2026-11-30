# Token Monitor Private for macOS

Private mode keeps the original quota rings, remaining percentages, reset times and account cards. Local token usage stays on this device. Only supported provider quota and authentication endpoints are allowed by the application's request policy; device sync, plugins, telemetry destinations, updates, status feeds and price downloads are disabled.

```sh
npm run pack:mac:private
open "dist/private/mas-dev-arm64/Token Monitor Private.app"
```

Use `mas-dev-x64` on Intel. Like the fully offline target, this is an ad-hoc signed local MAS build, not a notarized distribution. Private mode has its own container at `~/Library/Containers/com.woolfi.tokenmonitor.private/`.

## Providers and accounts

- Codex reads the existing local Codex sign-in and queries the ChatGPT quota endpoints. CLI login, system-account switching and App Server quota fallbacks are disabled. Renew an expired sign-in in Codex itself.
- Claude reads the existing Claude Code credential or an explicitly configured Claude Web session. CLI quota and credential-refresh fallbacks are disabled. Renew an expired native sign-in in Claude Code itself.
- Cursor supports its existing manual session-token form. Unconnected accounts show “Not signed in,” not a fabricated remaining percentage.
- Antigravity reads quota and account status only from its running local service. Google OAuth sign-in remains disabled. For an interactive `agy` session, ask that agent to run `node /absolute/path/to/token-monitor/scripts/connect-antigravity-local.js` through its terminal tool. The helper saves the tool's loopback endpoint and RPC token in a private local file; rerun it after starting a new session. It does not copy Google credentials; its background reader sends authenticated RPCs only to the verified local service. Enable Antigravity in AI Tool Limits and add its ring in Window → Edge settings. If the service stops or its connection becomes invalid, quota becomes unavailable; local token counts are not used to invent a remaining quota.
- Other providers are unavailable until they have an authentication and quota path covered by the restricted transport. Reading their saved token usage does not imply access to their subscription quotas.

The default Edge Dock contains today's usage, provider quota rings and sessions. Provider polling can be disabled individually. Explicit dock layouts remain configurable. Missing prices remain unknown; token totals are not subscription limits.

Multiple Claude subscriptions have separate quota rings and account cards. Configure extra Claude Code profiles with `claudeAdditionalConfigDirs` in the container's `Data/Library/Application Support/Token Monitor Private/settings.json`, using absolute directory paths, then restart. The default Claude sign-in remains enabled. Each ring reports that subscription's remaining quota; local token totals and sessions remain provider-wide and are omitted from these separate account cards because transcripts do not prove billing identity. Expired custom-profile credentials must be renewed in Claude Code using that same configuration directory.

## Network boundary

Unlike [Token Monitor Offline](README.md), Private mode has the macOS outgoing-network entitlement. Hostname/path restrictions are enforced by application code, **not by the OS sandbox**. The policy checks exact HTTPS endpoints and methods, denies redirects, gates Node HTTP(S), global fetch and Chromium requests, and bypasses inherited proxy transports for provider requests. Supported providers cannot launch CLI quota fallbacks. The scanner and its helpers inherit outgoing permission, but usage collection remains in offline mode with remote pricing and self-sync disabled.

Credentials stay in the main process and the isolated credential store; quota requests send provider authentication directly to that provider. No session transcripts are sent as part of these requests. The ordinary upstream application and fully offline target retain their own behavior.

Private builds read quota snapshots from a local helper because App Sandbox blocks Antigravity process discovery. Run `node scripts/connect-antigravity-local.js` inside Antigravity's terminal tool after starting a session. It starts a single background reader that polls every 30 seconds, using IPv4 loopback HTTP and verifying the connected socket's Antigravity process ownership before sending its RPC credential. The reader publishes only quota windows and account identity to a private local file; the packaged app cannot read the credential descriptor and still blocks all loopback network requests. Readings older than two minutes are rejected. The reader exits after three consecutive failures; rerun the helper to reconnect. No launch-at-login service is installed. Remote OAuth, generation RPCs and Antigravity self-sync remain disabled.

## Verification

After closing Private mode, run `node scripts/offline/verify-package.js --quota-only`. It checks denied unrelated requests through the installed networking hooks, a fresh diagnostic report, rendered windows and simultaneous-launch locking. Reports and screenshots stay inside the private container. Screenshots contain account/session information and should not be published without review. Automated policy tests additionally cover redirects, inherited proxy variables, supported provider selection and disabled services. Real authentication and quota rendering require a signed-in account and should be checked in the packaged application.

The Antigravity helper runs independently of the widget. To stop it after the current probe and polling wait finish, run `node scripts/connect-antigravity-local.js --stop`. Disabling Antigravity in widget settings stops reading its snapshots, but does not stop that helper. Rerun the connection command inside Antigravity to restart it.
