// swift-tools-version: 6.3

import PackageDescription

let package = Package(
    name: "AurotroneWebKitTestSupport",
    platforms: [.macOS(.v15)],
    products: [
        .library(name: "AurotroneWebKitTestSupport", targets: ["AurotroneWebKitTestSupport"]),
    ],
    targets: [
        .target(
            name: "AurotroneWebKitTestSupport",
            linkerSettings: [.linkedFramework("WebKit")]),
    ])
