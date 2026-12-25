import SwiftUI

struct OrderButtonStyle: ButtonStyle {
    @Environment(\.isEnabled) private var enabled

    func makeBody(configuration: Configuration) -> some View {
        configuration.label.fontWeight(.semibold).foregroundStyle(Brand.actionInk)
            .frame(height: 38)
            .background(Brand.action, in: RoundedRectangle(cornerRadius: 8))
            .opacity(enabled ? (configuration.isPressed ? 0.75 : 1) : 0.45)
    }
}

extension Instrument {
    var tint: Color { change == 0 ? Brand.muted : change > 0 ? Brand.rise : Brand.fall }
    var quote: String { currency.format(price) }
    var delta: String { (change < 0 ? "−" : change > 0 ? "+" : "") + currency.format(abs(change)) }
}

struct Quote: View {
    let item: Instrument
    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack(alignment: .firstTextBaseline) {
                Text(item.name).font(.system(size: 19, weight: .semibold))
                Text(item.currency == .USD ? item.market : item.symbol).foregroundStyle(Brand.muted)
            }
            Text(item.quote).font(.system(size: 30, weight: .bold))
            Text("\(item.delta) (\(item.percent))").foregroundStyle(item.tint)
                .accessibilityLabel("전일 대비 \(item.delta), \(item.percent)")
        }
    }
}

struct OrderBook: View {
    let item: Instrument
    private let sizes = [2411, 1420, 836, 1058, 2264, 1320]

    var body: some View {
        VStack(spacing: 4) {
            HStack {
                Text("호가").fontWeight(.semibold)
                Spacer()
                Text("잔량 (주)").foregroundStyle(Brand.muted)
            }.padding(.bottom, 8)
            ForEach(sizes.indices, id: \.self) { index in
                let price = item.currency.format(item.price + Decimal(3 - index) * item.tick)
                let ask = index < 3
                let tint: Color = ask ? Brand.fall : Brand.rise
                HStack {
                    Text(price).fontWeight(.semibold).foregroundStyle(tint)
                        .frame(minWidth: 76, alignment: .trailing)
                    Spacer()
                    Text(sizes[index].formatted(.number.locale(Locale(identifier: "ko_KR"))))
                }
                .padding(.horizontal, 12).frame(height: 30)
                .background(ask ? Brand.ask : Brand.bid, in: RoundedRectangle(cornerRadius: 4))
                .accessibilityElement(children: .ignore)
                .accessibilityLabel("\(ask ? "매도" : "매수") 호가 \(price), 잔량 \(sizes[index])주")
            }
        }
    }
}

struct PriceTrend: View {
    let item: Instrument
    let range: ChartRange
    let asOf: String

    // 시안처럼 종목과 기간으로 시드를 고정한다. 그래프 좌표에만 부동소수점을 쓴다.
    static func series(for item: Instrument, range: ChartRange) -> [Double] {
        var seed = item.symbol.utf8.reduce(range.days) { ($0 * 31 + Int($1)) % 2147483647 }
        var value = 0.0
        return (0..<range.days).map { index in
            seed = seed * 16807 % 2147483647
            value = value * 0.84 + (Double(seed) / 2147483647 - 0.5) * 0.92
            let t = Double(index) / Double(range.days - 1)
            return value + (item.change < 0 ? -1 : 1) * (3 * t + 0.35 * sin(t * 19))
        }
    }

    static func labels(for range: ChartRange, asOf: String) -> [String] {
        guard let end = ISO8601DateFormatter().date(from: asOf) else { return [] }
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: "Asia/Seoul")!
        let months = switch range {
        case .month: 1
        case .quarter: 3
        case .half: 6
        case .year: 12
        }
        return (0...3).map { i in
            let date = calendar.date(byAdding: months == 1 ? .day : .month,
                                     value: (i - 3) * (months == 1 ? 10 : months / 3), to: end)!
            let month = calendar.component(.month, from: date)
            if range == .year { return "\(calendar.component(.year, from: date) % 100).\(month)" }
            return "\(month).\(calendar.component(.day, from: date))"
        }
    }

    var body: some View {
        let points = Self.series(for: item, range: range)
        let low = points.min() ?? 0
        let span = max(0.01, (points.max() ?? 1) - low)
        let tint = item.tint
        VStack(spacing: 10) {
            Canvas { context, size in
                for index in 0...3 {
                    let y = size.height * (0.06 + 0.29 * CGFloat(index))
                    var grid = Path()
                    grid.move(to: CGPoint(x: 0, y: y))
                    grid.addLine(to: CGPoint(x: size.width, y: y))
                    context.stroke(grid, with: .color(Brand.muted.opacity(0.17)), lineWidth: 0.7)
                }
                var line = Path()
                line.addLines(points.enumerated().map { index, value in
                    CGPoint(x: size.width * Double(index) / Double(points.count - 1),
                            y: size.height * (0.93 - 0.87 * (value - low) / span))
                })
                var area = line
                area.addLine(to: CGPoint(x: size.width, y: size.height))
                area.addLine(to: CGPoint(x: 0, y: size.height))
                area.closeSubpath()
                let fill = Gradient(colors: [tint.opacity(0.16), Brand.lilac.opacity(0.24), Brand.lilac.opacity(0)])
                context.fill(area, with: .linearGradient(fill, startPoint: .zero,
                                                         endPoint: CGPoint(x: 0, y: size.height)))
                context.stroke(line, with: .color(tint.opacity(0.83)), style: StrokeStyle(lineWidth: 2, lineJoin: .round))
            }
            HStack {
                let ticks = Self.labels(for: range, asOf: asOf)
                ForEach(ticks.indices, id: \.self) { index in
                    if index != 0 { Spacer() }
                    Text(ticks[index])
                }
            }.font(.system(size: 12)).foregroundStyle(Brand.muted)
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("\(item.name) \(range.rawValue) 합성 일봉 차트")
    }
}
