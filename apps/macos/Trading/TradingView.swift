import SwiftUI

extension WorkspaceModule {
    static func trading(store: TradingStore) -> WorkspaceModule {
        WorkspaceModule(id: "trading", title: "주식 거래", icon: "chart.xyaxis.line",
                        model: { TradingWorkspaceModel(id: $0, store: store) }) {
            TradingView(model: $0)
        }
    }
}

struct TradingView: View {
    @Bindable var model: TradingWorkspaceModel
    private var item: Instrument { model.selected }
    private var account: Snapshot { model.account }

    var body: some View {
        GeometryReader { geometry in
            let sidebar = min(280, max(180, geometry.size.width * 0.2))
            let inset: CGFloat = geometry.size.width < 1050 ? 20 : 32
            VStack(spacing: 0) {
                HStack(spacing: 0) {
                    Label(account.accountLabel, systemImage: "wallet.bifold")
                        .fontWeight(.semibold).padding(.leading, 22)
                        .frame(width: sidebar, alignment: .leading)
                    HStack(spacing: inset) {
                        ForEach(TradingPage.allCases, id: \.self) { page in
                            let active = model.page == page
                            Button { model.navigate(page) } label: {
                                Text(page.rawValue).fontWeight(.semibold)
                                    .foregroundStyle(active ? Brand.accent : Brand.muted)
                                    .frame(height: 56).contentShape(Rectangle())
                                    .overlay(alignment: .bottom) {
                                        if active { Rectangle().fill(Brand.accent).frame(height: 3) }
                                    }
                            }
                            .buttonStyle(.plain)
                            .accessibilityLabel("거래 메뉴 \(page.rawValue)")
                            .accessibilityAddTraits(active ? .isSelected : [])
                        }
                    }.padding(.leading, inset)
                    Spacer()
                }
                Divider()
                HStack(spacing: 0) {
                    watchlist.frame(width: sidebar).background(Brand.rail)
                    Divider()
                    Group {
                        switch model.page {
                        case .dashboard: dashboard(inset)
                        case .chart: chart
                        case .order: OrderView(model: model)
                        case .positions: positions
                        case .history: history
                        }
                    }
                    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
                    .padding(.horizontal, inset).padding(.vertical, 22)
                }
                Divider()
                HStack {
                    Text("모의 계좌  ·  실제 주문 불가")
                    Spacer()
                    Text("주식 거래  /  \(model.page.rawValue)" +
                         ([.history, .positions].contains(model.page) ? "" : "  /  \(item.name)"))
                }
                .font(.system(size: 12)).foregroundStyle(Brand.muted)
                .padding(.horizontal, 18).frame(height: 34).background(Brand.rail)
            }
            .background(Brand.surface)
            .font(.system(size: 14)).monospacedDigit()
        }
    }

    private var watchlist: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text("관심종목").font(.headline).foregroundStyle(Brand.muted)
                .padding(.leading, 12).padding(.bottom, 8)
            ForEach(account.instruments) { stock in
                let active = stock.id == item.id
                Button { model.select(stock) } label: {
                    VStack(alignment: .leading, spacing: 8) {
                        Text(stock.name).fontWeight(.semibold)
                        HStack(spacing: 4) {
                            Text(stock.quote)
                            Spacer(minLength: 0)
                            Text(stock.percent).foregroundStyle(stock.tint)
                        }.font(.system(size: 13))
                    }
                    .padding(.horizontal, 10).padding(.vertical, 14)
                    .background(active ? Brand.selection : .clear, in: RoundedRectangle(cornerRadius: 9))
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityAddTraits(active ? .isSelected : [])
            }
            Spacer()
        }.padding(.horizontal, 10).padding(.top, 22)
    }

    private func summary(_ title: String, _ value: Decimal, size: CGFloat) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(title).font(.system(size: 13)).foregroundStyle(Brand.muted)
            Text(Currency.KRW.format(value)).font(.system(size: size, weight: .bold))
        }
        .alignmentGuide(.firstTextBaseline) { $0[.lastTextBaseline] }
    }

    private func dashboard(_ inset: CGFloat) -> some View {
        VStack(spacing: 0) {
            HStack(alignment: .firstTextBaseline) {
                summary("증권 계좌 평가액", account.total, size: inset < 30 ? 26 : 31)
                Spacer()
                summary("보유 주식", account.stocks, size: inset < 30 ? 17 : 20)
                Spacer()
                summary("현금", account.cash, size: inset < 30 ? 17 : 20)
                Spacer()
                Button("잔고 보기  ›") { model.navigate(.positions) }.buttonStyle(.link).foregroundStyle(Brand.accent)
            }
            Text("환산 기준  1 USD = \(Currency.KRW.format(account.baseRate))")
                .font(.system(size: 12)).foregroundStyle(Brand.muted)
                .frame(maxWidth: .infinity, alignment: .trailing).padding(.vertical, 8)
            Divider()
            HStack(alignment: .top, spacing: inset) {
                VStack(spacing: 14) {
                    HStack(alignment: .top) {
                        Quote(item: item)
                        Spacer()
                        Button("차트 열기  ↗") { model.navigate(.chart) }.buttonStyle(.link).foregroundStyle(Brand.accent)
                    }
                    PriceTrend(item: item, range: .quarter, asOf: account.asOf)
                }
                Divider()
                VStack(spacing: 18) {
                    OrderBook(item: item)
                    Button { model.navigate(.order) } label: {
                        Text("주문하기").frame(maxWidth: .infinity)
                    }.buttonStyle(OrderButtonStyle())
                }.frame(width: inset < 30 ? 195 : 240)
            }.padding(.top, 22)
        }
    }

    private var chart: some View {
        VStack(spacing: 24) {
            HStack(alignment: .top) {
                Quote(item: item)
                Spacer()
                VStack(alignment: .trailing, spacing: 22) {
                    Picker("차트 기간", selection: $model.range) {
                        ForEach(ChartRange.allCases, id: \.self) { Text($0.rawValue).tag($0) }
                    }.pickerStyle(.segmented).labelsHidden().frame(width: 270)
                    Button("주문하기  ›") { model.navigate(.order) }.buttonStyle(.link).foregroundStyle(Brand.accent)
                }
            }
            PriceTrend(item: item, range: model.range, asOf: account.asOf)
        }
    }

    private var positions: some View {
        VStack(alignment: .leading, spacing: 18) {
            summary("보유 주식", account.stocks, size: 26)
            HStack {
                Text("종목")
                Spacer()
                columns(["수량", "평균 단가", "평가 금액"])
            }.foregroundStyle(Brand.muted)
            ForEach(account.holdings) { stock in
                Divider()
                Button { model.select(stock, openChart: true) } label: {
                    HStack {
                        Text(stock.name).fontWeight(.semibold)
                        Image(systemName: "arrow.up.right").foregroundStyle(Brand.accent)
                        Spacer()
                        columns([stock.quantity.description + "주",
                                 stock.average.flatMap { Decimal(string: $0) }.map(stock.currency.format) ?? "—",
                                 stock.currency.format(stock.price * stock.quantity)])
                    }.contentShape(Rectangle())
                }.buttonStyle(.plain).accessibilityHint("차트 열기")
            }
            Divider()
            Text("현금  \(Currency.KRW.format(account.cashKRW))  ·  \(Currency.USD.format(account.cashUSD))")
            Text("환산 기준  1 USD = \(Currency.KRW.format(account.baseRate))").foregroundStyle(Brand.muted)
        }
    }

    private func columns(_ values: [String]) -> some View {
        ForEach(values.indices, id: \.self) { index in
            Text(values[index]).frame(width: 116, alignment: .trailing)
        }
    }

    private var history: some View {
        VStack(alignment: .leading, spacing: 20) {
            Text("오늘의 주문").font(.title2.bold())
            ForEach(account.orders) { order in
                let stock = account.instruments.first { $0.market == order.market && $0.symbol == order.symbol }
                Divider()
                HStack {
                    VStack(alignment: .leading, spacing: 6) {
                        Text(stock?.name ?? order.symbol).fontWeight(.semibold)
                        Text("\(order.localTime)  ·  지정가 \(order.side == "BUY" ? "매수" : "매도")")
                            .foregroundStyle(Brand.muted)
                    }
                    Spacer()
                    columns([order.scope == "OPEN" ? "진행 · 미체결" : "종료 · 체결 완료",
                             order.quantity.description + "주", order.currency.format(order.limitPrice)])
                }
            }
        }
    }
}
