import SwiftUI
import Testing
@testable import FOMO

@MainActor
struct LayoutTests {
    @Test func windowSizesAndModes() throws {
        _ = NSApplication.shared
        let modules = try FomoApp.modules(client: demo())
        let sizes = [CGSize(width: 900, height: 620), CGSize(width: 1200, height: 760),
                     CGSize(width: 1440, height: 900)]
        for size in sizes {
            for dark in [false, true] {
                try autoreleasepool {
                    let store = WorkspaceStore(modules: modules)
                    let model = try #require(store.current.content?.model as? TradingWorkspaceModel)
                    let root = WindowRoot(store: store, displayMode: .constant(dark ? .dark : .light))
                        .environment(\.colorScheme, dark ? .dark : .light)
                    let view = NSHostingView(rootView: root)
                    let window = NSWindow(contentRect: CGRect(origin: .zero, size: size),
                                          styleMask: [.titled, .closable, .fullSizeContentView],
                                          backing: .buffered, defer: false)
                    window.isReleasedWhenClosed = false
                    window.titleVisibility = .hidden
                    window.titlebarAppearsTransparent = true
                    window.appearance = NSAppearance(named: dark ? .darkAqua : .aqua)
                    window.contentView = view
                    window.setContentSize(size)
                    defer { window.close() }
                    for page in [TradingPage.dashboard, .order, .chart, .positions, .history] {
                        if page == .chart {
                            store.add()
                            store.choose("trading")
                            let other = try #require(store.current.content?.model as? TradingWorkspaceModel)
                            other.select(other.account.instruments[1], openChart: true)
                            other.range = .year
                        } else {
                            store.select(model.workspaceID)
                            model.navigate(page)
                            if page == .order { model.draft.quantity = "10" }
                        }
                        view.layoutSubtreeIfNeeded()
                        #expect(view.bounds.size == size)
                        #expect(view.fittingSize.width <= size.width)
                        #expect(view.fittingSize.height <= size.height)
                        try capture(view, name: "\(Int(size.width))-\(dark ? "dark" : "light")-\(page)")
                    }
                }
            }
        }
    }

    @Test func automaticModeFollowsWindowAppearance() throws {
        _ = NSApplication.shared
        let store = WorkspaceStore(modules: try FomoApp.modules(client: demo()))
        let root = WindowRoot(store: store, displayMode: .constant(.system))
            .preferredColorScheme(DisplayMode.system.scheme)
        let view = NSHostingView(rootView: root)
        let window = NSWindow(contentRect: CGRect(x: 0, y: 0, width: 900, height: 620),
                              styleMask: [.titled, .fullSizeContentView], backing: .buffered, defer: false)
        window.isReleasedWhenClosed = false
        window.contentView = view
        defer { window.close() }

        // 같은 창의 외관만 바꾸고 본문 여백 픽셀로 실제 배경 전환을 확인한다.
        for dark in [false, true, false] {
            window.appearance = NSAppearance(named: dark ? .darkAqua : .aqua)
            view.layoutSubtreeIfNeeded()
            let image = try #require(view.bitmapImageRepForCachingDisplay(in: view.bounds))
            view.cacheDisplay(in: view.bounds, to: image)
            let pixel = try #require(image.colorAt(x: image.pixelsWide - 8, y: image.pixelsHigh / 2))
            let color = try #require(pixel.usingColorSpace(.sRGB))
            #expect(dark ? color.redComponent < 0.3 : color.redComponent > 0.9)
            try capture(view, name: dark ? "system-dark" : "system-light")
        }
    }

    @Test func sheetsFitSmallWindow() throws {
        _ = NSApplication.shared
        let store = WorkspaceStore(modules: try FomoApp.modules(client: demo()))
        let model = try #require(store.current.content?.model as? TradingWorkspaceModel)
        model.navigate(.order)
        model.draft.quantity = "10"
        model.showPreview()
        let preview = try #require(model.preview)
        for (name, content) in [("preview", AnyView(OrderPreviewView(order: preview))),
                                ("about", AnyView(AboutView()))] {
            let view = NSHostingView(rootView: content.background(Color(nsColor: .windowBackgroundColor)))
            view.setFrameSize(view.fittingSize)
            view.layoutSubtreeIfNeeded()
            #expect(view.bounds.width <= 900 && view.bounds.height <= 560)
            try capture(view, name: name)
        }
    }

    private func capture(_ view: NSView, name: String) throws {
        guard let path = ProcessInfo.processInfo.environment["FOMO_CAPTURE_DIR"] else { return }
        let image = try #require(view.bitmapImageRepForCachingDisplay(in: view.bounds))
        view.cacheDisplay(in: view.bounds, to: image)
        let png = try #require(image.representation(using: .png, properties: [:]))
        try png.write(to: URL(fileURLWithPath: path).appendingPathComponent(name + ".png"))
    }
}
