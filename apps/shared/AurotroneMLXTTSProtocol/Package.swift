// swift-tools-version: 6.3

import PackageDescription

let package = Package(
    name: "AurotroneMLXTTSProtocol",
    platforms: [
        .macOS(.v15),
    ],
    products: [
        .library(name: "AurotroneMLXTTSProtocol", targets: ["AurotroneMLXTTSProtocol"]),
    ],
    targets: [
        .target(name: "AurotroneMLXTTSProtocol"),
        .testTarget(
            name: "AurotroneMLXTTSProtocolTests",
            dependencies: ["AurotroneMLXTTSProtocol"]),
    ])
