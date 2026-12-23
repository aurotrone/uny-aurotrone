import Foundation
import SwabbleKit
import XCTest

final class WakeWordGateTests: XCTestCase {
    func testMatchRequiresTrigger() {
        let transcript = "hello world"
        let segments = makeSegments(
            transcript: transcript,
            words: [("hello", 0.0, 0.1), ("world", 0.2, 0.1)])
        let config = WakeWordGateConfig(triggers: ["aurotrone"])

        XCTAssertNil(WakeWordGate.match(transcript: transcript, segments: segments, config: config))
    }

    func testMatchRequiresCommandAfterTrigger() {
        let transcript = "hey aurotrone"
        let segments = makeSegments(
            transcript: transcript,
            words: [("hey", 0.0, 0.1), ("aurotrone", 0.2, 0.1)])
        let config = WakeWordGateConfig(triggers: ["aurotrone"])

        XCTAssertNil(WakeWordGate.match(transcript: transcript, segments: segments, config: config))
    }

    func testMatchNormalizesTriggerWords() {
        let transcript = "hey aurotrone do thing"
        let segments = makeSegments(
            transcript: transcript,
            words: [
                ("hey", 0.0, 0.1),
                ("aurotrone", 0.2, 0.1),
                ("do", 0.9, 0.1),
                ("thing", 1.1, 0.1),
            ])
        for triggers in [["  aurotrone  "], ["", "   ", "aurotrone"]] {
            let config = WakeWordGateConfig(triggers: triggers, minPostTriggerGap: 0.3)
            let match = WakeWordGate.match(transcript: transcript, segments: segments, config: config)

            XCTAssertEqual(match?.command, "do thing")
        }
    }

    func testMatchRequiresGapAfterTrigger() {
        let transcript = "hey auro do thing"
        let segments = makeSegments(
            transcript: transcript,
            words: [
                ("hey", 0.0, 0.1),
                ("auro", 0.2, 0.1),
                ("do", 0.35, 0.1),
                ("thing", 0.5, 0.1),
            ])
        let config = WakeWordGateConfig(triggers: ["auro"], minPostTriggerGap: 0.3)
        XCTAssertNil(WakeWordGate.match(transcript: transcript, segments: segments, config: config))
    }

    func testMatchAllowsGapAndExtractsCommand() {
        let transcript = "hey auro do thing"
        let segments = makeSegments(
            transcript: transcript,
            words: [
                ("hey", 0.0, 0.1),
                ("auro", 0.2, 0.1),
                ("do", 0.9, 0.1),
                ("thing", 1.1, 0.1),
            ])
        let config = WakeWordGateConfig(triggers: ["auro"], minPostTriggerGap: 0.3)
        let match = WakeWordGate.match(transcript: transcript, segments: segments, config: config)
        XCTAssertEqual(match?.command, "do thing")
    }

    func testMatchHandlesMultiWordTriggers() {
        let transcript = "hey auro do it"
        let segments = makeSegments(
            transcript: transcript,
            words: [
                ("hey", 0.0, 0.1),
                ("auro", 0.2, 0.1),
                ("do", 0.8, 0.1),
                ("it", 1.0, 0.1),
            ])
        let config = WakeWordGateConfig(triggers: ["hey auro"], minPostTriggerGap: 0.3)
        let match = WakeWordGate.match(transcript: transcript, segments: segments, config: config)
        XCTAssertEqual(match?.command, "do it")
    }

    func testMatchPrefersMostSpecificTriggerWhenOverlapping() {
        let transcript = "hey auro do it"
        let segments = makeSegments(
            transcript: transcript,
            words: [
                ("hey", 0.0, 0.1),
                ("auro", 0.2, 0.1),
                ("do", 0.8, 0.1),
                ("it", 1.0, 0.1),
            ])
        let config = WakeWordGateConfig(triggers: ["auro", "hey auro"], minPostTriggerGap: 0.3)
        let match = WakeWordGate.match(transcript: transcript, segments: segments, config: config)
        XCTAssertEqual(match?.trigger, "hey auro")
    }

    func testCommandTextHandlesForeignRangeIndices() {
        let transcript = "hey auro do thing"
        let other = "do thing"
        let foreignRange = other.range(of: "do")
        let segments = [
            WakeWordSegment(text: "hey", start: 0.0, duration: 0.1, range: transcript.range(of: "hey")),
            WakeWordSegment(text: "auro", start: 0.2, duration: 0.1, range: transcript.range(of: "auro")),
            WakeWordSegment(text: "do", start: 0.9, duration: 0.1, range: foreignRange),
            WakeWordSegment(text: "thing", start: 1.1, duration: 0.1, range: nil),
        ]

        let command = WakeWordGate.commandText(
            transcript: transcript,
            segments: segments,
            triggerEndTime: 0.3)

        XCTAssertEqual(command, "do thing")
    }
}

private func makeSegments(
    transcript: String,
    words: [(String, TimeInterval, TimeInterval)])
-> [WakeWordSegment] {
    var searchStart = transcript.startIndex
    var output: [WakeWordSegment] = []
    for (word, start, duration) in words {
        let range = transcript.range(of: word, range: searchStart..<transcript.endIndex)
        output.append(WakeWordSegment(text: word, start: start, duration: duration, range: range))
        if let range { searchStart = range.upperBound }
    }
    return output
}
