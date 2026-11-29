# Token Monitor Local (macOS)

A separate native app for reading recorded token usage from folders you select. It uses SwiftUI, Foundation, CryptoKit and Apple's SQLite library. It does not run the Electron app, Tokscale, plugins, updater, Hub, sync services or credential discovery.

## Build and run

Requires macOS 13 or later and Apple's Xcode Command Line Tools (`xcrun swiftc`). Build on the Mac where you will run it; the script targets that Mac's architecture. Python 3 checks the signed entitlements. No npm installation or dependency download is needed for this target.

```sh
bash native/local-only/test.sh
bash native/local-only/build.sh
open "build/local-only/Token Monitor Local.app"
```

The script creates an ad-hoc signed development app. It is not a notarized distribution or a Homebrew release. Do not disable Gatekeeper to run a downloaded copy; build the reviewed source locally. `npm start` and `brew install --cask token-monitor` still launch/install the upstream Electron app, with its different behavior.

Choose **Add folders…**, select the provider, and choose its session directory. Use Cmd+Shift+G in the picker to enter a hidden folder path. Add more folders if needed, then use **Refresh** to rescan. **Clear folders & counts** releases access and clears the displayed totals. Quitting forgets all selections and counts; there are no saved bookmarks.

| Provider | Suggested folder | Supported records |
| --- | --- | --- |
| Codex | `~/.codex/sessions` and optionally `~/.codex/archived_sessions` | Uncompressed JSONL `event_msg/token_count` with `last_token_usage` and/or `total_token_usage`; `session_meta.id` identifies duplicate sessions |
| Claude Code | `~/.claude/projects` | JSONL assistant messages with `message.id` and `message.usage` |
| Gemini (Antigravity) | `~/.gemini/antigravity-cli/conversations` or `~/.gemini/antigravity/conversations` | SQLite `gen_metadata` usage protobufs; all models used through Antigravity appear in this row |
| Grok Build | `~/.grok/logs` | JSONL `shell.turn.inference_done` records with `ctx.prompt_tokens` and `ctx.completion_tokens` |
| Ollama | Your own saved response folder | JSONL/NDJSON final responses with `done: true`, `model`, `created_at`, `prompt_eval_count` and `eval_count` |

There is no automatic home-directory discovery. Select narrow session folders, not your entire home directory. The scanner recursively reads eligible files inside each selection. It skips hidden descendants, symlinks, non-regular files and unrelated extensions; Antigravity summary databases are excluded. Logs can contain conversation text, so reading selected logs necessarily exposes those bytes to the parser in memory. The app retains only counters and hashed record identities while scanning and returns aggregate totals to the UI. It has no transcript export, application database or diagnostic logging. macOS may retain its own window preferences or crash diagnostics; this is not a claim of secure memory erasure.

## What the counts mean

These are all-time totals in the selected files, not live subscription quotas or billing balances. Input includes cache reads/writes exactly once; output includes reasoning exactly once. Costs, date filters, automatic refresh, the upstream dashboard, menu-bar widget, Grok website/mobile chats, generic Gemini CLI logs and compressed Codex rollouts are outside this target. Ollama calls made without saved responses cannot be reconstructed.

Codex sums recorded last-request usage while suppressing repeated and slightly out-of-order snapshots; cumulative counters provide a fallback only when last-request usage is absent. Compaction can rewrite those cumulative values, so they are not treated as a lifetime total. Small regressions close to the prior counters are treated as stale, following the upstream reader's proximity approach; an ambiguous small real reset can therefore be undercounted. Copies of a session contribute the largest observed ledger, rather than being added together. This assumes a complete rollout: separate non-overlapping fragments of the same session are not combined, and a counter reset without last-request usage cannot recover the missing spend. Claude uses the maximum usage per message ID, Antigravity one record per response ID (or conversation filename plus generation index when absent), Grok one record per native request/event ID or normalized full-row hash when IDs are absent, and Ollama one per model/timestamp.

Selecting overlapping folders does not scan a path twice. Copies with the same native identities do not add usage. Renamed Antigravity files without response IDs and Codex forks that replay parent events may overcount; logs without stable native identities cannot be perfectly reconciled. Unsupported schemas can yield no records; read errors produce an explicit partial-result notice rather than silently claiming a complete total. JSONL lines above 4 MiB are rejected to bound transcript memory use.

The Antigravity schema and Grok completed-request fields follow the formats described by [Tokscale's Antigravity reader](https://github.com/junhoyeo/tokscale/blob/main/crates/tokscale-core/src/sessions/antigravity_cli.rs) and [Grok reader](https://github.com/junhoyeo/tokscale/blob/main/crates/tokscale-core/src/sessions/grok.rs). These are local client formats, not stable provider APIs. Antigravity databases open read-only with query-only mode; active WAL databases may be unreadable without a usable existing shared-memory sidecar. Close the source app and refresh if that happens. The reader never opens a provider connection to work around a missing local record.

## Privacy boundary and verification

The signed executable has exactly these entitlements, checked by the build script:

- `com.apple.security.app-sandbox = true`
- `com.apple.security.files.user-selected.read-only = true`

It has neither network-client nor network-server entitlement. There are no embedded helpers, external executables, third-party libraries or network APIs in the app. The macOS sandbox restricts the app's access; it does not sandbox the compiler, development tests or the upstream Electron target. The source build uses only the explicit native files in `build.sh`.

`test.sh` exercises synthetic records for every supported provider, cumulative counters, deduplication, cache/reasoning totals, malformed/oversized input, symlink exclusion, secret-free result objects and unchanged SQLite contents. It reads no real session logs. `build.sh` verifies the code signature and exact signed entitlement allowlist. The macOS CI job runs both scripts. A local UI check should also select synthetic folders, refresh, clear selections and quit/relaunch; parser and signature tests alone do not prove those interactions.
