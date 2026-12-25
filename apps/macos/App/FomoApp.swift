import SwiftUI

@main
struct FomoApp: App {
    @AppStorage("displayMode") private var displayMode: DisplayMode = .system
    private let modules: [WorkspaceModule]?

    init() {
        NSWindow.allowsAutomaticWindowTabbing = false
        modules = try? Self.modules(client: MockEngineClient())
    }

    static func modules(client: any EngineClient) throws -> [WorkspaceModule] {
        let store = try TradingStore(client: client)
        return [.trading(store: store)]
    }

    var body: some Scene {
        WindowGroup(Brand.name) {
            if let modules {
                WindowRoot(store: WorkspaceStore(modules: modules), displayMode: $displayMode)
                    .preferredColorScheme(displayMode.scheme)
            } else {
                ContentUnavailableView("모의 계좌를 열 수 없습니다", systemImage: "exclamationmark.triangle",
                                       description: Text("앱 번들의 workspace.json을 확인해 주세요."))
            }
        }
        .windowStyle(.hiddenTitleBar)
        .defaultSize(width: 1200, height: 760)
        .commands { WorkspaceCommands() }

        Settings {
            LabeledContent("증권사 연결", value: "모의 계좌 · 외부 연결 없음")
                .padding(24).frame(width: 360)
                .foregroundStyle(Brand.ink).background(Brand.surface)
                .preferredColorScheme(displayMode.scheme)
        }
    }
}

struct AboutView: View {
    @Environment(\.dismiss) private var dismiss
    var body: some View {
        VStack(spacing: 14) {
            Wordmark(size: 34)
            Text("Freedom of Missing Out.").font(.title2.bold()).foregroundStyle(Brand.accent)
            Text("A local-first, extensible personal finance platform for macOS.")
            Text("You don’t have to catch every opportunity.").italic().foregroundStyle(Brand.muted)
            Divider()
            Text("SwiftUI · Rust · SQLite · Keychain").fontWeight(.medium)
            Button("닫기") { dismiss() }.keyboardShortcut(.cancelAction).controlSize(.large)
        }
        .multilineTextAlignment(.center).padding(32).frame(width: 480)
        .foregroundStyle(Brand.ink)
        .background(LinearGradient(colors: [Brand.sky, Brand.surface, Brand.lilac],
                                   startPoint: .topLeading, endPoint: .bottomTrailing))
    }
}
