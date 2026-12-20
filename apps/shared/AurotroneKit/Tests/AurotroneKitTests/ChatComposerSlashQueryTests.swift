import XCTest
@testable import AurotroneChatUI

final class ChatComposerSlashQueryTests: XCTestCase {
    func testPanelCompletesTheNameBeingTyped() {
        XCTAssertEqual(AurotroneChatComposer.slashQuery(forDraft: "/"), "")
        XCTAssertEqual(AurotroneChatComposer.slashQuery(forDraft: "/emil"), "emil")
        XCTAssertEqual(AurotroneChatComposer.slashQuery(forDraft: "  /emil_design_eng"), "emil_design_eng")
    }

    func testSpaceAfterTheNameClosesThePanel() {
        XCTAssertNil(AurotroneChatComposer.slashQuery(forDraft: "/emil_design_eng "))
        XCTAssertNil(AurotroneChatComposer.slashQuery(forDraft: "/release check this"))
        XCTAssertNil(AurotroneChatComposer.slashQuery(forDraft: "/new\n"))
        XCTAssertNil(AurotroneChatComposer.slashQuery(forDraft: "/ "))
    }

    func testSkillKeepsThePanelForItsArgument() {
        XCTAssertEqual(AurotroneChatComposer.slashQuery(forDraft: "/skill"), "skill")
        XCTAssertEqual(AurotroneChatComposer.slashQuery(forDraft: "/skill "), "skill ")
        XCTAssertEqual(AurotroneChatComposer.slashQuery(forDraft: "/skill git"), "skill git")
        XCTAssertNil(AurotroneChatComposer.slashQuery(forDraft: "/skill github "))
    }

    func testOtherTextHasNoPanel() {
        XCTAssertNil(AurotroneChatComposer.slashQuery(forDraft: "hello /emil"))
        XCTAssertNil(AurotroneChatComposer.slashQuery(forDraft: "//not a command"))
    }
}
