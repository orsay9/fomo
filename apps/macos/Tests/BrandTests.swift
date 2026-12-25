import SwiftUI
import Testing
@testable import FOMO

@MainActor
struct BrandTests {
    @Test func modeCycleAndIcons() {
        var mode = DisplayMode.system
        for (name, symbol) in [("system", "display"), ("light", "sun.max"), ("dark", "moon")] {
            #expect(mode.symbol == symbol)
            #expect(DisplayMode(rawValue: name) == mode)
            mode = mode.next
        }
        #expect(mode == .system)
        #expect(DisplayMode.dark.next.title == "시스템 자동 모드")
    }

    @Test func onlyAutomaticModeInheritsAppearance() {
        #expect(DisplayMode.system.scheme == nil)
        #expect(DisplayMode.light.scheme == .light)
        #expect(DisplayMode.dark.scheme == .dark)
    }

    @Test func displayName() throws {
        #expect(Brand.name == "fomo")
        #expect(Brand.about == "fomo 정보")
        let bundle = try demo().bundle
        for key in ["CFBundleName", "CFBundleDisplayName"] {
            #expect(bundle.object(forInfoDictionaryKey: key) as? String == Brand.name)
        }
    }

    @Test func lightSurfaces() throws {
        let appearance = try #require(NSAppearance(named: .aqua))
        appearance.performAsCurrentDrawingAppearance {
            let sidebar = luminance(Brand.rail)
            let selected = luminance(Brand.selection)
            #expect(luminance(Brand.surface) > sidebar)
            #expect(sidebar > selected)
            for background in [Brand.sky, Brand.selection, Brand.lilac] {
                let brightness = luminance(background)
                #expect(brightness > 0.87 && brightness < luminance(Brand.tab))
            }
        }
    }

    @Test func darkSurfaces() throws {
        let appearance = try #require(NSAppearance(named: .darkAqua))
        appearance.performAsCurrentDrawingAppearance {
            let sidebar = luminance(Brand.rail)
            let surface = luminance(Brand.surface)
            #expect(sidebar < surface && surface < luminance(Brand.selection))
            for background in [Brand.sky, Brand.selection, Brand.lilac] {
                #expect(luminance(background) < luminance(Brand.tab))
            }
        }
    }

    @Test func textContrast() throws {
        for mode in [NSAppearance.Name.aqua, .darkAqua] {
            let appearance = try #require(NSAppearance(named: mode))
            appearance.performAsCurrentDrawingAppearance {
                for background in [Brand.surface, Brand.rail, Brand.selection] {
                    for color in [Brand.ink, Brand.muted, Brand.rise, Brand.fall, Brand.accent] {
                        check(color, on: background)
                    }
                }
                for background in [Brand.tab, Brand.sky, Brand.lilac] {
                    check(Brand.accent, on: background)
                    check(Brand.muted, on: background)
                }
                check(Brand.ink, on: Brand.bid)
                check(Brand.ink, on: Brand.ask)
                check(Brand.rise, on: Brand.bid)
                check(Brand.fall, on: Brand.ask)
                check(Brand.actionInk, on: Brand.actionSky)
                check(Brand.actionInk, on: Brand.actionLilac)
            }
        }
    }

    private func check(_ text: Color, on background: Color) {
        let a = luminance(text), b = luminance(background)
        let ratio = (max(a, b) + 0.05) / (min(a, b) + 0.05)
        #expect(ratio >= 4.5, "\(text) / \(background)")
    }

    private func luminance(_ color: Color) -> CGFloat {
        guard let rgb = NSColor(color).usingColorSpace(.sRGB) else {
            Issue.record("색상을 sRGB로 변환할 수 없습니다.")
            return 0
        }
        func linear(_ value: CGFloat) -> CGFloat {
            value <= 0.04045 ? value / 12.92 : pow((value + 0.055) / 1.055, 2.4)
        }
        return 0.2126 * linear(rgb.redComponent) + 0.7152 * linear(rgb.greenComponent)
            + 0.0722 * linear(rgb.blueComponent)
    }
}
