// swift-tools-version:5.7
import PackageDescription

let package = Package(
    name: "tauri-plugin-lai-speech",
    platforms: [.iOS(.v15)],
    products: [
        .library(name: "tauri-plugin-lai-speech", type: .static, targets: ["tauri-plugin-lai-speech"]),
    ],
    dependencies: [
        .package(name: "Tauri", path: "../.tauri/tauri-api"),
    ],
    targets: [
        .target(name: "tauri-plugin-lai-speech", dependencies: [.byName(name: "Tauri")], path: "Sources"),
    ]
)
