import Foundation
import CryptoKit
import SQLite3

enum Provider: String, CaseIterable, Identifiable, Sendable {
    case codex = "Codex", claude = "Claude Code", antigravity = "Gemini (Antigravity)"
    case grok = "Grok Build", ollama = "Ollama"
    var id: String { rawValue }
    var hint: String {
        switch self {
        case .codex: return "~/.codex/sessions (add archived_sessions separately if wanted)"
        case .claude: return "~/.claude/projects"
        case .antigravity: return "~/.gemini/antigravity-cli/conversations or ~/.gemini/antigravity/conversations"
        case .grok: return "~/.grok/logs"
        case .ollama: return "A folder containing saved Ollama JSONL or NDJSON responses"
        }
    }
}

struct Tokens: Equatable, Sendable {
    var input: Int64 = 0 // Includes cached input, once.
    var output: Int64 = 0 // Includes reasoning output, once.
    var total: Int64 { input + output }
    static let zero = Tokens()
    // Untrusted counts are bounded before arithmetic (including aggregate totals).
    static let ceiling: Int64 = 9_000_000_000_000_000
    func adding(_ other: Tokens) -> Tokens {
        Tokens(input: min(Self.ceiling, input + other.input), output: min(Self.ceiling, output + other.output))
    }
    func maximum(_ other: Tokens) -> Tokens {
        Tokens(input: max(input, other.input), output: max(output, other.output))
    }
}

struct Source: Identifiable, Sendable {
    let id = UUID()
    let provider: Provider
    let url: URL
}

struct ScanResult: Sendable {
    var totals: [Provider: Tokens] = [:]
    var files = 0
    var issues = 0
    var records = 0
}

enum ReadFailure: Error { case unreadable, malformed, oversized }

// Only hashes, counters and provider labels survive parsing. No transcript strings
// are retained in the result, written to disk, or passed to diagnostics.
func digest(_ text: String) -> String {
    digest(Data(text.utf8))
}

func digest(_ data: Data) -> String {
    SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined()
}

func count(_ value: Any?) -> Int64? {
    guard let n = value as? NSNumber, CFGetTypeID(n) != CFBooleanGetTypeID() else { return nil }
    let d = n.doubleValue
    guard d.isFinite, d >= 0, d <= Double(Tokens.ceiling), d.rounded(.towardZero) == d else { return nil }
    return n.int64Value
}

func counts(_ object: [String: Any], input: String, output: String) -> Tokens? {
    guard let i = count(object[input]), let o = count(object[output]) else { return nil }
    return Tokens(input: i, output: o)
}

struct CodexLedger {
    private var previous: Tokens?
    private var snapshots = Set<String>()
    private(set) var observed = Tokens.zero

    mutating func accept(_ row: [String: Any], info: [String: Any]) {
        let total = (info["total_token_usage"] as? [String: Any]).flatMap { counts($0, input: "input_tokens", output: "output_tokens") }
        let last = (info["last_token_usage"] as? [String: Any]).flatMap { counts($0, input: "input_tokens", output: "output_tokens") }
        guard total != nil || last != nil,
              let encoded = try? JSONSerialization.data(withJSONObject: row, options: [.sortedKeys]),
              snapshots.insert(digest(encoded)).inserted else { return }
        // Re-emitted snapshots can have fresh timestamps. Their unchanged total
        // still identifies the same observation. Exact replays are caught above.
        if let total, total == previous { return }
        if let total, let previous, let last,
           total.input < previous.input || total.output < previous.output,
           total.total > 0, last.total > 0 {
            // Codex can emit slightly out-of-order snapshots. Follow the
            // upstream reader's proximity rule: within 2% of the prior total,
            // or within two last-request increments, is stale rather than a
            // reset. Keep the accepted baseline when skipping these rows.
            if total.total * 100 >= previous.total * 98 || total.total + last.total * 2 >= previous.total { return }
        }
        guard (last ?? total ?? .zero).total > 0 else { return }
        let increment: Tokens
        if let last {
            // Compaction/capping can rewrite totals in either direction. The
            // recorded last request remains authoritative, including on first read.
            increment = last
        } else if let total, let previous {
            // Legacy total-only records cannot reveal spend across a reset.
            // Establish the new baseline without inventing an increment.
            guard total.input >= previous.input, total.output >= previous.output else {
                self.previous = total
                return
            }
            increment = Tokens(input: total.input - previous.input, output: total.output - previous.output)
        } else {
            increment = total ?? .zero
        }
        observed = observed.adding(increment)
        previous = total ?? previous.map { $0.adding(increment) }
    }
}

struct UsageReader {
    private var entries: [Provider: [String: Tokens]] = [:]
    private var seenFiles = Set<String>()
    private var codexLedger = CodexLedger()
    private(set) var result = ScanResult()

    mutating func add(_ provider: Provider, key: String, tokens: Tokens) {
        let key = digest(key)
        entries[provider, default: [:]][key] = entries[provider]?[key]?.maximum(tokens) ?? tokens
    }

    mutating func scan(_ sources: [Source]) -> ScanResult {
        for source in sources {
            do { try visit(source.url, provider: source.provider) }
            catch { result.issues += 1 }
        }
        for (provider, records) in entries {
            result.totals[provider] = records.values.reduce(.zero) { $0.adding($1) }
            result.records += records.count
        }
        return result
    }

    private mutating func visit(_ url: URL, provider: Provider) throws {
        let values = try url.resourceValues(forKeys: [.isSymbolicLinkKey, .isDirectoryKey, .isRegularFileKey])
        guard values.isSymbolicLink != true else { return }
        if values.isDirectory == true {
            for child in try FileManager.default.contentsOfDirectory(at: url, includingPropertiesForKeys: nil, options: [.skipsHiddenFiles, .skipsPackageDescendants]) {
                do { try visit(child, provider: provider) }
                catch { result.issues += 1 }
            }
            return
        }
        guard values.isRegularFile == true else { return }
        let ext = url.pathExtension.lowercased()
        if provider == .antigravity {
            guard ext == "db", url.lastPathComponent != "conversation_summaries.db" else { return }
        } else {
            guard ["jsonl", "ndjson"].contains(ext) else { return }
        }
        let identity = provider.rawValue + ":" + url.standardizedFileURL.path
        guard seenFiles.insert(identity).inserted else { return }
        result.files += 1
        if provider == .antigravity { try database(url); return }
        codexLedger = CodexLedger()
        var session = digest(url.lastPathComponent)
        try lines(url) { data in
            guard !data.isEmpty else { return }
            guard let row = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] else {
                result.issues += 1
                return
            }
            parse(row, provider: provider, session: &session)
        }
    }

    mutating func parse(_ row: [String: Any], provider: Provider, session: inout String) {
        switch provider {
        case .codex:
            guard let payload = row["payload"] as? [String: Any] else { return }
            if row["type"] as? String == "session_meta", let id = payload["id"] as? String {
                let identity = digest(id)
                if session != identity { codexLedger = CodexLedger() }
                session = identity
            }
            guard row["type"] as? String == "event_msg", payload["type"] as? String == "token_count",
                  let info = payload["info"] as? [String: Any] else { return }
            codexLedger.accept(row, info: info)
            // A session rollout and its copies contribute one ledger, not one
            // cumulative total per notification or one ledger per selected folder.
            if codexLedger.observed.total > 0 { add(provider, key: session, tokens: codexLedger.observed) }
        case .claude:
            guard row["type"] as? String == "assistant", let message = row["message"] as? [String: Any],
                  let id = message["id"] as? String, let usage = message["usage"] as? [String: Any],
                  var tokens = counts(usage, input: "input_tokens", output: "output_tokens") else { return }
            guard let read = count(usage["cache_read_input_tokens"] ?? 0),
                  let write = count(usage["cache_creation_input_tokens"] ?? 0) else { return }
            tokens = tokens.adding(Tokens(input: min(Tokens.ceiling, read + write)))
            add(provider, key: id, tokens: tokens)
        case .grok:
            guard row["msg"] as? String == "shell.turn.inference_done",
                  let sid = row["sid"] as? String, let ctx = row["ctx"] as? [String: Any],
                  let tokens = counts(ctx, input: "prompt_tokens", output: "completion_tokens") else { return }
            let nativeID = [row, ctx].flatMap { object in
                ["event_id", "eventId", "id", "uuid", "request_id"].compactMap { object[$0] as? String }
            }.first { !$0.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }
            let key: String
            if let nativeID {
                key = sid + "|id|" + nativeID
            } else {
                // Equal clocks/loop indices do not establish identity. Hash the
                // normalized full row; exact copies collapse without retaining text.
                guard let encoded = try? JSONSerialization.data(withJSONObject: row, options: [.sortedKeys]) else { return }
                key = sid + "|row|" + digest(encoded)
            }
            add(provider, key: key, tokens: tokens)
        case .ollama:
            guard row["done"] as? Bool == true,
                  let tokens = counts(row, input: "prompt_eval_count", output: "eval_count"),
                  let stamp = row["created_at"] as? String, let model = row["model"] as? String else { return }
            add(provider, key: model + "|" + stamp, tokens: tokens)
        case .antigravity: break
        }
    }

    private mutating func database(_ url: URL) throws {
        // SQLite opens only selected conversation databases, never credentials or
        // summary tables. The signed sandbox independently denies source writes.
        var db: OpaquePointer?
        guard sqlite3_open_v2(url.path, &db, SQLITE_OPEN_READONLY | SQLITE_OPEN_NOMUTEX | SQLITE_OPEN_NOFOLLOW, nil) == SQLITE_OK else {
            if let db { sqlite3_close(db) }
            throw ReadFailure.unreadable
        }
        defer { sqlite3_close(db) }
        sqlite3_busy_timeout(db, 250)
        sqlite3_exec(db, "PRAGMA query_only=ON; PRAGMA trusted_schema=OFF;", nil, nil, nil)
        var statement: OpaquePointer?
        guard sqlite3_prepare_v2(db, "SELECT idx, data FROM gen_metadata ORDER BY idx", -1, &statement, nil) == SQLITE_OK else { throw ReadFailure.unreadable }
        defer { sqlite3_finalize(statement) }
        var status = sqlite3_step(statement)
        while status == SQLITE_ROW {
            let size = Int(sqlite3_column_bytes(statement, 1))
            if size > 0, size <= 4 * 1024 * 1024, let pointer = sqlite3_column_blob(statement, 1) {
                do {
                    let top = try Proto(Data(bytes: pointer, count: size))
                    if let chatData = top.bytes[1], let usageData = try Proto(chatData).bytes[4] {
                        let usage = try Proto(usageData)
                        let input = min(Tokens.ceiling, try usage.token(2) + usage.token(4) + usage.token(5))
                        let reasoning = try usage.token(9)
                        let output = usage.numbers[10] != nil ? min(Tokens.ceiling, reasoning + (try usage.token(10))) : max(reasoning, try usage.token(3))
                        let response = usage.bytes[11].flatMap { String(data: $0, encoding: .utf8) }
                        let key = response.flatMap { $0.isEmpty ? nil : $0 } ?? "\(url.deletingPathExtension().lastPathComponent):\(sqlite3_column_int64(statement, 0))"
                        if input + output > 0 { add(.antigravity, key: key, tokens: Tokens(input: input, output: output)) }
                    }
                } catch { result.issues += 1 }
            } else { result.issues += 1 }
            status = sqlite3_step(statement)
        }
        guard status == SQLITE_DONE else { throw ReadFailure.unreadable }
    }
}

// Bounded streaming keeps large transcripts out of memory. O_NOFOLLOW refuses
// a symlink substituted for the final file between enumeration and opening.
func lines(_ url: URL, consume: (Data) throws -> Void) throws {
    let fd = open(url.path, O_RDONLY | O_NOFOLLOW | O_CLOEXEC | O_NONBLOCK)
    guard fd >= 0 else { throw ReadFailure.unreadable }
    let handle = FileHandle(fileDescriptor: fd, closeOnDealloc: true)
    defer { try? handle.close() }
    var info = stat()
    guard fstat(fd, &info) == 0, (info.st_mode & S_IFMT) == S_IFREG else { throw ReadFailure.unreadable }
    var buffer = Data()
    while let chunk = try handle.read(upToCount: 65536), !chunk.isEmpty {
        buffer.append(chunk)
        while let end = buffer.firstIndex(of: 10) {
            guard buffer.distance(from: buffer.startIndex, to: end) <= 4 * 1024 * 1024 else { throw ReadFailure.oversized }
            try consume(Data(buffer[..<end]))
            buffer.removeSubrange(...end)
        }
        guard buffer.count <= 4 * 1024 * 1024 else { throw ReadFailure.oversized }
    }
    if !buffer.isEmpty { try consume(buffer) }
}

// Antigravity's ModelUsageStats is a protobuf. Only its usage fields are decoded;
// unknown wire fields are skipped and malformed lengths/varints fail closed.
struct Proto {
    var numbers: [UInt64: UInt64] = [:]
    var bytes: [UInt64: Data] = [:]
    init(_ data: Data) throws {
        let data = [UInt8](data)
        var offset = 0
        func varint() throws -> UInt64 {
            var value: UInt64 = 0
            for shift in stride(from: 0, through: 63, by: 7) {
                guard offset < data.count else { throw ReadFailure.malformed }
                let byte = data[offset]; offset += 1
                if shift == 63 && byte > 1 { throw ReadFailure.malformed }
                value |= UInt64(byte & 127) << shift
                if byte & 128 == 0 { return value }
            }
            throw ReadFailure.malformed
        }
        while offset < data.count {
            let tag = try varint(), field = tag >> 3
            guard field > 0 else { throw ReadFailure.malformed }
            switch tag & 7 {
            case 0: numbers[field] = try varint()
            case 1: offset += 8
            case 2:
                let length = try varint()
                guard length <= UInt64(data.count - offset) else { throw ReadFailure.malformed }
                bytes[field] = Data(data[offset..<(offset + Int(length))]); offset += Int(length)
            case 5: offset += 4
            default: throw ReadFailure.malformed
            }
            guard offset <= data.count else { throw ReadFailure.malformed }
        }
    }
    func token(_ field: UInt64) throws -> Int64 {
        let value = numbers[field] ?? 0
        guard value <= UInt64(Tokens.ceiling) else { throw ReadFailure.malformed }
        return Int64(value)
    }
}
