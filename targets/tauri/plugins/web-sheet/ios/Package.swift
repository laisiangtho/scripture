// swift-tools-version:5.7
import PackageDescription

let package = Package(
    name: "tauri-plugin-lai-web-sheet",
    platforms: [.iOS(.v15)],
    products: [
        .library(name: "tauri-plugin-lai-web-sheet", type: .static, targets: ["tauri-plugin-lai-web-sheet"]),
    ],
    dependencies: [
        .package(name: "Tauri", path: "../.tauri/tauri-api"),
    ],
    targets: [
        .target(name: "tauri-plugin-lai-web-sheet", dependencies: [.byName(name: "Tauri")], path: "Sources"),
    ]
)
