import XCTest
@testable import AurotroneChatUI

final class ChatCatalogOutputTests: XCTestCase {
    func testCatalogCutoffSurvivesCacheWithoutOfferingFullText() throws {
        let wire = Data(#"""
        [
          {"role":"assistant","content":"Partial","__aurotrone":{"catalogSource":true,"catalogTruncated":true}},
          {"role":"assistant","content":"[Output truncated]","__aurotrone":{"catalogSource":true}},
          {"role":"assistant","content":"Short preview","__aurotrone":{"truncated":true}},
          {"role":"assistant","content":"Still readable","__aurotrone":{"catalogTruncated":"true"}}
        ]
        """#.utf8)
        let decoder = JSONDecoder()
        let messages = try decoder.decode([AurotroneChatMessage].self, from: wire)
        let cached = try decoder.decode([AurotroneChatMessage].self, from: JSONEncoder().encode(messages))
        XCTAssertEqual(cached.map { $0.sourceMetadata?.catalogSource }, [true, true, nil, nil])
        XCTAssertEqual(cached.map { $0.sourceMetadata?.catalogTruncated }, [true, nil, nil, nil])
        XCTAssertEqual(cached.map(\.isTruncated), [false, false, true, false])
    }

    func testCatalogCutoffStaysWithItsToolOutput() throws {
        let wire = Data(#"""
        [
          {"role":"assistant","content":[{"type":"toolResult","toolCallId":"one","name":"read",
           "content":[{"type":"text","text":"Partial"}]}],"__aurotrone":{"catalogSource":true,"catalogTruncated":true}},
          {"role":"assistant","content":[{"type":"toolResult","toolCallId":"two","name":"read",
           "content":[{"type":"text","text":"Complete"}]}],"__aurotrone":{"catalogSource":true}}
        ]
        """#.utf8)
        let decoder = JSONDecoder()
        let messages = try decoder.decode([AurotroneChatMessage].self, from: wire)
        let cached = try decoder.decode([AurotroneChatMessage].self, from: JSONEncoder().encode(messages))
        let items = cached.flatMap(\.ingestedMessages).flatMap { ChatToolActivity.items(message: $0) }
        XCTAssertEqual(items.map(\.id), ["one", "two"])
        XCTAssertEqual(items.map(\.resultText), ["Partial", "Complete"])
        XCTAssertEqual(items.map(\.isCatalogTruncated), [true, false])
    }
}
