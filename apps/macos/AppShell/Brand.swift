import SwiftUI

enum Brand {
    static let name = "fomo"
    static let about = "\(name) 정보"

    static let ink = adaptive(0x253650, 0xE2E6ED)
    static let muted = adaptive(0x52647F, 0xB2BBC9)
    static let accent = adaptive(0x415F9D, 0xAEC6ED)
    static let surface = adaptive(0xFFFFFF, 0x20242C)
    static let rail = adaptive(0xF8FAFD, 0x1B1F26)
    static let selection = adaptive(0xEAF3FF, 0x303C4C)
    static let tab = adaptive(0xFFFFFF, 0x3A424F)
    static let sky = adaptive(0xECF9FE, 0x293841)
    static let lilac = adaptive(0xF4F1FD, 0x343242)
    static let header = LinearGradient(colors: [sky, selection, lilac], startPoint: .leading, endPoint: .trailing)

    static let actionInk = adaptive(0x213D68, 0x182D51)
    static let actionSky = adaptive(0xA7DFF6, 0x91D5F2)
    static let actionLilac = adaptive(0xC7C9FA, 0xB5B9F6)
    static let action = LinearGradient(colors: [actionSky, actionLilac], startPoint: .leading, endPoint: .trailing)

    static let rise = adaptive(0xA6375B, 0xF0A7B9)
    static let fall = adaptive(0x2E609D, 0x9BC2EA)
    static let bid = adaptive(0xFEF5F8, 0x352D36)
    static let ask = adaptive(0xF3F8FF, 0x293441)

    private static func adaptive(_ light: Int, _ dark: Int) -> Color {
        Color(nsColor: NSColor(name: nil) { appearance in
            let rgb = appearance.bestMatch(from: [.aqua, .darkAqua]) == .darkAqua ? dark : light
            return NSColor(srgbRed: CGFloat(rgb >> 16) / 255, green: CGFloat((rgb >> 8) & 255) / 255,
                           blue: CGFloat(rgb & 255) / 255, alpha: 1)
        })
    }
}

struct Wordmark: View {
    let size: CGFloat

    var body: some View {
        HStack(spacing: size * 0.29) {
            Text("🫧").font(.system(size: size * 1.18)).accessibilityHidden(true)
            Text(Brand.name).font(.system(size: size, weight: .bold, design: .rounded))
                .foregroundStyle(Brand.accent)
        }
    }
}
