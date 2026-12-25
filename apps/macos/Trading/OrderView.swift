import SwiftUI

struct OrderView: View {
    @Bindable var model: TradingWorkspaceModel
    @FocusState private var previewFocused: Bool
    @FocusState private var editingPrice: Bool?
    @AccessibilityFocusState private var readingPreview: Bool

    private var item: Instrument { model.selected }
    private var total: String {
        guard let price = model.draft.limit(for: item), let shares = model.draft.shares else { return "—" }
        return item.currency.format(price * shares)
    }

    var body: some View {
        HStack(alignment: .top, spacing: 36) {
            VStack(alignment: .leading, spacing: 20) {
                Quote(item: item)
                OrderBook(item: item)
            }
            .frame(maxWidth: .infinity)
            VStack(spacing: 16) {
                Picker("주문 방향", selection: $model.draft.side) {
                    ForEach(Side.allCases, id: \.self) { Text($0.rawValue).tag($0) }
                }.pickerStyle(.segmented).labelsHidden().controlSize(.large)
                field(price: true)
                Divider()
                field(price: false)
                Divider()
                HStack { Text("주문 금액"); Spacer(); Text(total).fontWeight(.bold).textSelection(.enabled) }
                if let error = model.draft.error(for: item) {
                    Text(error).foregroundStyle(Brand.rise).font(.callout)
                }
                Button { model.showPreview() } label: {
                    Text("주문 미리보기").frame(maxWidth: .infinity)
                }
                .buttonStyle(OrderButtonStyle())
                .focusable(true, interactions: .edit)
                .focused($previewFocused).accessibilityFocused($readingPreview)
                .onKeyPress(.space) { model.showPreview(); return .handled }
                .onKeyPress(.return) { model.showPreview(); return .handled }
                .disabled(model.draft.error(for: item) != nil)
                Text("모의 계좌  ·  전송 기능 없음").font(.callout).foregroundStyle(Brand.muted)
            }
            .padding(20)
            .frame(minWidth: 330, maxWidth: .infinity)
            .overlay(RoundedRectangle(cornerRadius: 12).stroke(Brand.muted.opacity(0.22)))
        }
        .sheet(item: $model.preview, onDismiss: {
            // 시트가 닫히며 AppKit이 이전 입력란을 복원한 다음 버튼에 포커스를 준다.
            Task { @MainActor in
                await Task.yield()
                previewFocused = true
                readingPreview = true
            }
        }) { OrderPreviewView(order: $0) }
    }

    private func field(price: Bool) -> some View {
        let unit = price ? item.currency.rawValue : "주"
        let label = price ? "지정가" : "수량"
        return HStack {
            Text(label)
            TextField(label, text: price ? $model.draft.price : $model.draft.quantity)
                .labelsHidden().multilineTextAlignment(.trailing)
                .focused($editingPrice, equals: price)
                .textFieldStyle(.plain).padding(.vertical, 6).padding(.horizontal, 8)
                .background(Brand.rail, in: RoundedRectangle(cornerRadius: 7))
                .overlay {
                    RoundedRectangle(cornerRadius: 7)
                        .stroke(editingPrice == price ? Brand.accent : Brand.muted.opacity(0.24),
                                lineWidth: editingPrice == price ? 2 : 1)
                        .allowsHitTesting(false)
                }
                .onSubmit { model.showPreview() }
                .accessibilityLabel("\(label), \(unit)").controlSize(.large)
            Text(unit).foregroundStyle(Brand.muted)
            Stepper(label) {
                model.step(price: price, direction: 1)
            } onDecrement: {
                model.step(price: price, direction: -1)
            }.labelsHidden().accessibilityLabel("\(label) 조절, \(unit)")
        }
    }
}

struct OrderPreviewView: View {
    let order: OrderPreview
    @Environment(\.dismiss) private var dismiss

    private func row(_ title: String, value: String) -> some View {
        HStack {
            Text(title).foregroundStyle(Brand.muted)
            Spacer()
            Text(value)
        }.accessibilityElement(children: .combine)
    }

    var body: some View {
        VStack(spacing: 14) {
            Text("주문 미리보기").font(.title2.bold())
            Divider()
            row("계좌", value: order.account)
            row("종목", value: "\(order.instrument.name) · \(order.instrument.symbol)")
            row("시장 · 통화", value: "\(order.instrument.market) · \(order.instrument.currency.rawValue)")
            row("주문 방향", value: order.side.rawValue)
            row("지정가", value: order.instrument.currency.format(order.price))
            row("수량", value: order.quantity.description + "주")
            Divider()
            row("주문 금액", value: order.instrument.currency.format(order.total)).font(.headline)
            Text("수수료 제외  ·  실제 주문은 전송되지 않습니다.").foregroundStyle(Brand.muted)
            Button("돌아가기") { dismiss() }.keyboardShortcut(.cancelAction).controlSize(.large)
        }
        .padding(28).frame(width: 410).monospacedDigit()
        .foregroundStyle(Brand.ink).background(Brand.surface)
    }
}
