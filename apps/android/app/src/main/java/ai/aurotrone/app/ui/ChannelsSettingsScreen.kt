package ai.aurotrone.app.ui

import ai.aurotrone.app.GatewayChannelSummary
import ai.aurotrone.app.GatewayChannelsSummary
import ai.aurotrone.app.GatewaySummaryState
import ai.aurotrone.app.i18n.nativeString
import ai.aurotrone.app.ui.design.AuroListItem
import ai.aurotrone.app.ui.design.AuroListPanel
import ai.aurotrone.app.ui.design.AuroStatus
import ai.aurotrone.app.ui.design.AuroStatusPill
import ai.aurotrone.app.ui.design.AuroTextBadge
import ai.aurotrone.app.ui.design.badgeInitials
import androidx.compose.runtime.Composable

/** Settings screen for gateway channel readiness and account status. */
@Composable
internal fun ChannelsSettingsScreen(
  state: GatewaySummaryState<GatewayChannelsSummary>,
  isConnected: Boolean,
  onRefresh: () -> Unit,
  onBack: () -> Unit,
) {
  SettingsRefreshOnConnect(isConnected, onRefresh)

  SettingsDetailFrame(
    subtitle = nativeString("Messaging surfaces connected to this gateway."),
    route = SettingsRoute.Channels,
    onBack = onBack,
  ) {
    SettingsRefreshControls(isConnected, state.refreshing, state.errorText, onRefresh)
    SettingsSummaryContent(state, isConnected, nativeString("Connect the gateway to load channels.")) { summary ->
      val channels = summary.channels
      SettingsMetricPanel(
        rows =
          listOf(
            SettingsMetric(nativeString("Channels"), channels.size.toString()),
            SettingsMetric(nativeString("Connected"), channels.count { it.connected }.toString()),
            SettingsMetric(nativeString("Configured"), channels.count { it.configured }.toString()),
            SettingsMetric(nativeString("Issues"), channels.count { it.error != null }.toString()),
          ),
      )
      if (summary.partial || summary.warnings.isNotEmpty()) {
        // Partial scans still contain useful rows; keep them visible beside the warning.
        SettingsMessagePanel(text = channelsWarningText(summary))
      }
      if (channels.isEmpty()) {
        SettingsMessagePanel(
          title = nativeString("No channels found."),
          text = nativeString("Telegram, WhatsApp, email, and other channels appear here after setup."),
        )
      } else {
        AuroListPanel(items = channels) { channel -> ChannelRow(channel) }
      }
    }
  }
}

@Composable
private fun ChannelRow(channel: GatewayChannelSummary) {
  val (statusText, status) =
    when {
      channel.error != null -> nativeString("Issue") to AuroStatus.Danger
      channel.connected -> nativeString("Connected") to AuroStatus.Success
      channel.running -> nativeString("Running") to AuroStatus.Success
      channel.linked || channel.configured -> nativeString("Ready") to AuroStatus.Neutral
      channel.enabled -> nativeString("Setup") to AuroStatus.Warning
      else -> nativeString("Off") to AuroStatus.Neutral
    }
  AuroListItem(
    title = channel.label,
    subtitle = channelSubtitle(channel),
    leading = { AuroTextBadge(text = badgeInitials(channel.label, fallback = "C")) },
    trailing = { AuroStatusPill(text = statusText, status = status) },
  )
}

private fun channelSubtitle(channel: GatewayChannelSummary): String {
  val accounts =
    when (channel.accountCount) {
      0 -> null
      1 -> nativeString("1 account")
      else -> nativeString("\${channel.accountCount} accounts", channel.accountCount)
    }
  val lifecycle =
    when {
      channel.connected -> nativeString("Connected")
      channel.running -> nativeString("Running")
      channel.linked -> nativeString("Linked")
      channel.configured -> nativeString("Configured")
      channel.enabled -> nativeString("Enabled")
      else -> nativeString("Off")
    }
  return listOfNotNull(accounts, lifecycle, channel.error).joinToString(" · ")
}

/** Chooses the first gateway warning or a generic partial-scan message. */
private fun channelsWarningText(summary: GatewayChannelsSummary): String = summary.warnings.firstOrNull()?.takeIf { it.isNotBlank() } ?: nativeString("Some channel status checks did not complete.")
