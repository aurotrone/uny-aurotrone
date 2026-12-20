import Foundation
import Testing
@testable import AurotroneKit

struct HealthCommandsTests {
    @Test func `health summary periods use the node command wire values`() throws {
        #expect(AurotroneHealthCommand.summary.rawValue == "health.summary")
        #expect(AurotroneHealthSummaryPeriod.allCases.map(\.rawValue) == ["today"])

        let params = AurotroneHealthSummaryParams(period: .today)
        let data = try JSONEncoder().encode(params)
        #expect(String(decoding: data, as: UTF8.self) == #"{"period":"today"}"#)
    }
}
