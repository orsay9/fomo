import SwiftUI

enum DisplayMode: String {
    case system, light, dark

    var scheme: ColorScheme? {
        switch self {
        case .system: nil
        case .light: .light
        case .dark: .dark
        }
    }

    var symbol: String {
        switch self {
        case .system: "display"
        case .light: "sun.max"
        case .dark: "moon"
        }
    }

    var title: String {
        switch self {
        case .system: "시스템 자동 모드"
        case .light: "화이트 모드"
        case .dark: "다크 모드"
        }
    }

    var next: Self {
        switch self {
        case .system: .light
        case .light: .dark
        case .dark: .system
        }
    }
}

struct DisplayModeButton: View {
    @Environment(\.colorScheme) private var scheme
    @Binding var selection: DisplayMode

    var body: some View {
        let action = "\(selection.next.title)로 전환"
        Button { selection = selection.next } label: {
            Image(systemName: selection.symbol)
                .symbolRenderingMode(.monochrome)
                .font(.system(size: 15, weight: .regular))
                .foregroundStyle(Color(white: scheme == .dark ? 0.78 : 0.39))
                .frame(width: 28, height: 28)
                .contentShape(Rectangle())
        }
        .help("\(selection.title) · \(action)")
        .accessibilityLabel(action)
        .accessibilityValue(selection.title)
    }
}
