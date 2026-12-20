import Foundation
import AurotroneKit
import XCTest
@testable import Aurotrone

final class CatalogInstallDeepLinkTests: XCTestCase {
    func testAuroHubLinkOpensTheMatchingCatalogPage() throws {
        let link = try XCTUnwrap(CatalogInstallDeepLink(url: XCTUnwrap(URL(
            string: "aurotrone://plugins/install?name=aurotrone-hello-world"))))
        XCTAssertEqual(link.packageName, "aurotrone-hello-world")
        XCTAssertEqual(link.dashboardPath, "/plugins/ch_b3BlbmNsYXctaGVsbG8td29ybGQ")
        XCTAssertNil(link.dashboardSearch)
    }

    func testTryLinkForwardsOnlyTheExampleDigestToTheMatchingPluginPage() throws {
        let digest = "65e617d9bbb01bf29fb1b55ecda1d03a731f697403019020d587c445c5069dbb"
        let url = try XCTUnwrap(URL(
            string: "aurotrone://plugins/try?name=%40owner%2Fscoped-plugin&example=\(digest)"))
        let link = try XCTUnwrap(CatalogInstallDeepLink(url: url))
        XCTAssertEqual(link.dashboardPath, "/plugins/ch_QG93bmVyL3Njb3BlZC1wbHVnaW4")
        XCTAssertEqual(link.dashboardSearch, "?tryPrompt=\(digest)")
        let gateway = try XCTUnwrap(URL(string: "https://gateway.example.test/control/#token=fixture-token"))
        let destination = try XCTUnwrap(DashboardRouteMap.dashboardURL(
            byAppendingSameAppPath: link.dashboardPath, search: link.dashboardSearch, to: gateway))
        XCTAssertEqual(
            destination.absoluteString,
            "https://gateway.example.test/control/plugins/ch_QG93bmVyL3Njb3BlZC1wbHVnaW4"
                + "?tryPrompt=\(digest)#token=fixture-token")
    }

    func testTryLinkWithMissingOrInvalidSelectorOnlyOpensThePlugin() throws {
        let digest = String(repeating: "a", count: 64)
        for query in [
            "",
            "&example=Write+something",
            "&example=\(digest)&example=\(digest)",
            "&example=\(digest)&action=install",
        ] {
            let url = try XCTUnwrap(URL(string: "aurotrone://plugins/try?name=example-plugin\(query)"))
            let link = try XCTUnwrap(CatalogInstallDeepLink(url: url))
            XCTAssertEqual(link.packageName, "example-plugin")
            XCTAssertNil(link.dashboardSearch)
        }
        let skill = try XCTUnwrap(URL(string: "aurotrone://skills/try?name=example-plugin&example=\(digest)"))
        XCTAssertNil(CatalogInstallDeepLink(url: skill))
    }

    func testScopedPackageNameSurvivesURLSearchParamsEncoding() throws {
        let link = try XCTUnwrap(CatalogInstallDeepLink(url: XCTUnwrap(URL(
            string: "aurotrone://plugins/install?name=%40owner%2Fscoped-plugin"))))
        XCTAssertEqual(link.packageName, "@owner/scoped-plugin")
        XCTAssertEqual(link.dashboardPath, "/plugins/ch_QG93bmVyL3Njb3BlZC1wbHVnaW4")
    }

    func testSkillLinkOpensReviewForTheExactPublisher() throws {
        let link = try XCTUnwrap(CatalogInstallDeepLink(url: XCTUnwrap(URL(
            string: "aurotrone://skills/install?name=%40alice%2Fcalendar"))))
        XCTAssertEqual(link.packageName, "@alice/calendar")
        XCTAssertEqual(link.dashboardPath, "/skills")
        XCTAssertEqual(link.dashboardSearch, "?aurohub=%40alice%2Fcalendar")
    }

    func testTemplateLinkOpensTheMatchingPublishedPackageReview() throws {
        for (name, path) in [
            ("travel-planner", "/templates/packages/travel-planner"),
            ("%40maker%2Ftravel-planner", "/templates/packages/%40maker%2Ftravel-planner"),
        ] {
            let link = try XCTUnwrap(CatalogInstallDeepLink(url: XCTUnwrap(URL(
                string: "aurotrone://templates/install?name=\(name)"))))
            XCTAssertEqual(link.dashboardPath, path)
        }
    }

    func testReviewDestinationsPreserveTheTrustedGatewayAndBasePath() throws {
        let base = try XCTUnwrap(URL(string: "https://gateway.example.test/control/#token=fixture-token"))
        for (family, expected) in [
            ("plugins", "/control/plugins/ch_QGFsaWNlL2NhbGVuZGFy"),
            ("skills", "/control/skills?aurohub=%40alice%2Fcalendar"),
            ("templates", "/control/templates/packages/%40alice%2Fcalendar"),
        ] {
            let link = try XCTUnwrap(CatalogInstallDeepLink(url: XCTUnwrap(URL(
                string: "aurotrone://\(family)/install?name=%40alice%2Fcalendar"))))
            let destination = try XCTUnwrap(DashboardRouteMap.dashboardURL(
                byAppendingSameAppPath: link.dashboardPath, search: link.dashboardSearch, to: base))
            XCTAssertEqual(destination.absoluteString, "https://gateway.example.test\(expected)#token=fixture-token")
        }
    }

    func testExternalLinksCannotSupplyCommandsOrGatewayAuthority() throws {
        for family in ["plugins", "skills", "templates"] {
            for raw in [
                "aurotrone://plugins/install?name=hello&name=other",
                "aurotrone://plugins/install?name=hello&url=https://attacker.example/plugin.tgz",
                "aurotrone://plugins/install?name=hello&gateway=https://attacker.example",
                "aurotrone://user@plugins/install?name=hello",
                "aurotrone://plugins:443/install?name=hello",
                "aurotrone://plugins/install?name=hello#enable",
                "aurotrone://plugins/install?name=../../plugin",
                "aurotrone://plugins/install?name=https://attacker.example/plugin.tgz",
                "aurotrone://plugins/install?name=hello%0Acommand",
                "aurotrone://plugins/install?name=hello%0A",
                "aurotrone://plugins/install?name=",
                "https://plugins/install?name=hello",
                "aurotrone://plugins/install?name=" + String(repeating: "a", count: 215),
                "aurotrone://plugins/install?name=hello&action=install",
                "aurotrone://plugins/install/extra?name=hello",
            ] {
                let input = raw.replacingOccurrences(of: "plugins", with: family)
                XCTAssertNil(try CatalogInstallDeepLink(url: XCTUnwrap(URL(string: input))), input)
            }
        }
    }
}
