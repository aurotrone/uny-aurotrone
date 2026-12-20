// swift-tools-version: 6.3

import Foundation
import PackageDescription

// Native transport is an explicit build opt-in; ordinary app builds need no XCFramework.
let nativeIrohEnabled = ProcessInfo.processInfo.environment["AUROTRONE_IROH_NATIVE"] == "1"
let nativePackages: [Package.Dependency] = nativeIrohEnabled
    ? [.package(path: "../../../crates/aurotrone-iroh-ffi")] : []
let nativeDependencies: [Target.Dependency] = nativeIrohEnabled
    ? [.product(
        name: "AurotroneIroh",
        package: "aurotrone-iroh-ffi",
        condition: .when(platforms: [.iOS, .macOS]))] : []
let nativeSettings: [SwiftSetting] = nativeIrohEnabled
    ? [.define("AUROTRONE_IROH_NATIVE", .when(platforms: [.iOS, .macOS]))] : []

let package = Package(
    name: "AurotroneKit",
    platforms: [
        .iOS(.v18),
        .macOS(.v15),
        .watchOS(.v11),
    ],
    products: [
        .library(name: "AurotroneProtocol", targets: ["AurotroneProtocol"]),
        .library(name: "AurotroneNativeState", targets: ["AurotroneNativeState"]),
        .library(name: "AurotroneKit", targets: ["AurotroneKit"]),
        .library(name: "AurotroneChatUI", targets: ["AurotroneChatUI"]),
    ],
    traits: [
        .trait(name: "Talk", description: "ElevenLabs cloud TTS / talk support"),
        .default(enabledTraits: ["Talk"]),
    ],
    dependencies: nativePackages + [
        .package(path: "Tests/AurotroneWebKitTestSupport"),
        .package(url: "https://github.com/aurotrone/ElevenLabsKit", exact: "0.1.3"),
        .package(url: "https://github.com/groue/GRDB.swift.git", exact: "7.12.0"),
        .package(url: "https://github.com/mgriebling/SwiftMath", exact: "1.7.3"),
        .package(url: "https://github.com/swiftlang/swift-markdown", exact: "0.9.0"),
    ],
    targets: [
        .target(
            name: "AurotroneProtocol",
            path: "Sources/AurotroneProtocol",
            swiftSettings: [
                .enableUpcomingFeature("StrictConcurrency"),
            ],
            plugins: ["GenerateGatewayProtocol"]),
        .plugin(
            name: "GenerateGatewayProtocol",
            capability: .buildTool()),
        .target(
            name: "AurotroneNativeState",
            path: "Sources/AurotroneNativeState",
            swiftSettings: [
                .enableUpcomingFeature("StrictConcurrency"),
            ]),
        .target(
            name: "AurotroneKit",
            dependencies: nativeDependencies + [
                "AurotroneNativeState",
                "AurotroneProtocol",
                .product(
                    name: "ElevenLabsKit",
                    package: "ElevenLabsKit",
                    condition: .when(platforms: [.iOS, .macOS], traits: ["Talk"])),
            ],
            path: "Sources/AurotroneKit",
            resources: [
                .process("Resources"),
            ],
            swiftSettings: nativeSettings + [
                .enableUpcomingFeature("StrictConcurrency"),
            ]),
        .target(
            name: "AurotroneChatUI",
            dependencies: [
                "AurotroneKit",
                "AurotroneProtocol",
                .product(name: "GRDB", package: "GRDB.swift"),
                .product(name: "Markdown", package: "swift-markdown"),
                .product(name: "SwiftMath", package: "SwiftMath"),
            ],
            path: "Sources/AurotroneChatUI",
            resources: [
                .copy("Resources/Mermaid"),
                .process("Resources/ChatIcons.xcassets"),
            ],
            swiftSettings: [
                .enableUpcomingFeature("StrictConcurrency"),
            ]),
        .testTarget(
            name: "AurotroneKitTests",
            dependencies: nativeDependencies + [
                .product(
                    name: "AurotroneWebKitTestSupport",
                    package: "AurotroneWebKitTestSupport",
                    condition: .when(platforms: [.macOS])),
                "AurotroneKit",
                "AurotroneChatUI",
                "AurotroneProtocol",
                .product(name: "GRDB", package: "GRDB.swift"),
            ],
            path: "Tests/AurotroneKitTests",
            resources: [.copy("Fixtures")],
            swiftSettings: nativeSettings + [
                .enableUpcomingFeature("StrictConcurrency"),
                .enableExperimentalFeature("SwiftTesting"),
            ]),
        .testTarget(
            name: "AurotroneNativeStateTests",
            dependencies: ["AurotroneNativeState"],
            path: "Tests/AurotroneNativeStateTests",
            resources: [.copy("Fixtures")],
            swiftSettings: [
                .enableUpcomingFeature("StrictConcurrency"),
                .enableExperimentalFeature("SwiftTesting"),
            ]),
    ])
