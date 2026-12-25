// swift-tools-version: 6.0
import PackageDescription

let package = Package(
    name: "FOMO",
    platforms: [.macOS(.v14)],
    targets: [
        .executableTarget(name: "FOMO", path: ".", exclude: ["Tests", "FOMO.xcodeproj", "Info.plist"],
                          sources: ["App", "AppShell", "EngineClient", "Trading"]),
        .testTarget(name: "FOMOTests", dependencies: ["FOMO"], path: "Tests")
    ]
)
