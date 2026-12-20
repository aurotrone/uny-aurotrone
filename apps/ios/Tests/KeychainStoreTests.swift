import Foundation
import AurotroneKit
import Testing
@testable import Aurotrone

struct KeychainStoreTests {
    @Test func `save load update delete round trip`() {
        let service = "ai.aurotronefoundation.app.tests.\(UUID().uuidString)"
        let account = "value"

        #expect(GenericPasswordKeychainStore.delete(service: service, account: account))
        #expect(GenericPasswordKeychainStore.loadString(service: service, account: account) == nil)

        #expect(GenericPasswordKeychainStore.saveString("first", service: service, account: account))
        #expect(GenericPasswordKeychainStore.loadString(service: service, account: account) == "first")

        #expect(GenericPasswordKeychainStore.saveString("second", service: service, account: account))
        #expect(GenericPasswordKeychainStore.loadString(service: service, account: account) == "second")

        #expect(GenericPasswordKeychainStore.delete(service: service, account: account))
        #expect(GenericPasswordKeychainStore.loadString(service: service, account: account) == nil)
    }
}
