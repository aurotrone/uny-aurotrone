// swift-tools-version: 6.3
import PackageDescription

let package = Package(
    name: "SidebarAttentionFixture",
    platforms: [.macOS(.v15)],
    dependencies: [.package(path: "../../../../shared/AurotroneKit")],
    targets: [.executableTarget(
        name: "SidebarAttentionFixture",
        dependencies: [.product(name: "AurotroneChatUI", package: "AurotroneKit")],
        path: ".",
        exclude: ["README.md"],
        sources: ["Fixture.swift"])])
