package ai.aurotrone.app.ui

import ai.aurotrone.app.i18n.NativeText
import ai.aurotrone.app.i18n.nativeText
import ai.aurotrone.app.ui.design.AuroIcons
import androidx.compose.ui.graphics.vector.ImageVector

internal enum class SettingsCategory(
  val title: NativeText,
) {
  Personal(nativeText("Profile & appearance")),
  Phone(nativeText("This phone")),
  Connection(nativeText("Connections")),
  Configuration(nativeText("Configuration")),
  System(nativeText("System")),
  Workspace(nativeText("Workspace")),
}

internal enum class SettingsRoute(
  val title: NativeText,
  val icon: ImageVector,
  val category: SettingsCategory?,
) {
  Home(nativeText("Settings"), AuroIcons.Settings, null),
  Profile(nativeText("Profile"), AuroIcons.Profile, SettingsCategory.Personal),
  Voice(nativeText("Voice"), AuroIcons.Mic, SettingsCategory.Phone),
  Agents(nativeText("Agents"), AuroIcons.Agents, SettingsCategory.Workspace),
  ProvidersModels(nativeText("Providers & Models"), AuroIcons.Providers, SettingsCategory.Configuration),
  Approvals(nativeText("Approvals"), AuroIcons.Approvals, SettingsCategory.Configuration),
  CronJobs(nativeText("Automations"), AuroIcons.Automations, SettingsCategory.Workspace),
  Usage(nativeText("Usage"), AuroIcons.Usage, SettingsCategory.Workspace),
  Skills(nativeText("Skills"), AuroIcons.Skills, SettingsCategory.Workspace),
  SystemAgent(nativeText("Aurotrone"), AuroIcons.Aurotrone, null),
  NodesDevices(nativeText("Nodes & Devices"), AuroIcons.Devices, SettingsCategory.Connection),
  Channels(nativeText("Channels"), AuroIcons.Channels, SettingsCategory.Connection),
  Terminal(nativeText("Terminal"), AuroIcons.Terminal, SettingsCategory.Workspace),
  Desktop(nativeText("Desktop"), AuroIcons.Desktop, SettingsCategory.Workspace),
  Notifications(nativeText("Notifications"), AuroIcons.Notifications, SettingsCategory.Phone),
  PhoneCapabilities(nativeText("Phone Capabilities"), AuroIcons.Permissions, SettingsCategory.Phone),
  Gateway(nativeText("Gateway"), AuroIcons.Gateway, SettingsCategory.Connection),
  Appearance(nativeText("Appearance"), AuroIcons.Appearance, SettingsCategory.Personal),
  Health(nativeText("Health"), AuroIcons.Health, SettingsCategory.System),
  About(nativeText("About"), AuroIcons.About, SettingsCategory.System),
  Licenses(nativeText("Licenses"), AuroIcons.Licenses, SettingsCategory.System),
  ;

  fun isAvailable(desktopObserveAvailable: Boolean): Boolean = this != Desktop || desktopObserveAvailable
}
