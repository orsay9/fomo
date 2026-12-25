import Foundation

protocol EngineClient {
    func snapshot() throws -> Snapshot
}

struct MockEngineClient: EngineClient {
    let bundle: Bundle
    init(bundle: Bundle = .main) { self.bundle = bundle }

    func snapshot() throws -> Snapshot {
        guard let url = bundle.url(forResource: "workspace", withExtension: "json") else {
            throw CocoaError(.fileNoSuchFile)
        }
        let data = try Data(contentsOf: url)
        let snapshot = try JSONDecoder().decode(Snapshot.self, from: data)
        guard snapshot.source == "synthetic", !snapshot.instruments.isEmpty,
              Set(snapshot.instruments.map(\.id)).count == snapshot.instruments.count,
              snapshot.instruments.allSatisfy({ $0.tick > 0 && $0.price > $0.change }) else {
            throw CocoaError(.fileReadCorruptFile)
        }
        return snapshot
    }
}

@propertyWrapper
struct Amount: Decodable {
    let wrappedValue: Decimal
    init(from decoder: Decoder) throws {
        let value = try decoder.singleValueContainer().decode(String.self)
        guard let number = Decimal(string: value, locale: Locale(identifier: "en_US_POSIX")) else {
            throw CocoaError(.fileReadCorruptFile)
        }
        wrappedValue = number
    }
}

enum Currency: String, Decodable {
    case KRW, USD

    func format(_ amount: Decimal) -> String {
        let value = amount.formatted(.number.locale(Locale(identifier: "ko_KR"))
            .precision(.fractionLength(self == .USD ? 2 : 0)))
        return self == .USD ? "$" + value : value + "원"
    }
}

struct Instrument: Decodable, Identifiable {
    struct ID: Hashable {
        let market, symbol: String
    }
    let name, market, symbol: String
    let currency: Currency
    @Amount var price: Decimal
    @Amount var change: Decimal
    @Amount var tick: Decimal
    @Amount var quantity: Decimal
    let average: String?
    var id: ID { ID(market: market, symbol: symbol) }
    var percent: String {
        let value = (100 * change / (price - change)).formatted(
            .number.locale(Locale(identifier: "ko_KR")).precision(.fractionLength(2)))
        return (change > 0 ? "+" : "") + value + "%"
    }
}

struct PastOrder: Decodable, Identifiable {
    let orderId, market, symbol, side, status, scope, localTime: String
    let currency: Currency
    @Amount var quantity: Decimal
    @Amount var filled: Decimal
    @Amount var open: Decimal
    @Amount var limitPrice: Decimal
    var id: String { orderId }
}

struct Snapshot: Decodable {
    let source, accountRef, accountLabel, asOf: String
    @Amount var baseRate: Decimal
    @Amount var cashKRW: Decimal
    @Amount var cashUSD: Decimal
    let instruments: [Instrument]
    let orders: [PastOrder]

    var holdings: [Instrument] { instruments.filter { $0.quantity > 0 } }
    var stocks: Decimal {
        holdings.reduce(0) { $0 + $1.quantity * $1.price * ($1.currency == .USD ? baseRate : 1) }
    }
    var cash: Decimal { cashKRW + cashUSD * baseRate }
    var total: Decimal { stocks + cash }
}

final class TradingStore {
    let snapshot: Snapshot
    init(client: any EngineClient) throws { snapshot = try client.snapshot() }
}
