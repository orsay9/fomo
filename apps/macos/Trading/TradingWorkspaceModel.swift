import Foundation
import Observation

enum TradingPage: String, CaseIterable {
    case dashboard = "대시보드", chart = "차트", order = "주문", positions = "잔고", history = "주문·체결"
}

enum ChartRange: String, CaseIterable {
    case month = "1개월", quarter = "3개월", half = "6개월", year = "1년"
    var days: Int {
        switch self {
        case .month: 21
        case .quarter: 62
        case .half: 126
        case .year: 250
        }
    }
}

enum Side: String, CaseIterable { case buy = "매수", sell = "매도" }

struct OrderPreview: Identifiable {
    let id = UUID()
    let account: String
    let instrument: Instrument
    let side: Side
    let price, quantity: Decimal
    var total: Decimal { price * quantity }
}

struct OrderDraft {
    var price: String
    var quantity = "1"
    var side = Side.buy

    // 부호, 지수 표기, 잘린 소수나 접미사가 있는 입력은 허용하지 않는다.
    var shares: Decimal? {
        guard quantity.wholeMatch(of: /[0-9]{1,12}/) != nil,
              let value = Decimal(string: quantity), value > 0 else { return nil }
        return value
    }

    func limit(for item: Instrument) -> Decimal? {
        guard price.wholeMatch(of: /[0-9]{1,12}(\.[0-9]{1,2})?/) != nil,
              item.currency == .USD || !price.contains("."),
              let value = Decimal(string: price, locale: Locale(identifier: "en_US_POSIX")),
              value > 0, (value / item.tick).isWhole else { return nil }
        return value
    }

    func error(for item: Instrument) -> String? {
        if shares == nil { return "수량은 1주 이상, 12자리 이내의 정수로 입력하세요." }
        if limit(for: item) == nil {
            return "지정가를 \(item.currency.format(item.tick)) 단위로 입력하세요."
        }
        return nil
    }
}

private extension Decimal {
    var isWhole: Bool {
        var raw = self, rounded = Decimal()
        NSDecimalRound(&rounded, &raw, 0, .plain)
        return raw == rounded
    }
}

@MainActor @Observable
final class TradingWorkspaceModel {
    let workspaceID: UUID
    let store: TradingStore
    var account: Snapshot { store.snapshot }
    private(set) var page = TradingPage.dashboard
    private(set) var selected: Instrument
    var range = ChartRange.quarter
    var preview: OrderPreview?
    private var drafts: [Instrument.ID: OrderDraft] = [:]

    init(id: UUID, store: TradingStore) {
        workspaceID = id
        self.store = store
        selected = store.snapshot.instruments[0]
    }

    // M0의 계좌는 탭 생성 시 주입되고 바뀌지 않는다.
    var draft: OrderDraft {
        get { drafts[selected.id] ?? OrderDraft(price: selected.price.description) }
        set {
            preview = nil
            drafts[selected.id] = newValue
        }
    }

    func navigate(_ destination: TradingPage) {
        preview = nil
        page = destination
    }

    func select(_ item: Instrument, openChart: Bool = false) {
        selected = item
        navigate(openChart || page != .dashboard ? .chart : .dashboard)
    }

    func showPreview() {
        guard page == .order, preview == nil,
              let price = draft.limit(for: selected), let quantity = draft.shares else { return }
        preview = OrderPreview(account: account.accountLabel, instrument: selected,
                               side: draft.side, price: price, quantity: quantity)
    }

    func step(price: Bool, direction: Int) {
        let unit = price ? selected.tick : 1
        let current = price ? draft.limit(for: selected) : draft.shares
        let next = max(unit, (current ?? 0) + Decimal(direction) * unit)
        var updated = draft
        if price { updated.price = next.description } else { updated.quantity = next.description }
        if price ? updated.limit(for: selected) != nil : updated.shares != nil { draft = updated }
    }
}
