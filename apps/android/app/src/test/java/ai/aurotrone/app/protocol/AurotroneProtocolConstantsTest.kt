package ai.aurotrone.app.protocol

import org.junit.Assert.assertTrue
import org.junit.Test

class AurotroneProtocolConstantsTest {
  @Test
  fun generatedCapabilitiesAreUniqueProtocolIds() {
    val values = AurotroneCapability.entries.map { it.rawValue }

    assertTrue(values.isNotEmpty())
    assertTrue(values.all { it.isNotBlank() && "." !in it })
    assertTrue(values.size == values.toSet().size)
  }

  @Test
  fun generatedCommandGroupsMatchTheirNamespaces() {
    val groups =
      listOf(
        AurotroneCameraCommand.NamespacePrefix to AurotroneCameraCommand.entries.map { it.rawValue },
        AurotroneSmsCommand.NamespacePrefix to AurotroneSmsCommand.entries.map { it.rawValue },
        AurotroneTalkCommand.NamespacePrefix to AurotroneTalkCommand.entries.map { it.rawValue },
        AurotroneLocationCommand.NamespacePrefix to AurotroneLocationCommand.entries.map { it.rawValue },
        AurotroneDeviceCommand.NamespacePrefix to AurotroneDeviceCommand.entries.map { it.rawValue },
        AurotroneNotificationsCommand.NamespacePrefix to AurotroneNotificationsCommand.entries.map { it.rawValue },
        AurotroneSystemCommand.NamespacePrefix to AurotroneSystemCommand.entries.map { it.rawValue },
        AurotronePhotosCommand.NamespacePrefix to AurotronePhotosCommand.entries.map { it.rawValue },
        AurotroneContactsCommand.NamespacePrefix to AurotroneContactsCommand.entries.map { it.rawValue },
        AurotroneCalendarCommand.NamespacePrefix to AurotroneCalendarCommand.entries.map { it.rawValue },
        AurotroneMotionCommand.NamespacePrefix to AurotroneMotionCommand.entries.map { it.rawValue },
        AurotroneCallLogCommand.NamespacePrefix to AurotroneCallLogCommand.entries.map { it.rawValue },
      )

    val commands = groups.flatMap { (prefix, values) -> values.onEach { assertTrue(it.startsWith(prefix)) } }
    assertTrue(commands.size == commands.toSet().size)
  }
}
