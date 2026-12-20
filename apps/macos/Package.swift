// swift-tools-version: 6.3
// Package manifest for the Aurotrone macOS companion (menu bar app + IPC library).

import PackageDescription

let package = Package(
    name: "Aurotrone",
    platforms: [
        .macOS("26.2"),
    ],
    products: [
        .library(name: "AurotroneIPC", targets: ["AurotroneIPC"]),
        .library(name: "AurotroneDiscovery", targets: ["AurotroneDiscovery"]),
        .executable(name: "Aurotrone", targets: ["Aurotrone"]),
        .executable(name: "aurotrone-mac", targets: ["AurotroneMacCLI"]),
    ],
    dependencies: [
        .package(url: "https://github.com/sindresorhus/KeyboardShortcuts", exact: "3.1.0"),
        .package(url: "https://github.com/swiftlang/swift-subprocess.git", from: "1.0.0"),
        .package(url: "https://github.com/apple/swift-log.git", from: "1.15.1"),
        .package(url: "https://github.com/sparkle-project/Sparkle", exact: "2.10.1"),
        .package(url: "https://github.com/aurotrone/Peekaboo.git", exact: "4.9.6"),
        .package(url: "https://github.com/pointfreeco/swift-concurrency-extras", from: "1.4.1"),
        .package(path: "../shared/AurotroneKit"),
        .package(path: "../shared/AurotroneMLXTTSProtocol"),
        .package(path: "../shared/AurotroneKit/Tests/AurotroneWebKitTestSupport"),
        .package(path: "../swabble"),
    ],
    targets: [
        .target(
            name: "AurotroneCameraPTZNative",
            path: "Sources/AurotroneCameraPTZNative",
            publicHeadersPath: "include",
            linkerSettings: [
                .linkedFramework("CoreFoundation"),
                .linkedFramework("IOKit"),
            ]),
        .target(
            name: "AurotroneIPC",
            dependencies: [.product(name: "AurotroneNativeState", package: "AurotroneKit")],
            swiftSettings: [
                .enableUpcomingFeature("StrictConcurrency"),
            ]),
        .target(
            name: "AurotroneDiscovery",
            dependencies: [
                .product(name: "AurotroneKit", package: "AurotroneKit"),
                .product(name: "Subprocess", package: "swift-subprocess"),
            ],
            path: "Sources/AurotroneDiscovery",
            swiftSettings: [
                .enableUpcomingFeature("StrictConcurrency"),
            ]),
        .executableTarget(
            name: "Aurotrone",
            dependencies: [
                "AurotroneIPC",
                "AurotroneDiscovery",
                "AurotroneCameraPTZNative",
                .product(name: "AurotroneNativeState", package: "AurotroneKit"),
                .product(name: "AurotroneKit", package: "AurotroneKit"),
                .product(name: "AurotroneChatUI", package: "AurotroneKit"),
                .product(name: "AurotroneMLXTTSProtocol", package: "AurotroneMLXTTSProtocol"),
                .product(name: "AurotroneProtocol", package: "AurotroneKit"),
                .product(name: "SwabbleKit", package: "swabble"),
                .product(name: "Subprocess", package: "swift-subprocess"),
                .product(name: "Logging", package: "swift-log"),
                .product(name: "Sparkle", package: "Sparkle"),
                .product(name: "PeekabooBridge", package: "Peekaboo"),
                .product(name: "PeekabooAutomationKit", package: "Peekaboo"),
                .product(name: "ConcurrencyExtras", package: "swift-concurrency-extras"),
                .product(name: "KeyboardShortcuts", package: "KeyboardShortcuts"),
            ],
            exclude: [
                "Resources/Info.plist",
                "Resources/Localizable.xcstrings",
            ],
            resources: [
                .copy("Resources/Aurotrone.icns"),
                .copy("Resources/NativeSessionCatalogs.json"),
                .copy("Resources/AppIcons"),
                .copy("Resources/DeviceModels"),
                .copy("Resources/ProviderIcons"),
            ],
            swiftSettings: [
                .enableUpcomingFeature("StrictConcurrency"),
            ]),
        .executableTarget(
            name: "AurotroneMacCLI",
            dependencies: [
                "AurotroneIPC",
                "AurotroneDiscovery",
                .product(name: "AurotroneNativeState", package: "AurotroneKit"),
                .product(name: "AurotroneKit", package: "AurotroneKit"),
                .product(name: "AurotroneProtocol", package: "AurotroneKit"),
            ],
            path: "Sources/AurotroneMacCLI",
            swiftSettings: [
                .enableUpcomingFeature("StrictConcurrency"),
            ]),
        .testTarget(
            name: "AurotroneIPCTests",
            dependencies: [
                "AurotroneIPC",
                .product(name: "AurotroneNativeState", package: "AurotroneKit"),
                "Aurotrone",
                "AurotroneMacCLI",
                "AurotroneDiscovery",
                .product(name: "AurotroneWebKitTestSupport", package: "AurotroneWebKitTestSupport"),
                .product(name: "AurotroneChatUI", package: "AurotroneKit"),
                .product(name: "AurotroneKit", package: "AurotroneKit"),
                .product(name: "AurotroneMLXTTSProtocol", package: "AurotroneMLXTTSProtocol"),
                .product(name: "AurotroneProtocol", package: "AurotroneKit"),
                .product(name: "SwabbleKit", package: "swabble"),
            ],
            swiftSettings: [
                .enableUpcomingFeature("StrictConcurrency"),
                .enableExperimentalFeature("SwiftTesting"),
            ]),
    ])
