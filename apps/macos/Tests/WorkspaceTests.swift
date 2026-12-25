import Foundation
import SwiftUI
import Testing
@testable import FOMO

func demo() throws -> MockEngineClient {
    #if SWIFT_PACKAGE
    let repo = URL(fileURLWithPath: #filePath).deletingLastPathComponent()
        .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
    let bundle = try #require(Bundle(url: repo.appendingPathComponent(".build/FOMO.app")))
    return MockEngineClient(bundle: bundle)
    #else
    return MockEngineClient()
    #endif
}

private final class CountingClient: EngineClient {
    var calls = 0
    func snapshot() throws -> Snapshot {
        calls += 1
        return try demo().snapshot()
    }
}

private final class RequestTrap: URLProtocol, @unchecked Sendable {
    override class func canInit(with request: URLRequest) -> Bool {
        guard ["https", "http"].contains(request.url?.scheme) else { return false }
        Issue.record("모의 미리보기에서 외부 요청 발생")
        return true
    }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override func startLoading() { client?.urlProtocol(self, didFailWithError: URLError(.notConnectedToInternet)) }
    override func stopLoading() {}
}

@Suite(.serialized) @MainActor
struct WorkspaceTests {
    private func trading(_ store: WorkspaceStore) throws -> TradingWorkspaceModel {
        try #require(store.current.content?.model as? TradingWorkspaceModel)
    }

    @Test func initialSnapshotAndMenus() throws {
        let modules = try FomoApp.modules(client: demo())
        #expect(modules.map(\.title) == ["주식 거래"])
        let store = WorkspaceStore(modules: modules)
        let first = try trading(store)
        #expect(first.page == .dashboard && first.selected.symbol == "069500")
        #expect(first.account.stocks == 17909600)
        #expect(first.account.total == 21000000)
        #expect(first.account.orders.count == 2)
        for _ in 0..<2 {
            for page in TradingPage.allCases {
                first.navigate(page)
                #expect(first.page == page && store.tabs.count == 1)
            }
        }
        #expect(TradingPage.allCases.count == 5)
    }

    @Test func independentTradingTabs() throws {
        let store = WorkspaceStore(modules: try FomoApp.modules(client: demo()))
        let first = try trading(store)
        first.navigate(.order)
        first.draft.quantity = "10"
        store.add()
        store.choose("trading")
        let second = try trading(store)
        #expect(first.store === second.store && first.workspaceID != second.workspaceID)
        #expect(second.draft.quantity == "1")
        second.select(second.account.instruments[1], openChart: true)
        second.range = .year
        store.select(first.workspaceID)
        let restored = try trading(store)
        #expect(restored === first && restored.draft.quantity == "10")
        restored.showPreview()
        #expect(restored.preview?.total == 724800)
        store.select(second.workspaceID)
        #expect(second.page == .chart && second.selected.symbol == "QQQ" && second.range == .year)
        store.close(first.workspaceID)
        #expect(store.selectedID == second.workspaceID)
    }

    @Test func changeInstrument() throws {
        let model = try trading(WorkspaceStore(modules: FomoApp.modules(client: demo())))
        let original = model.selected
        model.navigate(.order)
        model.draft.quantity = "10"
        model.draft.price = "72485"
        model.draft.side = .sell
        model.showPreview()
        model.select(model.account.instruments[1])
        #expect(model.preview == nil && model.page == .chart)
        model.navigate(.order)
        #expect(model.draft.side == .buy && model.draft.quantity == "1")
        model.step(price: true, direction: 1)
        model.showPreview()
        #expect(model.preview?.instrument.currency == .USD)
        #expect(model.preview?.total == Decimal(string: "540.01"))
        model.select(original)
        model.navigate(.order)
        #expect(model.draft.price == "72485" && model.draft.quantity == "10" && model.draft.side == .sell)
    }

    @Test func invalidDrafts() throws {
        let model = try trading(WorkspaceStore(modules: FomoApp.modules(client: demo())))
        model.navigate(.order)
        for quantity in ["", "0", "-1", "1.5", "1e2", "1000000000000"] {
            model.draft.quantity = quantity
            model.showPreview()
            #expect(model.preview == nil && model.draft.error(for: model.selected) != nil)
        }
        model.draft.quantity = "1"
        for price in ["", "0", "-10", "72481", "5.5", "5abc", "1e5"] {
            model.draft.price = price
            model.showPreview()
            #expect(model.preview == nil && model.draft.error(for: model.selected) != nil)
        }
    }

    @Test func previewAndAboutStayLocal() throws {
        #expect(URLProtocol.registerClass(RequestTrap.self))
        defer { URLProtocol.unregisterClass(RequestTrap.self) }
        let client = CountingClient()
        let store = WorkspaceStore(modules: try FomoApp.modules(client: client))
        let model = try trading(store)
        let prior = model.account.orders.map(\.id)
        model.navigate(.order)
        model.draft.quantity = "10"
        model.draft.side = .buy
        store.showsAbout = true
        store.showsAbout = false
        model.showPreview()
        let preview = try #require(model.preview)
        #expect(preview.total == 724800)
        for _ in 0..<10 { model.showPreview() }
        #expect(model.preview?.id == preview.id)
        model.preview = nil
        #expect(model.account.orders.map(\.id) == prior && client.calls == 1)
        #expect(store.tabs.count == 1 && model.draft.quantity == "10")
    }

    @Test func moduleRegistrationAndLifetime() throws {
        final class Counter { var value = 0 }
        let extra = WorkspaceModule(id: "counter", title: "카운터", icon: "number",
                                    model: { _ in Counter() }) { Text(String($0.value)) }
        let store = WorkspaceStore(modules: try FomoApp.modules(client: demo()) + [extra])
        let first = store.selectedID
        store.add()
        store.choose("unknown")
        #expect(store.current.content == nil)
        store.choose("counter")
        let second = store.selectedID
        weak var counter: Counter?
        counter = store.current.content?.model as? Counter
        counter?.value = 7
        store.add()
        store.choose("counter")
        #expect((store.current.content?.model as? Counter)?.value == 0)
        store.close(store.selectedID)
        #expect(store.selectedID == second && counter?.value == 7)
        store.close(second)
        #expect(counter == nil && store.selectedID == first)
        store.close(first)
        #expect(store.tabs.count == 1 && store.current.content == nil)
    }

    @Test func deterministicPriceSeries() throws {
        let account = try demo().snapshot()
        let item = account.instruments[0]
        for range in ChartRange.allCases {
            let labels = PriceTrend.labels(for: range, asOf: account.asOf)
            #expect(Set(labels).count == 4)
            let values = PriceTrend.series(for: item, range: range)
            #expect(values.count == range.days)
            #expect(values == PriceTrend.series(for: item, range: range))
        }
    }
}
