package ai.aurotrone.app.ui

import ai.aurotrone.app.BuildConfig
import ai.aurotrone.app.GatewayAgentSummary
import ai.aurotrone.app.GatewayChannelsSummary
import ai.aurotrone.app.GatewayConnectionDisplay
import ai.aurotrone.app.GatewayConnectionProblem
import ai.aurotrone.app.GatewayNodesDevicesSummary
import ai.aurotrone.app.GatewaySummaryState
import ai.aurotrone.app.HomeDestination
import ai.aurotrone.app.MainViewModel
import ai.aurotrone.app.R
import ai.aurotrone.app.chat.ChatSessionEntry
import ai.aurotrone.app.currentAppLanguage
import ai.aurotrone.app.firstGraphemeOrNull
import ai.aurotrone.app.gatewayConnectionStatusForDisplay
import ai.aurotrone.app.i18n.NativeText
import ai.aurotrone.app.i18n.joinedNativeText
import ai.aurotrone.app.i18n.nativeString
import ai.aurotrone.app.i18n.nativeText
import ai.aurotrone.app.i18n.resolveNativeTextResource
import ai.aurotrone.app.i18n.verbatimText
import ai.aurotrone.app.ui.design.AgentAvatarSource
import ai.aurotrone.app.ui.design.AuroAgentAvatar
import ai.aurotrone.app.ui.design.AuroDesignTheme
import ai.aurotrone.app.ui.design.AuroEmptyState
import ai.aurotrone.app.ui.design.AuroIconBadge
import ai.aurotrone.app.ui.design.AuroListItem
import ai.aurotrone.app.ui.design.AuroListPanel
import ai.aurotrone.app.ui.design.AuroPanel
import ai.aurotrone.app.ui.design.AuroPlainIconButton
import ai.aurotrone.app.ui.design.AuroPrimaryButton
import ai.aurotrone.app.ui.design.AuroScaffold
import ai.aurotrone.app.ui.design.AuroSecondaryButton
import ai.aurotrone.app.ui.design.AuroSeparatedColumn
import ai.aurotrone.app.ui.design.AuroStatus
import ai.aurotrone.app.ui.design.AuroTheme
import ai.aurotrone.app.ui.design.AurotroneMascot
import ai.aurotrone.app.ui.design.agentAvatarSource
import ai.aurotrone.app.ui.design.statusColors
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.isImeVisible
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ExitToApp
import androidx.compose.material.icons.automirrored.filled.KeyboardArrowRight
import androidx.compose.material.icons.filled.ArrowDropDown
import androidx.compose.material.icons.filled.Favorite
import androidx.compose.material.icons.filled.GraphicEq
import androidx.compose.material.icons.filled.Menu
import androidx.compose.material.icons.filled.Search
import androidx.compose.material.icons.filled.Tune
import androidx.compose.material.icons.outlined.ChatBubbleOutline
import androidx.compose.material.icons.outlined.Folder
import androidx.compose.material.icons.outlined.MicNone
import androidx.compose.material3.DrawerValue
import androidx.compose.material3.Icon
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.rememberDrawerState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.window.layout.DisplayFeature
import kotlinx.coroutines.launch
import java.util.Locale

internal enum class Tab {
  Overview,
  Chat,
  Sessions,
  Settings,
  ProvidersModels,
  Files,
  Dashboard,
}

private val overviewListRowMinHeight = 54.dp
private const val overviewRecentSessionLimit = 50
private const val overviewRecentSessionVisibleLimit = 3

@Composable
fun ShellScreen(
  viewModel: MainViewModel,
  modifier: Modifier = Modifier,
  features: List<DisplayFeature> = emptyList(),
) {
  val appearanceThemeMode by viewModel.appearanceThemeMode.collectAsState()
  val appearanceThemeFamily by viewModel.appearanceThemeFamily.collectAsState()
  val appearanceAccentArgb by viewModel.appearanceAccentArgb.collectAsState()
  val gatewayAccentArgb by viewModel.gatewayAccentArgb.collectAsState()
  val shellDark = appearanceThemeMode.isDark(systemDark = isSystemInDarkTheme())
  AurotroneSystemBarAppearance(lightAppearance = !shellDark)
  AuroDesignTheme(dark = shellDark, family = appearanceThemeFamily, accentArgb = appearanceAccentArgb ?: gatewayAccentArgb) {
    val nav = rememberSaveable(saver = ShellNavigation.Saver) { ShellNavigation() }
    var commandOpen by rememberSaveable { mutableStateOf(false) }
    var conversationScreenWasActive by rememberSaveable { mutableStateOf(false) }
    val pendingTrust by viewModel.pendingGatewayTrust.collectAsState()
    val gatewayAddition by viewModel.gatewayAdditionRequest.collectAsState()
    FoldAwareContent(
      features = features,
      modifier = modifier.background(AuroTheme.colors.canvas),
      sidebarPanesEnabled = !commandOpen && pendingTrust == null,
      tabletopEnabled = nav.activeTab == Tab.Chat && !commandOpen && pendingTrust == null,
    ) { foldBounds ->
      val sidebarPanes = foldBounds.sidebar
      val permanentSidebar = sidebarPanes != null
      // Mode changes discard modal operations and their drag state, not the two content slots.
      val sidebarDrawerState = key(permanentSidebar) { rememberDrawerState(initialValue = DrawerValue.Closed) }
      var sidebarRowDragging by remember(sidebarDrawerState) { mutableStateOf(false) }
      val drawerScope = key(sidebarDrawerState) { rememberCoroutineScope() }
      val openSidebar: () -> Unit = {
        if (!permanentSidebar) drawerScope.launch { sidebarDrawerState.open() }
      }
      val closeSidebar: () -> Unit = {
        if (!permanentSidebar) drawerScope.launch { sidebarDrawerState.close() }
      }
      val openChat: () -> Unit = {
        nav.selectTab(Tab.Chat)
        closeSidebar()
      }
      val requestedHomeDestination by viewModel.requestedHomeDestination.collectAsState()
      val runtimeInitialized by viewModel.runtimeInitialized.collectAsState()
      val gatewayAgents by viewModel.gatewayAgents.collectAsState()
      val gatewayDefaultAgentId by viewModel.gatewayDefaultAgentId.collectAsState()
      val chatSessionOwnerAgentId by viewModel.chatSessionOwnerAgentId.collectAsState()
      val chatSessions by viewModel.chatSessions.collectAsState()
      val chatSessionKey by viewModel.chatSessionKey.collectAsState()
      val gatewayConnectionDisplay by viewModel.gatewayConnectionDisplay.collectAsState()

      LaunchedEffect(requestedHomeDestination) {
        val destination = requestedHomeDestination ?: return@LaunchedEffect
        // HomeDestination is a one-shot command from launch intents and settings
        // actions; consume it after translating to local shell state.
        val route = viewModel.requestedSettingsRoute.value
        if (route != null) {
          // Detail requests must retain their origin before any top-level tab selection.
          nav.openSettingsRoute(route)
          viewModel.clearRequestedSettingsRoute()
        } else {
          nav.selectTab(
            when (destination) {
              HomeDestination.Connect -> Tab.Overview
              HomeDestination.Chat, HomeDestination.Voice -> Tab.Chat
              HomeDestination.Settings -> Tab.Settings
            },
          )
        }
        closeSidebar()
        viewModel.clearRequestedHomeDestination()
      }

      LaunchedEffect(nav.activeTab, runtimeInitialized) {
        val conversationScreenActive = nav.activeTab == Tab.Chat
        if (conversationScreenActive || conversationScreenWasActive || runtimeInitialized) {
          viewModel.setVoiceScreenActive(conversationScreenActive)
        }
        conversationScreenWasActive = conversationScreenActive
      }

      BackHandler(
        enabled =
          (
            permanentSidebar ||
              (
                sidebarDrawerState.currentValue == DrawerValue.Closed &&
                  sidebarDrawerState.targetValue == DrawerValue.Closed
              )
          ) &&
            nav.activeTab != Tab.Overview,
      ) {
        nav.back()
      }

      BackHandler(enabled = commandOpen) {
        commandOpen = false
      }

      val keyboardController = LocalSoftwareKeyboardController.current

      @OptIn(ExperimentalLayoutApi::class)
      val keyboardOpen = WindowInsets.isImeVisible

      // Back closes an open keyboard before it navigates. The keyboard's own Back callback wins
      // only if it registered after ours; navigation that enables while the keyboard is open, or
      // a keyboard that registers none, would otherwise leave the screen. Joining when the
      // keyboard opens makes this the newest app callback.
      if (keyboardOpen) {
        BackHandler { keyboardController?.hide() }
      }

      LaunchedEffect(commandOpen, pendingTrust, sidebarDrawerState) {
        if (commandOpen || pendingTrust != null) closeSidebar()
      }

      val activeSidebarDestination =
        when (nav.activeTab) {
          Tab.Settings -> SidebarDestination.entries.firstOrNull { it.settingsRoute == nav.settingsRoute } ?: SidebarDestination.Settings
          else -> SidebarDestination.entries.firstOrNull { it.tab == nav.activeTab }
        }
      val selectSidebarDestination: (SidebarDestination) -> Unit = { destination ->
        val route = destination.settingsRoute
        if (route != null) {
          nav.openSettingsRoute(route)
        } else {
          nav.selectTab(destination.tab ?: error("Missing sidebar route for $destination"))
        }
        closeSidebar()
      }

      Box(modifier = Modifier.fillMaxSize().background(AuroTheme.colors.canvas)) {
        SidebarNavigationShell(
          drawerState = sidebarDrawerState,
          sidebarPanes = sidebarPanes,
          sidebarBand = foldBounds.sidebarBand,
          gesturesEnabled = !sidebarRowDragging,
          drawerContent = {
            AurotroneSidebar(
              viewModel = viewModel,
              agents = gatewayAgents,
              selectedAgentId = chatSessionOwnerAgentId ?: gatewayDefaultAgentId,
              sessions = chatSessions,
              activeSessionKey = chatSessionKey,
              activeDestination = activeSidebarDestination,
              connection = gatewayConnectionDisplay,
              visible =
                !commandOpen && pendingTrust == null &&
                  (permanentSidebar || sidebarDrawerState.isOpen || sidebarDrawerState.targetValue == DrawerValue.Open),
              showCloseButton = !permanentSidebar,
              onClose = closeSidebar,
              onDragActiveChange = { sidebarRowDragging = it },
              onNewSession = {
                viewModel.startNewChat(worktree = false)
                openChat()
              },
              onSelectAgent = { agentId ->
                viewModel.selectChatAgent(agentId)
                openChat()
              },
              onSelectSession = { session ->
                viewModel.switchChatSession(session.key, session.ownerAgentId)
                openChat()
              },
              onSelectCatalogSession = { session ->
                viewModel.continueSessionCatalogEntry(session) { continued ->
                  if (continued) openChat()
                }
              },
              onCreateCatalogSession = { catalogId ->
                openChat()
                viewModel.createSessionCatalogEntry(catalogId)
              },
              onSelectDestination = selectSidebarDestination,
            )
          },
        ) {
          when (nav.activeTab) {
            Tab.Overview -> {
              OverviewScreen(
                viewModel = viewModel,
                showSidebarButton = !permanentSidebar,
                onOpenSidebar = openSidebar,
                onSelectTab = nav::selectTab,
                onOpenSettingsRoute = nav::openSettingsRoute,
                onOpenCommand = { commandOpen = true },
              )
            }

            Tab.Chat -> {
              UnifiedChatShellScreen(
                viewModel = viewModel,
                tabletopPanes = foldBounds.tabletop,
                features = features,
                showSidebarButton = !permanentSidebar,
                onOpenSidebar = openSidebar,
                onOpenDashboard = nav::openSessionDashboard,
                onOpenGatewaySettings = { nav.openSettingsRoute(SettingsRoute.Gateway) },
                onOpenProvidersModels = { nav.openDetailTab(Tab.ProvidersModels) },
              )
            }

            Tab.ProvidersModels -> {
              ProvidersModelsScreen(
                viewModel = viewModel,
                onBack = nav::back,
              )
            }

            Tab.Sessions -> {
              SessionsScreen(
                viewModel = viewModel,
                showSidebarButton = !permanentSidebar,
                onOpenSidebar = openSidebar,
                onOpenChat = { nav.selectTab(Tab.Chat) },
              )
            }

            Tab.Files -> {
              WorkspaceFilesScreen(
                viewModel = viewModel,
                onBack = nav::back,
              )
            }

            Tab.Dashboard -> {
              SessionDashboardScreen(
                viewModel = viewModel,
                sessionKey = nav.dashboardSessionKey,
                onBack = nav::back,
              )
            }

            Tab.Settings -> {
              SettingsShellScreen(
                viewModel = viewModel,
                route = nav.settingsRoute,
                showSidebarButton = !permanentSidebar,
                onOpenSidebar = openSidebar,
                onRouteChange = nav::openSettingsRouteFromHome,
                onBack = nav::back,
                onOpenCommand = { commandOpen = true },
              )
            }
          }
        }

        if (commandOpen) {
          CommandPalette(
            viewModel = viewModel,
            onDismiss = { commandOpen = false },
            onOpen = { action ->
              when (action) {
                CommandAction.Chat, CommandAction.Voice -> {
                  nav.selectTab(Tab.Chat)
                }

                CommandAction.Sessions -> {
                  nav.openDetailTab(Tab.Sessions)
                }

                is CommandAction.Settings -> {
                  when {
                    // Keep the provider command on its standalone screen; entering
                    // Settings detail would also start the Home summary refreshes.
                    action.route == SettingsRoute.ProvidersModels -> nav.openDetailTab(Tab.ProvidersModels)

                    action.route != SettingsRoute.Home && nav.activeTab == Tab.Settings && nav.settingsRoute == SettingsRoute.Home -> nav.openSettingsRouteFromHome(action.route)

                    else -> nav.openSettingsRoute(action.route)
                  }
                }
              }
              commandOpen = false
            },
            onOpenSession = { sessionKey, ownerAgentId ->
              viewModel.switchChatSession(sessionKey, ownerAgentId)
              nav.selectTab(Tab.Chat)
              commandOpen = false
            },
          )
        }

        gatewayAddition?.let { request ->
          key(request) { GatewayAdditionDialog(viewModel, request) }
        }

        pendingTrust?.let { prompt ->
          // Gateway certificate trust is modal across the shell so navigation
          // cannot hide a changed TLS identity prompt.
          GatewayTrustDialog(
            prompt = prompt,
            confirmLabel = stringResource(R.string.trust_and_continue),
            cancelLabel = stringResource(R.string.cancel),
            onAccept = { viewModel.acceptGatewayTrustPrompt(prompt, it) },
            onUseSystemTrust = { viewModel.useSystemGatewayTrustPrompt(prompt) },
            onDecline = { viewModel.declineGatewayTrustPrompt(prompt) },
          )
        }
      }
    }
  }
}

@Composable
private fun OverviewScreen(
  viewModel: MainViewModel,
  showSidebarButton: Boolean,
  onOpenSidebar: () -> Unit,
  onSelectTab: (Tab) -> Unit,
  onOpenSettingsRoute: (SettingsRoute) -> Unit,
  onOpenCommand: () -> Unit,
) {
  val sessions by viewModel.chatSessions.collectAsState()
  val pendingRunCount by viewModel.pendingRunCount.collectAsState()
  val gatewayConnectionDisplay by viewModel.gatewayConnectionDisplay.collectAsState()
  val isConnected = gatewayConnectionDisplay.isConnected
  val models by viewModel.providerModelCatalog.collectAsState()
  val providers by viewModel.modelAuthProviders.collectAsState()
  val approvalInbox by viewModel.execApprovalInbox.collectAsState()
  val pendingToolCalls by viewModel.chatPendingToolCalls.collectAsState()
  val cronStatus by viewModel.cronStatus.collectAsState()
  val nodesDevicesSummary by viewModel.nodesDevicesSummary.collectAsState()
  val channelsState by viewModel.channelsState.collectAsState()
  val channelsSummary = channelsState.summary
  val agents by viewModel.gatewayAgents.collectAsState()
  val defaultAgentId by viewModel.gatewayDefaultAgentId.collectAsState()
  val selectedAgentId by viewModel.chatSessionOwnerAgentId.collectAsState()
  val activeAgentId = overviewActiveAgentId(selectedAgentId = selectedAgentId, defaultAgentId = defaultAgentId)
  val providerRows = providerRows(providers = providers, models = models)
  val readyProviderCount = providerRows.count { it.ready }
  val unknownProviderCount = providerRows.count { it.availability == ProviderAvailability.Unknown }
  val pendingApprovalsCount = approvalInbox.approvals.size + pendingToolCalls.size
  val attentionRows =
    homeAttentionRows(
      isConnected = isConnected,
      pendingApprovals = pendingApprovalsCount,
      channelsSummary = channelsSummary,
      nodesDevicesSummary = nodesDevicesSummary,
      readyProviderCount = readyProviderCount,
      unknownProviderCount = unknownProviderCount,
    )
  val secondaryAttentionRows =
    if (nodesDevicesSummary.hasNodeCapabilityApprovalPending()) {
      attentionRows.filterNot { it.settingsRoute == SettingsRoute.NodesDevices }
    } else {
      attentionRows
    }
  val headerState = overviewHeaderState(isConnected = isConnected, hasAttention = attentionRows.isNotEmpty())
  val headerRoute = overviewHeaderRoute(attentionRows)
  val activeAgentName = overviewAgentName(agents = agents, defaultAgentId = activeAgentId)
  val activeAgentBadge = overviewAgentBadgeText(agents = agents, defaultAgentId = activeAgentId)
  val activeAgentAvatar = overviewAgent(agents = agents, defaultAgentId = activeAgentId)?.let(::agentAvatarSource)
  val overviewSessions = overviewRecentSessions(sessions)
  val overviewSessionCount = overviewSessions.size
  val candidateRecentRows =
    remember(overviewSessions, channelsSummary) {
      overviewRecentSessionRows(sessions = overviewSessions, channelsSummary = channelsSummary)
    }
  var recentRows by remember { mutableStateOf<List<RecentSessionListItem>>(emptyList()) }
  val visibleRecentRows = recentRows.ifEmpty { candidateRecentRows }
  val metricCards =
    overviewMetricCardSpecs(
      isConnected = isConnected,
      hasAttention = attentionRows.isNotEmpty(),
      nodesDevicesSummary = nodesDevicesSummary,
      pendingApprovals = pendingApprovalsCount,
      sessionCount = overviewSessionCount,
    )

  LaunchedEffect(candidateRecentRows) {
    recentRows =
      stableOverviewRecentRows(
        previousRows = recentRows,
        candidateRows = candidateRecentRows,
      )
  }

  SettingsRefreshOnConnect(isConnected) {
    viewModel.refreshChatSessions(limit = 20)
    viewModel.refreshAgents()
    viewModel.refreshModelCatalog()
    viewModel.refreshProviderModels()
    viewModel.refreshCronJobs()
    viewModel.refreshNodesDevices()
    viewModel.refreshChannels()
    viewModel.refreshExecApprovals()
  }

  AuroScaffold(
    contentPadding = PaddingValues(horizontal = AuroTheme.spacing.sm, vertical = AuroTheme.spacing.xxs),
    contentWindowInsets = WindowInsets.safeDrawing,
  ) {
    Box(modifier = Modifier.fillMaxSize()) {
      LazyColumn(modifier = Modifier.fillMaxSize(), verticalArrangement = Arrangement.spacedBy(AuroTheme.spacing.xxs), contentPadding = PaddingValues(bottom = 6.dp)) {
        item {
          OverviewHeader(
            status = headerState,
            showSidebarButton = showSidebarButton,
            onOpenSidebar = onOpenSidebar,
            onOpenStatus = { onOpenSettingsRoute(headerRoute) },
            onOpenCommand = onOpenCommand,
          )
        }

        item {
          Text(
            text = nativeString("Overview"),
            style = AuroTheme.type.display,
            color = AuroTheme.colors.text,
          )
        }

        item {
          OverviewPrimaryPanel(
            agentName = activeAgentName,
            agentBadge = activeAgentBadge,
            agentAvatarSource = activeAgentAvatar,
            statusText = gatewaySummary(gatewayConnectionDisplay),
            isConnected = gatewayConnectionDisplay.isConnected,
            pendingRunCount = pendingRunCount,
            sessionCount = overviewSessionCount,
            cronJobCount = cronStatus.jobs,
            onOpenChat = { onSelectTab(Tab.Chat) },
            onNewChat = {
              viewModel.startNewChat(worktree = false)
              onSelectTab(Tab.Chat)
            },
            onOpenAgent = { onOpenSettingsRoute(SettingsRoute.Agents) },
            onOpenGateway = { onOpenSettingsRoute(SettingsRoute.Gateway) },
          )
        }

        item {
          AuroListPanel(items = metricCards) { card ->
            OverviewMetricRow(
              card = card,
              onClick = {
                val route = card.settingsRoute
                if (route == null) onSelectTab(card.tab) else onOpenSettingsRoute(route)
              },
            )
          }
        }

        item {
          TalkEntryPanel(onOpenVoice = { onSelectTab(Tab.Chat) }, onOpenVoiceSettings = { onOpenSettingsRoute(SettingsRoute.Voice) })
        }

        item { RecentSessionsHeader(onOpenSessions = { onSelectTab(Tab.Sessions) }) }

        if (visibleRecentRows.isEmpty()) {
          item {
            AuroEmptyState(
              title = nativeString("No recent threads"),
              body = nativeString("Start a chat and your active Aurotrone conversations will appear here."),
              action = { AuroSecondaryButton(text = nativeString("Start Chat"), onClick = { onSelectTab(Tab.Chat) }) },
            )
          }
        } else {
          item {
            AuroPanel(contentPadding = PaddingValues(horizontal = 12.dp, vertical = 4.dp)) {
              AuroSeparatedColumn(items = visibleRecentRows, dividerColor = AuroTheme.colors.border.copy(alpha = 0.48f)) { row ->
                RecentSessionRowContent(
                  row = row,
                  onClick = {
                    viewModel.switchChatSession(row.key, row.ownerAgentId)
                    onSelectTab(Tab.Chat)
                  },
                )
              }
            }
          }
        }

        if (secondaryAttentionRows.isNotEmpty()) {
          item {
            HomeAttentionPanel(rows = secondaryAttentionRows, onOpenSettingsRoute = onOpenSettingsRoute)
          }
        }
      }
    }
  }
}

@Composable
private fun OverviewHeader(
  status: OverviewHeaderState,
  showSidebarButton: Boolean,
  onOpenSidebar: () -> Unit,
  onOpenStatus: () -> Unit,
  onOpenCommand: () -> Unit,
) {
  Row(
    modifier = Modifier.fillMaxWidth(),
    verticalAlignment = Alignment.CenterVertically,
    horizontalArrangement = Arrangement.spacedBy(AuroTheme.spacing.xxs),
  ) {
    if (showSidebarButton) {
      AuroPlainIconButton(
        icon = Icons.Default.Menu,
        contentDescription = nativeString("Show Sidebar"),
        onClick = onOpenSidebar,
        modifier = Modifier.testTag("sidebar-open-overview"),
      )
    }
    AurotroneMascot(modifier = Modifier.size(25.dp))
    Text(
      text = nativeString("Aurotrone"),
      style = AuroTheme.type.title,
      color = AuroTheme.colors.text,
      modifier = Modifier.weight(1f),
      maxLines = 1,
      overflow = TextOverflow.Ellipsis,
    )
    OverviewStatusPill(status = status, onClick = onOpenStatus)
    AuroPlainIconButton(icon = Icons.Default.Search, contentDescription = nativeString("Search"), onClick = onOpenCommand)
  }
}

@Composable
private fun OverviewStatusPill(
  status: OverviewHeaderState,
  onClick: () -> Unit,
) {
  val colors = AuroTheme.colors
  val (dotColor, backgroundColor) = colors.statusColors(status.status, neutral = colors.textSubtle)
  Surface(
    onClick = onClick,
    modifier = Modifier.heightIn(min = AuroTheme.spacing.touchTarget),
    shape = RoundedCornerShape(AuroTheme.radii.control),
    color = backgroundColor,
    border = BorderStroke(1.dp, AuroTheme.colors.border.copy(alpha = 0.32f)),
  ) {
    Row(
      modifier = Modifier.padding(horizontal = 9.dp, vertical = 5.dp),
      verticalAlignment = Alignment.CenterVertically,
      horizontalArrangement = Arrangement.spacedBy(6.dp),
    ) {
      Box(modifier = Modifier.size(6.dp).clip(CircleShape).background(dotColor))
      Text(text = nativeString(status.label), style = AuroTheme.type.caption, color = AuroTheme.colors.text, maxLines = 1)
      Icon(imageVector = Icons.Default.ArrowDropDown, contentDescription = null, modifier = Modifier.size(15.dp), tint = AuroTheme.colors.textMuted)
    }
  }
}

@Composable
private fun OverviewPrimaryPanel(
  agentName: String,
  agentBadge: String,
  agentAvatarSource: AgentAvatarSource?,
  statusText: String,
  isConnected: Boolean,
  pendingRunCount: Int,
  sessionCount: Int,
  cronJobCount: Int,
  onOpenChat: () -> Unit,
  onNewChat: () -> Unit,
  onOpenAgent: () -> Unit,
  onOpenGateway: () -> Unit,
) {
  AuroPanel(contentPadding = PaddingValues(AuroTheme.spacing.sm)) {
    Column(verticalArrangement = Arrangement.spacedBy(AuroTheme.spacing.xs)) {
      Text(text = nativeString("ACTIVE AGENT"), style = AuroTheme.type.caption, color = AuroTheme.colors.textMuted)
      Row(modifier = Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(9.dp)) {
        OverviewAgentBadge(text = agentBadge, active = isConnected, avatarSource = agentAvatarSource)
        Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
          Text(text = if (pendingRunCount > 0) nativeString("\$agentName is working", agentName) else agentName, style = AuroTheme.type.title, color = AuroTheme.colors.text, maxLines = 1, overflow = TextOverflow.Ellipsis)
          Text(text = overviewAgentActivityText(isConnected = isConnected, pendingRunCount = pendingRunCount, sessionCount = sessionCount, cronJobCount = cronJobCount, statusText = statusText), style = AuroTheme.type.caption, color = AuroTheme.colors.textMuted, maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
        AuroSecondaryButton(text = nativeString("View"), onClick = onOpenAgent)
      }
      Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(AuroTheme.spacing.xxs)) {
        OverviewStateChip(label = nativeString("Runs"), value = if (pendingRunCount > 0) nativeString("\$pendingRunCount active", pendingRunCount) else nativeString("Idle"), modifier = Modifier.weight(1f))
        OverviewStateChip(label = nativeString("Threads"), value = if (sessionCount == 0) nativeString("None") else nativeString("\$sessionCount recent", sessionCount), modifier = Modifier.weight(1f))
        OverviewStateChip(label = nativeString("Cron"), value = cronJobsSummary(cronJobCount), modifier = Modifier.weight(1f))
      }
      Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(AuroTheme.spacing.xxs)) {
        AuroPrimaryButton(text = nativeString("Chat"), icon = Icons.Outlined.ChatBubbleOutline, onClick = onOpenChat, modifier = Modifier.weight(1f))
        AuroSecondaryButton(text = nativeString("Talk"), icon = Icons.Outlined.MicNone, onClick = onOpenChat, modifier = Modifier.weight(1f))
        AuroSecondaryButton(text = nativeString("New chat"), onClick = onNewChat, modifier = Modifier.weight(1f))
      }
      if (!isConnected) {
        AuroSecondaryButton(text = nativeString("Reconnect gateway"), icon = SettingsRoute.Gateway.icon, onClick = onOpenGateway, modifier = Modifier.fillMaxWidth())
      }
    }
  }
}

@Composable
private fun OverviewAgentBadge(
  text: String,
  active: Boolean,
  avatarSource: AgentAvatarSource?,
) {
  Surface(
    modifier = Modifier.size(42.dp),
    shape = CircleShape,
    color = if (active) AuroTheme.colors.successSoft else AuroTheme.colors.surfacePressed,
    contentColor = if (active) AuroTheme.colors.success else AuroTheme.colors.textMuted,
  ) {
    AuroAgentAvatar(source = avatarSource, size = 42.dp) {
      Box(contentAlignment = Alignment.Center) {
        Text(
          text = text,
          style = AuroTheme.type.title,
          maxLines = 1,
        )
      }
    }
  }
}

@Composable
private fun OverviewStateChip(
  label: String,
  value: String,
  modifier: Modifier = Modifier,
) {
  Column(
    modifier = modifier.padding(vertical = AuroTheme.spacing.xxxs),
    verticalArrangement = Arrangement.spacedBy(AuroTheme.spacing.xxxs),
  ) {
    Text(text = localizedUppercase(label, currentAppLanguage().languageTag), style = AuroTheme.type.captionSmall, color = AuroTheme.colors.textSubtle)
    Text(text = value, style = AuroTheme.type.caption, color = AuroTheme.colors.text)
  }
}

@Composable
private fun OverviewMetricRow(
  card: OverviewMetricCardSpec,
  onClick: () -> Unit,
) {
  val tint = AuroTheme.colors.statusColors(card.status).first
  AuroListItem(
    title = card.title,
    subtitle = card.subtitle,
    leading = {
      Icon(imageVector = card.icon, contentDescription = null, modifier = Modifier.size(AuroTheme.spacing.icon), tint = tint)
    },
    trailing = {
      Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(AuroTheme.spacing.xxs)) {
        card.value?.let { value ->
          Text(text = value, style = AuroTheme.type.label, color = AuroTheme.colors.text)
        }
        Icon(
          imageVector = Icons.AutoMirrored.Filled.KeyboardArrowRight,
          contentDescription = nativeString("Open \${card.title}", card.title),
          modifier = Modifier.size(AuroTheme.spacing.icon),
          tint = AuroTheme.colors.textMuted,
        )
      }
    },
    onClick = onClick,
  )
}

internal fun localizedUppercase(
  value: String,
  languageTag: String?,
  fallbackLocale: Locale = Locale.getDefault(),
): String = value.uppercase(languageTag?.let(Locale::forLanguageTag) ?: fallbackLocale)

internal fun localizedInitial(
  value: String,
  languageTag: String?,
  fallbackLocale: Locale = Locale.getDefault(),
): String? = value.firstGraphemeOrNull()?.let { localizedUppercase(it, languageTag, fallbackLocale) }

@Composable
private fun TalkEntryPanel(
  onOpenVoice: () -> Unit,
  onOpenVoiceSettings: () -> Unit,
) {
  AuroPanel(contentPadding = PaddingValues(horizontal = AuroTheme.spacing.xs, vertical = AuroTheme.spacing.xxxs)) {
    AuroListItem(
      title = nativeString("Talk"),
      subtitle = nativeString("Open Talk"),
      leading = {
        Icon(imageVector = Icons.Default.GraphicEq, contentDescription = null, modifier = Modifier.size(AuroTheme.spacing.icon), tint = AuroTheme.colors.textMuted)
      },
      trailing = {
        AuroPlainIconButton(icon = Icons.Default.Tune, contentDescription = nativeString("Talk settings"), onClick = onOpenVoiceSettings)
      },
      onClick = onOpenVoice,
    )
  }
}

@Composable
private fun RecentSessionsHeader(onOpenSessions: () -> Unit) {
  val title = nativeString("Recent Threads")
  UppercaseSectionLabel(nativeString(title)) {
    Surface(
      onClick = onOpenSessions,
      modifier = Modifier.heightIn(min = AuroTheme.spacing.touchTarget),
      color = Color.Transparent,
      contentColor = AuroTheme.colors.textMuted,
    ) {
      Box(contentAlignment = Alignment.Center) {
        Text(
          text = nativeString("View all"),
          style = AuroTheme.type.caption,
          color = AuroTheme.colors.textMuted,
        )
      }
    }
  }
}

@Composable
internal fun UppercaseSectionLabel(
  title: String,
  verticalAlignment: Alignment.Vertical = Alignment.CenterVertically,
  horizontalArrangement: Arrangement.Horizontal = Arrangement.SpaceBetween,
  action: @Composable () -> Unit = {},
) {
  Row(
    modifier = Modifier.fillMaxWidth(),
    verticalAlignment = verticalAlignment,
    horizontalArrangement = horizontalArrangement,
  ) {
    Text(
      text = localizedUppercase(title, currentAppLanguage().languageTag),
      style = AuroTheme.type.caption,
      color = AuroTheme.colors.textMuted,
    )
    action()
  }
}

internal data class OverviewHeaderState(
  val label: String,
  val status: AuroStatus,
)

internal fun overviewHeaderState(
  isConnected: Boolean,
  hasAttention: Boolean,
): OverviewHeaderState =
  when {
    !isConnected -> OverviewHeaderState("Offline", AuroStatus.Neutral)
    hasAttention -> OverviewHeaderState("Needs attention", AuroStatus.Warning)
    else -> OverviewHeaderState("Online", AuroStatus.Success)
  }

internal fun overviewHeaderRoute(attentionRows: List<HomeAttentionRow>): SettingsRoute = attentionRows.firstOrNull()?.settingsRoute ?: SettingsRoute.Gateway

/** Top-level sessions only, ranked by their newest child; child sessions are reached through their parent. */
internal fun overviewRecentSessions(sessions: List<ChatSessionEntry>): List<ChatSessionEntry> {
  val parentByKey = navigationParentLinks(sessions)
  val threadActivity = mutableMapOf<String, Long>()
  sessions.forEach { session ->
    val activity = session.lastActivityAt ?: session.updatedAtMs ?: Long.MIN_VALUE
    var root = session.key
    while (true) root = parentByKey[root] ?: break
    threadActivity[root] = maxOf(threadActivity[root] ?: Long.MIN_VALUE, activity)
  }
  return sessions
    .filter { it.key !in parentByKey }
    .sortedWith(
      compareByDescending<ChatSessionEntry> { threadActivity[it.key] ?: Long.MIN_VALUE }
        .thenByDescending { it.lastActivityAt ?: it.updatedAtMs ?: Long.MIN_VALUE }
        .thenBy { it.key },
    ).distinctBy(ChatSessionEntry::key)
    .take(overviewRecentSessionLimit)
}

internal data class OverviewMetricCardSpec(
  val title: String,
  val value: String?,
  val subtitle: String,
  val icon: ImageVector,
  val status: AuroStatus,
  val tab: Tab,
  val settingsRoute: SettingsRoute? = null,
)

internal fun overviewMetricCardSpecs(
  isConnected: Boolean,
  hasAttention: Boolean,
  nodesDevicesSummary: GatewayNodesDevicesSummary,
  pendingApprovals: Int,
  sessionCount: Int,
): List<OverviewMetricCardSpec> {
  val onlineNodes = nodesDevicesSummary.nodes.count { it.connected }
  val nodeCount = nodesDevicesSummary.nodes.size
  return listOf(
    OverviewMetricCardSpec(
      title = nativeString("Gateway"),
      value = if (isConnected) nativeString("Online") else nativeString("Offline"),
      subtitle =
        when {
          !isConnected -> nativeString("Reconnect to continue")
          hasAttention -> nativeString("Review highlighted items")
          else -> nativeString("No highlighted items")
        },
      icon = Icons.Default.Favorite,
      status = overviewHeaderState(isConnected, hasAttention).status,
      tab = Tab.Settings,
      settingsRoute = SettingsRoute.Gateway,
    ),
    OverviewMetricCardSpec(
      title = nativeString("Nodes"),
      value = null,
      subtitle =
        when {
          nodesDevicesSummary.hasNodeCapabilityApprovalPending() -> nativeString("Review node access")
          nodeCount == 0 && (nodesDevicesSummary.pendingDevices.isNotEmpty() || nodesDevicesSummary.pairedDevices.isNotEmpty()) -> nodesDevicesSummaryText(nodesDevicesSummary)
          nodeCount == 0 -> nativeString("None paired")
          onlineNodes == nodeCount -> nativeString("\$onlineNodes online", onlineNodes)
          else -> nativeString("\$onlineNodes of \$nodeCount online", onlineNodes, nodeCount)
        },
      icon = SettingsRoute.NodesDevices.icon,
      status =
        when {
          nodesDevicesSummary.pendingDevices.isNotEmpty() || nodesDevicesSummary.hasNodeCapabilityApprovalPending() -> AuroStatus.Warning
          onlineNodes > 0 -> AuroStatus.Success
          else -> AuroStatus.Neutral
        },
      tab = Tab.Settings,
      settingsRoute = SettingsRoute.NodesDevices,
    ),
    OverviewMetricCardSpec(
      title = nativeString("Approvals"),
      value = pendingApprovals.toString(),
      subtitle = approvalsSummary(pendingApprovals),
      icon = SettingsRoute.Approvals.icon,
      status = if (pendingApprovals > 0) AuroStatus.Warning else AuroStatus.Neutral,
      tab = Tab.Settings,
      settingsRoute = SettingsRoute.Approvals,
    ),
    OverviewMetricCardSpec(
      title = nativeString("Threads"),
      value = sessionCount.toString(),
      subtitle = if (sessionCount == 0) nativeString("No recent threads") else nativeString("Recent conversations"),
      icon = SidebarDestination.Threads.icon,
      status = if (sessionCount > 0) AuroStatus.Success else AuroStatus.Neutral,
      tab = Tab.Sessions,
    ),
    OverviewMetricCardSpec(
      title = nativeString("Files"),
      value = if (isConnected) nativeString("Browse") else nativeString("Offline"),
      subtitle = nativeString("Agent workspace files"),
      icon = Icons.Outlined.Folder,
      status = if (isConnected) AuroStatus.Success else AuroStatus.Neutral,
      tab = Tab.Files,
    ),
  )
}

internal fun overviewActiveAgentId(
  selectedAgentId: String?,
  defaultAgentId: String?,
): String? = selectedAgentId?.trim()?.takeIf(String::isNotEmpty) ?: defaultAgentId

internal fun overviewAgentName(
  agents: List<GatewayAgentSummary>,
  defaultAgentId: String?,
): String {
  val agent = overviewAgent(agents = agents, defaultAgentId = defaultAgentId)
  return agent?.name?.takeIf { it.isNotBlank() } ?: agent?.id?.takeIf { it.isNotBlank() } ?: nativeString("Aurotrone")
}

internal fun overviewAgentBadgeText(
  agents: List<GatewayAgentSummary>,
  defaultAgentId: String?,
): String {
  val agent = overviewAgent(agents = agents, defaultAgentId = defaultAgentId)
  agent
    ?.emoji
    ?.trim()
    ?.takeIf { it.isNotEmpty() }
    ?.let { return it }
  if (agent == null) return "OC"
  val source = agent.name?.takeIf { it.isNotBlank() } ?: agent.id.takeIf { it.isNotBlank() } ?: nativeString("Aurotrone")
  return agentInitials(source)
}

private fun overviewAgent(
  agents: List<GatewayAgentSummary>,
  defaultAgentId: String?,
): GatewayAgentSummary? {
  val defaultId = defaultAgentId?.trim()?.takeIf(String::isNotEmpty)
  return defaultId?.let { id -> agents.firstOrNull { it.id == id } } ?: agents.firstOrNull()
}

internal fun overviewAgentActivityText(
  isConnected: Boolean,
  pendingRunCount: Int,
  sessionCount: Int,
  cronJobCount: Int,
  statusText: String,
): String =
  when {
    !isConnected -> statusText
    pendingRunCount == 1 -> nativeString("Working · 1 active run")
    pendingRunCount > 1 -> nativeString("Working · \$pendingRunCount active runs", pendingRunCount)
    sessionCount == 1 -> nativeString("Monitoring · 1 thread")
    sessionCount > 1 -> nativeString("Monitoring · \$sessionCount threads", sessionCount)
    cronJobCount == 1 -> nativeString("Monitoring · 1 scheduled job")
    cronJobCount > 1 -> nativeString("Monitoring · \$cronJobCount scheduled jobs", cronJobCount)
    else -> statusText
  }

private fun agentInitials(name: String): String =
  name
    .split(' ', '-', '_')
    .filter { it.isNotBlank() }
    .take(2)
    .mapNotNull { part -> localizedInitial(part, currentAppLanguage().languageTag) }
    .joinToString("")
    .ifBlank { "OC" }

private val sessionSourceLabels =
  mapOf(
    "cron" to "Cron",
    "discord" to "Discord",
    "guildchat" to "Guildchat",
    "imessage" to "iMessage",
    "matrix" to "Matrix",
    "slack" to "Slack",
    "telegram" to "Telegram",
    "whatsapp" to "WhatsApp",
    "workspace" to "Workspace",
  )

internal fun sessionSourceLabel(
  sessionKey: String,
  channelsSummary: GatewayChannelsSummary? = null,
): String {
  val normalized = sessionKey.trim()
  val scopedKey =
    if (normalized.startsWith("agent:", ignoreCase = true)) {
      normalized.substringAfter(':', missingDelimiterValue = "").substringAfter(':', missingDelimiterValue = "")
    } else {
      normalized
    }
  if (!scopedKey.contains(':') && !scopedKey.contains('#')) return nativeString("Aurotrone")
  val source = scopedKey.substringBefore(':').substringBefore('#').lowercase()
  val channelLabel =
    channelsSummary
      ?.channels
      ?.firstOrNull { channel ->
        channel.id.equals(source, ignoreCase = true)
      }?.label
      ?.takeIf { it.isNotBlank() }
  if (channelLabel != null) return channelLabel
  return nativeString(sessionSourceLabels[source] ?: "Aurotrone")
}

internal data class HomeAttentionRow(
  val title: String,
  val subtitle: String,
  val settingsRoute: SettingsRoute,
)

internal fun homeAttentionRows(
  isConnected: Boolean,
  pendingApprovals: Int,
  channelsSummary: GatewayChannelsSummary?,
  nodesDevicesSummary: GatewayNodesDevicesSummary,
  readyProviderCount: Int,
  unknownProviderCount: Int = 0,
): List<HomeAttentionRow> =
  buildList {
    if (!isConnected) {
      add(
        HomeAttentionRow(
          nativeString("Gateway"),
          nativeString("Connect before chat, voice, and live status."),
          SettingsRoute.Gateway,
        ),
      )
    }
    if (pendingApprovals > 0) {
      add(HomeAttentionRow(nativeString("Approvals"), approvalsSummary(pendingApprovals), SettingsRoute.Approvals))
    }
    if (channelsSummary?.channels?.any { it.error != null } == true) {
      add(HomeAttentionRow(nativeString("Channels"), channelsSummaryText(channelsSummary), SettingsRoute.Channels))
    }
    if (nodesDevicesSummary.pendingDevices.isNotEmpty() || nodesDevicesSummary.hasNodeCapabilityApprovalPending()) {
      add(HomeAttentionRow(nativeString("Nodes & Devices"), nodesDevicesSummaryText(nodesDevicesSummary), SettingsRoute.NodesDevices))
    }
    if (isConnected && readyProviderCount == 0 && unknownProviderCount == 0) {
      add(HomeAttentionRow(nativeString("Providers"), nativeString("No ready providers"), SettingsRoute.ProvidersModels))
    }
  }

@Composable
private fun HomeAttentionPanel(
  rows: List<HomeAttentionRow>,
  onOpenSettingsRoute: (SettingsRoute) -> Unit,
) {
  AuroPanel(contentPadding = PaddingValues(horizontal = 14.dp, vertical = 8.dp)) {
    Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
      Text(text = nativeString("Needs attention"), style = AuroTheme.type.caption, color = AuroTheme.colors.warning)
      rows.forEach { row ->
        HomeAttentionListRow(
          row = row,
          onClick = { onOpenSettingsRoute(row.settingsRoute) },
        )
      }
    }
  }
}

@Composable
private fun HomeAttentionListRow(
  row: HomeAttentionRow,
  onClick: () -> Unit,
) {
  val localizedTitle = nativeString(row.title)
  Surface(color = Color.Transparent, contentColor = AuroTheme.colors.text) {
    Row(
      modifier =
        Modifier
          .fillMaxWidth()
          .heightIn(min = 54.dp)
          .clip(RoundedCornerShape(AuroTheme.radii.row))
          .clickable(onClick = onClick)
          .padding(horizontal = 0.dp, vertical = 6.dp),
      verticalAlignment = Alignment.CenterVertically,
      horizontalArrangement = Arrangement.spacedBy(9.dp),
    ) {
      Icon(imageVector = row.settingsRoute.icon, contentDescription = null, modifier = Modifier.size(20.dp), tint = AuroTheme.colors.text)
      Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(1.dp)) {
        Text(
          text = localizedTitle,
          style = AuroTheme.type.body,
          color = AuroTheme.colors.text,
          maxLines = 1,
          overflow = TextOverflow.Ellipsis,
        )
        Text(text = nativeString(row.subtitle), style = AuroTheme.type.caption, color = AuroTheme.colors.textSubtle, maxLines = 1, overflow = TextOverflow.Ellipsis)
      }
      Icon(
        imageVector = Icons.AutoMirrored.Filled.KeyboardArrowRight,
        contentDescription = settingsRowDisclosureDescription(localizedTitle, opensRoute = true),
        modifier = Modifier.size(17.dp),
        tint = AuroTheme.colors.textMuted,
      )
    }
  }
}

internal data class RecentSessionListItem(
  val key: String,
  val title: String,
  val source: String,
  val metadata: String,
  val ownerAgentId: String? = null,
)

internal fun overviewRecentSessionRows(
  sessions: List<ChatSessionEntry>,
  channelsSummary: GatewayChannelsSummary?,
): List<RecentSessionListItem> =
  sessions
    .take(overviewRecentSessionVisibleLimit)
    .map { session ->
      val title = sessionPresentationTitle(session) { nativeString("Main thread") }
      RecentSessionListItem(
        key = session.key,
        ownerAgentId = session.ownerAgentId,
        title = title,
        source = sessionListSubtitle(session, sessionSourceLabel(session.key, channelsSummary)),
        metadata = (session.lastActivityAt ?: session.updatedAtMs)?.let(::relativeSessionTime) ?: "",
      )
    }

internal fun stableOverviewRecentRows(
  previousRows: List<RecentSessionListItem>,
  candidateRows: List<RecentSessionListItem>,
): List<RecentSessionListItem> {
  val previousRowsByKey = previousRows.associateBy { row -> row.key }
  return candidateRows.map { candidateRow ->
    val previousRow = previousRowsByKey[candidateRow.key]
    if (previousRow == null) {
      candidateRow
    } else {
      candidateRow.copy(
        title = candidateRow.title.ifBlank { previousRow.title },
        source = candidateRow.source.ifBlank { previousRow.source },
        metadata = candidateRow.metadata.ifBlank { previousRow.metadata },
      )
    }
  }
}

@Composable
private fun RecentSessionRowContent(
  row: RecentSessionListItem,
  onClick: () -> Unit,
) {
  Surface(color = Color.Transparent, contentColor = AuroTheme.colors.text) {
    Row(
      modifier =
        Modifier
          .fillMaxWidth()
          .heightIn(min = overviewListRowMinHeight)
          .clip(RoundedCornerShape(AuroTheme.radii.row))
          .clickable(onClick = onClick)
          .padding(horizontal = 0.dp, vertical = 5.dp),
      verticalAlignment = Alignment.CenterVertically,
      horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
      AuroIconBadge(
        icon = Icons.Outlined.ChatBubbleOutline,
        size = 30.dp,
        color = AuroTheme.colors.canvas,
        borderColor = AuroTheme.colors.border.copy(alpha = 0.7f),
      )
      Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(1.dp)) {
        Text(text = row.title, style = AuroTheme.type.body, color = AuroTheme.colors.text, maxLines = 1, overflow = TextOverflow.Ellipsis)
        Text(text = row.source, style = AuroTheme.type.caption, color = AuroTheme.colors.textSubtle, maxLines = 1, overflow = TextOverflow.Ellipsis)
      }
      Text(text = row.metadata, style = AuroTheme.type.caption, color = AuroTheme.colors.textMuted)
      Icon(
        imageVector = Icons.AutoMirrored.Filled.KeyboardArrowRight,
        contentDescription = nativeString("Open thread"),
        modifier = Modifier.size(14.dp),
        tint = AuroTheme.colors.textMuted,
      )
    }
  }
}

@Composable
private fun SettingsShellScreen(
  viewModel: MainViewModel,
  route: SettingsRoute,
  showSidebarButton: Boolean,
  onOpenSidebar: () -> Unit,
  onRouteChange: (SettingsRoute) -> Unit,
  onBack: () -> Unit,
  onOpenCommand: () -> Unit,
) {
  // Detail destinations own their own refreshes; opening an operational page must
  // not start all of the Settings Home subscriptions and requests.
  if (route != SettingsRoute.Home) {
    SettingsDetailScreen(viewModel = viewModel, route = route, onBack = onBack)
    return
  }
  val displayName by viewModel.displayName.collectAsState()
  val gatewayConnectionDisplay by viewModel.gatewayConnectionDisplay.collectAsState()
  val isConnected = gatewayConnectionDisplay.isConnected
  val models by viewModel.providerModelCatalog.collectAsState()
  val providers by viewModel.modelAuthProviders.collectAsState()
  val notificationForwardingEnabled by viewModel.notificationForwardingEnabled.collectAsState()
  val speakerEnabled by viewModel.speakerEnabled.collectAsState()
  val approvalInbox by viewModel.execApprovalInbox.collectAsState()
  val pendingToolCalls by viewModel.chatPendingToolCalls.collectAsState()
  val nodesDevicesSummary by viewModel.nodesDevicesSummary.collectAsState()
  val channelsState by viewModel.channelsState.collectAsState()
  val appearanceThemeMode by viewModel.appearanceThemeMode.collectAsState()
  val providerRows = providerRows(providers = providers, models = models)
  val readyProviderCount = providerRows.count { it.ready }
  val unknownProviderCount = providerRows.count { it.availability == ProviderAvailability.Unknown }
  val pendingApprovalsCount = approvalInbox.approvals.size + pendingToolCalls.size
  val appLanguage = currentAppLanguage()

  SettingsRefreshOnConnect(isConnected) {
    viewModel.refreshModelCatalog()
    viewModel.refreshProviderModels()
    viewModel.refreshNodesDevices()
    viewModel.refreshChannels()
    viewModel.refreshExecApprovals()
  }

  val settingsRows =
    listOf(
      SettingsRow(
        SettingsRoute.Appearance,
        joinedNativeText(
          separator = " · ",
          parts = listOf(verbatimText(appearanceThemeSummary(appearanceThemeMode)), verbatimText(appLanguage.displayName)),
        ),
      ),
      SettingsRow(SettingsRoute.Voice, if (speakerEnabled) nativeText("Speaker on") else nativeText("Speaker muted")),
      SettingsRow(SettingsRoute.Notifications, if (notificationForwardingEnabled) nativeText("Smart delivery") else nativeText("Off")),
      SettingsRow(SettingsRoute.PhoneCapabilities, nativeText("Permissions and shared capabilities")),
      SettingsRow(SettingsRoute.Gateway, verbatimText(gatewaySummary(gatewayConnectionDisplay)), needsAttention = !isConnected),
      SettingsRow(
        SettingsRoute.NodesDevices,
        if (isConnected) verbatimText(nodesDevicesSummaryText(nodesDevicesSummary)) else nativeText("Connect to manage devices"),
        needsAttention = isConnected && (nodesDevicesSummary.pendingDevices.isNotEmpty() || nodesDevicesSummary.hasNodeCapabilityApprovalPending()),
      ),
      SettingsRow(
        SettingsRoute.Channels,
        if (isConnected) channelsState.summaryText(::channelsSummaryText) else nativeText("Connect to manage channels"),
        needsAttention = isConnected && (channelsState.errorText != null || channelsState.summary?.channels?.any { it.error != null } == true),
      ),
      SettingsRow(
        SettingsRoute.ProvidersModels,
        when {
          !isConnected -> nativeText("Connect to manage providers")
          readyProviderCount > 0 -> nativeText("\$readyProviderCount ready", readyProviderCount)
          unknownProviderCount > 0 -> nativeText("Availability unknown")
          else -> nativeText("Review readiness")
        },
        needsAttention = isConnected && readyProviderCount == 0 && unknownProviderCount == 0,
      ),
      SettingsRow(
        SettingsRoute.Approvals,
        if (isConnected) verbatimText(approvalsSummary(pendingApprovalsCount)) else nativeText("Connect to review approvals"),
        needsAttention = isConnected && pendingApprovalsCount > 0,
      ),
      SettingsRow(SettingsRoute.Health, nativeText("Diagnostics and logs")),
      SettingsRow(SettingsRoute.About, nativeText("Version and update")),
    )

  AuroScaffold(
    contentPadding = PaddingValues(horizontal = AuroTheme.spacing.sm, vertical = AuroTheme.spacing.xxs),
    contentWindowInsets = WindowInsets.safeDrawing,
  ) {
    LazyColumn(
      modifier = Modifier.fillMaxSize(),
      contentPadding = PaddingValues(bottom = AuroTheme.spacing.lg),
    ) {
      item {
        Row(
          modifier = Modifier.fillMaxWidth(),
          verticalAlignment = Alignment.CenterVertically,
          horizontalArrangement = Arrangement.spacedBy(AuroTheme.spacing.xxs),
        ) {
          if (showSidebarButton) {
            AuroPlainIconButton(
              icon = Icons.Default.Menu,
              contentDescription = nativeString("Show Sidebar"),
              onClick = onOpenSidebar,
              modifier = Modifier.testTag("sidebar-open-settings"),
            )
          }
          Text(text = nativeString("Settings"), style = AuroTheme.type.display, color = AuroTheme.colors.text, modifier = Modifier.weight(1f))
          AuroPlainIconButton(icon = Icons.Default.Search, contentDescription = nativeString("Search settings"), onClick = onOpenCommand)
        }
      }
      item {
        SettingsListRow(
          title = verbatimText(displayName.ifBlank { "Aurotrone" }),
          value = nativeText("Device name and identity"),
          icon = SettingsRoute.Profile.icon,
          actionDescription = nativeString("Open profile"),
          onClick = { onRouteChange(SettingsRoute.Profile) },
        )
      }
      item {
        AuroPanel(contentPadding = PaddingValues(horizontal = AuroTheme.spacing.xs)) {
          SettingsListRow(
            title = SettingsRoute.SystemAgent.title,
            value = nativeText("Setup, status, and repair"),
            icon = SettingsRoute.SystemAgent.icon,
            iconTint = AuroTheme.colors.accent,
            onClick = { onRouteChange(SettingsRoute.SystemAgent) },
          )
        }
      }
      settingsSections(settingsRows).forEach { section ->
        item { SettingsSectionTitle(section.title) }
        items(section.rows, key = { it.route }) { row ->
          SettingsListRow(
            title = row.route.title,
            value = row.value,
            icon = row.route.icon,
            needsAttention = row.needsAttention,
            onClick = { onRouteChange(row.route) },
          )
        }
      }
      item { SettingsSectionTitle(nativeText("Account")) }
      item {
        SettingsListRow(
          title = nativeText("Sign Out"),
          value = nativeText("Return to setup"),
          icon = Icons.AutoMirrored.Filled.ExitToApp,
          opensRoute = false,
          onClick = viewModel::returnToGatewaySetup,
        )
      }
      item { SettingsSectionTitle(nativeText("Licenses")) }
      item {
        SettingsListRow(
          title = SettingsRoute.Licenses.title,
          value = verbatimText(""),
          icon = SettingsRoute.Licenses.icon,
          onClick = { onRouteChange(SettingsRoute.Licenses) },
        )
      }
      item {
        Text(
          modifier = Modifier.fillMaxWidth().padding(top = AuroTheme.spacing.lg),
          text = nativeString("Aurotrone \${BuildConfig.VERSION_NAME} (\${BuildConfig.VERSION_CODE})", BuildConfig.VERSION_NAME, BuildConfig.VERSION_CODE),
          style = AuroTheme.type.caption,
          color = AuroTheme.colors.textMuted,
          textAlign = TextAlign.Center,
        )
      }
    }
  }
}

private fun approvalsSummary(count: Int): String =
  when (count) {
    0 -> nativeString("No pending approvals")
    1 -> nativeString("1 pending")
    else -> nativeString("\$count pending", count)
  }

private fun cronJobsSummary(count: Int): String =
  when (count) {
    0 -> nativeString("No scheduled jobs")
    1 -> nativeString("1 scheduled")
    else -> nativeString("\$count scheduled", count)
  }

private fun <T> GatewaySummaryState<T>.summaryText(format: (T) -> String): NativeText =
  errorText ?: summary?.let { verbatimText(format(it)) }
    ?: if (refreshing) nativeText("Refreshing") else nativeText("Load from gateway")

private fun nodesDevicesSummaryText(summary: GatewayNodesDevicesSummary): String {
  val online = summary.nodes.count { it.connected }
  val devices = summary.pairedDevices.size
  return when {
    summary.pendingDevices.isNotEmpty() -> nativeString("\${summary.pendingDevices.size} pending", summary.pendingDevices.size)
    summary.hasNodeCapabilityApprovalPending() -> nativeString("Node approval pending")
    summary.nodes.isNotEmpty() -> nativeString("\$online/\${summary.nodes.size} online", online, summary.nodes.size)
    devices > 0 -> nativeString("\$devices paired", devices)
    else -> nativeString("No devices")
  }
}

private fun GatewayNodesDevicesSummary.hasNodeCapabilityApprovalPending(): Boolean = nodes.any { node -> nodeCapabilityApprovalNeedsUserAction(node.approvalState) }

internal fun channelsSummaryText(summary: GatewayChannelsSummary): String {
  val connected = summary.channels.count { it.connected }
  val issueCount = summary.channels.count { it.error != null }
  return when {
    issueCount == 1 -> nativeString("1 issue")
    issueCount > 1 -> nativeString("\$issueCount issues", issueCount)
    summary.channels.isNotEmpty() -> nativeString("\$connected/\${summary.channels.size} connected", connected, summary.channels.size)
    else -> nativeString("No channels")
  }
}

internal data class SettingsRow(
  val route: SettingsRoute,
  val value: NativeText,
  val needsAttention: Boolean = false,
)

internal data class SettingsSection(
  val title: NativeText,
  val rows: List<SettingsRow>,
)

internal fun settingsSections(rows: List<SettingsRow>): List<SettingsSection> =
  SettingsCategory.entries.filter { it != SettingsCategory.Workspace }.mapNotNull { category ->
    val sectionRows = rows.filter { row -> row.route.category == category }
    if (sectionRows.isEmpty()) null else SettingsSection(title = category.title, rows = sectionRows)
  }

@Composable
private fun SettingsSectionTitle(title: NativeText) {
  Text(
    text = title.resolveNativeTextResource(),
    modifier = Modifier.padding(top = AuroTheme.spacing.lg, bottom = AuroTheme.spacing.xxs, start = 4.dp),
    style = AuroTheme.type.label,
    color = AuroTheme.colors.textMuted,
  )
}

@Composable
private fun SettingsListRow(
  title: NativeText,
  value: NativeText,
  icon: ImageVector,
  needsAttention: Boolean = false,
  opensRoute: Boolean = true,
  iconTint: Color = AuroTheme.colors.textMuted,
  actionDescription: String? = null,
  onClick: () -> Unit,
) {
  val localizedTitle = title.resolveNativeTextResource()
  val subtitle = value.resolveNativeTextResource().takeIf { it.isNotBlank() }
  Row(
    modifier =
      Modifier
        .fillMaxWidth()
        .heightIn(min = if (subtitle == null) 56.dp else 72.dp)
        .clip(RoundedCornerShape(AuroTheme.radii.row))
        .clickable(role = Role.Button, onClick = onClick)
        .padding(horizontal = 4.dp, vertical = 12.dp),
    verticalAlignment = Alignment.CenterVertically,
    horizontalArrangement = Arrangement.spacedBy(AuroTheme.spacing.sm),
  ) {
    Icon(imageVector = icon, contentDescription = null, modifier = Modifier.size(24.dp), tint = iconTint)
    Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
      Text(text = localizedTitle, style = AuroTheme.type.body.copy(fontSize = 16.sp, lineHeight = 22.sp), color = AuroTheme.colors.text)
      if (subtitle != null) {
        Text(
          text = subtitle,
          style = AuroTheme.type.caption.copy(fontSize = 13.sp, lineHeight = 18.sp),
          color = if (needsAttention) AuroTheme.colors.warning else AuroTheme.colors.textMuted,
        )
      }
    }
    Icon(
      imageVector = Icons.AutoMirrored.Filled.KeyboardArrowRight,
      contentDescription = actionDescription ?: settingsRowDisclosureDescription(localizedTitle, opensRoute = opensRoute),
      modifier = Modifier.size(18.dp),
      tint = AuroTheme.colors.textSubtle,
    )
  }
}

internal fun settingsRowDisclosureDescription(
  localizedTitle: String,
  opensRoute: Boolean,
): String = if (opensRoute) nativeString("Open \${row.title}", localizedTitle) else localizedTitle

internal fun gatewaySummary(
  statusText: String,
  isConnected: Boolean,
  gatewayConnectionProblem: GatewayConnectionProblem? = null,
): String {
  if (isConnected) return if (statusText == "Connected (node offline)") gatewayConnectionStatusForDisplay(statusText) else nativeString("Online and ready")
  val status = statusText.trim().lowercase()
  return when {
    status.contains("connecting") -> nativeString("Connecting...")
    status.contains("pairing") -> nativeString("Waiting for pairing")
    status.contains("auth") || status.contains("device identity") -> gatewayAuthRecoveryLabel(gatewayConnectionProblem) ?: nativeString("Authentication needed")
    status.contains("fingerprint verification timed out") -> nativeString("TLS timed out")
    status.contains("no tls endpoint") -> nativeString("No TLS endpoint")
    status.contains("certificate") || status.contains("tls") -> nativeString("Certificate review needed")
    else -> nativeString("Not connected")
  }
}

internal fun gatewaySummary(display: GatewayConnectionDisplay): String = gatewaySummary(display.statusText, display.isConnected, display.problem)
