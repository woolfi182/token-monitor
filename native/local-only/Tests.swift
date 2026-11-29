import Foundation
import SQLite3

@main
struct Tests {
    static func main() throws {
        let fm = FileManager.default
        let root = fm.temporaryDirectory.appendingPathComponent("local-monitor-tests-\(UUID().uuidString)")
        try fm.createDirectory(at: root, withIntermediateDirectories: true)
        defer { try? fm.removeItem(at: root) }
        var checks = 0
        func check(_ condition: @autoclosure () -> Bool, _ label: String) {
            guard condition() else { fatalError("FAIL: \(label)") }
            checks += 1
        }
        func write(_ name: String, _ rows: [[String: Any]]) throws -> URL {
            let url = root.appendingPathComponent(name)
            let lines = try rows.map { try JSONSerialization.data(withJSONObject: $0, options: [.sortedKeys]) }
            var data = Data()
            for line in lines { data.append(line); data.append(10) }
            try data.write(to: url)
            return url
        }
        func scan(_ provider: Provider) -> ScanResult {
            var reader = UsageReader()
            return reader.scan([Source(provider: provider, url: root), Source(provider: provider, url: root)])
        }

        // Cumulative Codex counters, duplicated event and copied rollout.
        let codex: [[String: Any]] = [
            ["type": "session_meta", "payload": ["id": "codex-test"]],
            ["type": "event_msg", "payload": ["type": "token_count", "info": ["total_token_usage": ["input_tokens": 100, "output_tokens": 20, "cached_input_tokens": 70, "reasoning_output_tokens": 10]]]],
            ["type": "event_msg", "payload": ["type": "token_count", "info": ["total_token_usage": ["input_tokens": 150, "output_tokens": 30]]]],
            ["type": "event_msg", "payload": ["type": "token_count", "info": ["total_token_usage": ["input_tokens": 150, "output_tokens": 30]]]],
            ["type": "response_item", "payload": ["content": "DUMMY-SECRET-NEVER-STORE"]]
        ]
        _ = try write("rollout.jsonl", codex)
        _ = try write("copied.jsonl", codex)
        check(scan(.codex).totals[.codex] == Tokens(input: 150, output: 30), "Codex cumulative and copied-session deduplication")

        let claude: [String: Any] = ["type": "assistant", "message": ["id": "msg-1", "content": "DUMMY-SECRET-NEVER-STORE", "usage": ["input_tokens": 10, "output_tokens": 20, "cache_read_input_tokens": 30, "cache_creation_input_tokens": 40]]]
        _ = try write("claude.jsonl", [claude, claude])
        check(scan(.claude).totals[.claude] == Tokens(input: 80, output: 20), "Claude cache-inclusive input and message deduplication")

        let grok: [String: Any] = ["msg": "shell.turn.inference_done", "sid": "grok-session", "pid": 1, "ts": "2026-01-01T00:00:00Z", "ctx": ["loop_index": 1, "prompt_tokens": 100, "completion_tokens": 25, "cached_prompt_tokens": 60, "reasoning_tokens": 5]]
        _ = try write("unified.jsonl", [grok, grok, ["msg": "credentials", "ctx": ["secret": "DUMMY-SECRET-NEVER-STORE"]]])
        check(scan(.grok).totals[.grok] == Tokens(input: 100, output: 25), "Grok cache and reasoning counted once")
        var request = grok
        request["ctx"] = ["request_id": "req-2", "prompt_tokens": 50, "completion_tokens": 10]
        var replay = request
        replay["ts"] = "2026-01-02T00:00:00Z"
        _ = try write("requests.jsonl", [request, replay])
        check(scan(.grok).totals[.grok] == Tokens(input: 150, output: 35), "Grok request ID takes precedence over replay timestamp")

        let ollama: [String: Any] = ["model": "local-model", "created_at": "2026-01-01T00:00:00Z", "done": true, "prompt_eval_count": 14, "eval_count": 9, "response": "DUMMY-SECRET-NEVER-STORE"]
        _ = try write("ollama.ndjson", [ollama, ollama, ["done": false, "response": "partial"]])
        check(scan(.ollama).totals[.ollama] == Tokens(input: 14, output: 9), "Ollama only completed responses, deduplicated")

        check(count(true) == nil && count(-1) == nil && count(1.5) == nil && count("12") == nil, "reject malformed external counters")
        check(count(Double.infinity) == nil && count(1e30) == nil, "reject overflow")
        _ = try write("auth.json", [ollama])
        try fm.createSymbolicLink(at: root.appendingPathComponent("linked.jsonl"), withDestinationURL: root.appendingPathComponent("auth.json"))
        try fm.createSymbolicLink(at: root.appendingPathComponent("loop"), withDestinationURL: root)
        check(scan(.ollama).files == 6, "ignore credentials JSON, symlink files and directory loops; overlapping roots read once")
        try Data("{not json}\n".utf8).write(to: root.appendingPathComponent("bad.jsonl"))
        check(scan(.ollama).issues == 1, "report malformed lines without their content")
        try Data(repeating: 65, count: 4 * 1024 * 1024 + 1).write(to: root.appendingPathComponent("large.jsonl"))
        check(scan(.ollama).issues == 2, "bound individual transcript lines")

        func varint(_ value: UInt64) -> Data {
            var value = value, bytes = Data()
            while value >= 128 { bytes.append(UInt8(value & 127) | 128); value >>= 7 }
            bytes.append(UInt8(value)); return bytes
        }
        func number(_ field: UInt64, _ value: UInt64) -> Data { varint(field << 3) + varint(value) }
        func message(_ field: UInt64, _ bytes: Data) -> Data { varint(field << 3 | 2) + varint(UInt64(bytes.count)) + bytes }
        func generation(_ id: String, legacy: Bool = false) -> Data {
            var usage = number(1, 1132) + number(2, 500) + number(4, 100) + number(5, 16000)
            usage += legacy ? number(3, 340) : number(9, 40) + number(10, 300)
            usage += message(11, Data(id.utf8))
            return message(1, message(4, usage))
        }
        let dbURL = root.appendingPathComponent("conversation.db")
        var db: OpaquePointer?
        check(sqlite3_open(dbURL.path, &db) == SQLITE_OK, "create synthetic Antigravity database")
        check(sqlite3_exec(db, "CREATE TABLE gen_metadata(idx INTEGER, data BLOB);", nil, nil, nil) == SQLITE_OK, "create usage table")
        for (idx, blob) in [generation("response-1"), generation("response-1"), generation("response-2", legacy: true)].enumerated() {
            let hex = blob.map { String(format: "%02x", $0) }.joined()
            check(sqlite3_exec(db, "INSERT INTO gen_metadata VALUES (\(idx), X'\(hex)');", nil, nil, nil) == SQLITE_OK, "insert synthetic generation")
        }
        sqlite3_close(db)
        let before = try Data(contentsOf: dbURL)
        check(scan(.antigravity).totals[.antigravity] == Tokens(input: 33200, output: 680), "Antigravity protobuf mapping, cache, reasoning, legacy output and response deduplication")
        let after = try Data(contentsOf: dbURL)
        check(before == after, "database unchanged after scan")
        try fm.copyItem(at: dbURL, to: root.appendingPathComponent("conversation-copy.db"))
        check(scan(.antigravity).totals[.antigravity] == Tokens(input: 33200, output: 680), "copied Antigravity records deduplicated")
        for malformed in [Data([0]), Data([10, 255]), Data(repeating: 255, count: 12), Data([9, 1])] {
            do { _ = try Proto(malformed); check(false, "malformed protobuf rejected") }
            catch { checks += 1 }
        }
        let result = scan(.claude)
        check(!String(describing: result).contains("DUMMY-SECRET"), "result contains only aggregate counters")
        print("Passed \(checks) local reader checks (synthetic data only)")
    }
}
