import SwiftUI
import AppKit

@MainActor
final class Monitor: ObservableObject {
    @Published var sources: [Source] = []
    @Published var result = ScanResult()
    @Published var scanning = false
    @Published var refreshed: Date?
    @Published var selectionError = false

    func choose(_ provider: Provider) {
        let panel = NSOpenPanel()
        panel.title = "Choose \(provider.rawValue) session folders"
        panel.message = provider.hint
        panel.canChooseFiles = false
        panel.canChooseDirectories = true
        panel.allowsMultipleSelection = true
        panel.showsHiddenFiles = true
        guard panel.runModal() == .OK else { return }
        for url in panel.urls {
            guard !sources.contains(where: { $0.provider == provider && $0.url == url }) else { continue }
            guard url.startAccessingSecurityScopedResource() else { selectionError = true; continue }
            sources.append(Source(provider: provider, url: url))
        }
        refresh()
    }

    func clear() {
        guard !scanning else { return }
        for source in sources { source.url.stopAccessingSecurityScopedResource() }
        sources = []
        result = ScanResult()
        refreshed = nil
    }

    func refresh() {
        guard !scanning, !sources.isEmpty else { return }
        scanning = true
        let selected = sources
        Task {
            let snapshot = await Task.detached(priority: .userInitiated) {
                var reader = UsageReader()
                return reader.scan(selected)
            }.value
            result = snapshot
            refreshed = Date()
            scanning = false
        }
    }
}

struct MonitorView: View {
    @StateObject private var monitor = Monitor()
    var body: some View {
        VStack(alignment: .leading, spacing: 20) {
            HStack {
                VStack(alignment: .leading, spacing: 5) {
                    Text("Token Monitor Local").font(.largeTitle.bold())
                    Text("Recorded usage · All time in selected folders").foregroundStyle(.secondary)
                }
                Spacer()
                Image(systemName: "network.slash").font(.title).foregroundStyle(.secondary)
                    .accessibilityLabel("No network access")
            }
            Text("Choose session folders to begin. No sign-in, sync, plugins, or network access. Folder access and counts last only until you quit.")
                .font(.callout).foregroundStyle(.secondary)
                .fixedSize(horizontal: false, vertical: true)
            Grid(alignment: .leading, horizontalSpacing: 30, verticalSpacing: 14) {
                GridRow {
                    Text("Source"); Text("Input"); Text("Output"); Text("Total")
                }.font(.caption).foregroundStyle(.secondary)
                Divider()
                ForEach(Provider.allCases) { provider in
                    GridRow {
                        VStack(alignment: .leading, spacing: 3) {
                            Text(provider.rawValue).fontWeight(.medium)
                            let selected = monitor.sources.filter { $0.provider == provider }.count
                            Text(selected == 0 ? "No folder selected" : "\(selected) folder(s)").font(.caption).foregroundStyle(.secondary)
                        }
                        let tokens = monitor.result.totals[provider] ?? .zero
                        Text(tokens.input.formatted()).monospacedDigit()
                        Text(tokens.output.formatted()).monospacedDigit()
                        Text(tokens.total.formatted()).monospacedDigit().fontWeight(.semibold)
                    }
                }
            }.padding(20).background(.quaternary.opacity(0.4), in: RoundedRectangle(cornerRadius: 12))
            HStack {
                Menu("Add folders…") {
                    ForEach(Provider.allCases) { provider in
                        Button(provider.rawValue) { monitor.choose(provider) }
                    }
                }.fixedSize()
                Button("Refresh") { monitor.refresh() }.disabled(monitor.sources.isEmpty)
                Button("Clear folders & counts") { monitor.clear() }.disabled(monitor.sources.isEmpty)
                Spacer()
                if monitor.scanning { ProgressView().controlSize(.small) }
            }.disabled(monitor.scanning)
            if let refreshed = monitor.refreshed {
                Text("\(monitor.result.files) files · \(monitor.result.records) usage records · Updated \(refreshed.formatted(date: .omitted, time: .shortened))")
                    .font(.caption).foregroundStyle(.secondary)
            }
            if monitor.result.issues > 0 {
                Text("Partial result: \(monitor.result.issues) file or record read issues. Some logs may be incomplete, unsupported, too large, or inaccessible. Close the source app and refresh if its database is busy.")
                    .font(.callout).foregroundStyle(.orange)
            } else if monitor.refreshed != nil && monitor.result.records == 0 {
                Text("No supported usage records found. Check the folder and supported formats in the local app README.")
                    .font(.callout).foregroundStyle(.secondary)
            }
            Text("Input includes cache reads/writes; output includes reasoning. These are recorded token counts, not subscription limits, balances, or costs. Ollama needs saved response logs; website and mobile chats are not included.")
                .font(.caption).foregroundStyle(.secondary)
                .fixedSize(horizontal: false, vertical: true)
        }
        .padding(28)
        .frame(width: 780)
        .alert("Folder access was not granted", isPresented: $monitor.selectionError) {
            Button("OK", role: .cancel) {}
        } message: { Text("Select the session folder again using Add folders.") }
    }
}

@main
struct LocalMonitorApp: App {
    var body: some Scene {
        WindowGroup { MonitorView() }
            .windowResizability(.contentSize)
            .commands { CommandGroup(replacing: .newItem) {} }
    }
}
