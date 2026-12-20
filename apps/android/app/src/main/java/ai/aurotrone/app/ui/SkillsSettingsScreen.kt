package ai.aurotrone.app.ui

import ai.aurotrone.app.AUROHUB_SKILL_GATEWAY_UNAVAILABLE
import ai.aurotrone.app.GatewayAuroHubInstallReview
import ai.aurotrone.app.GatewayAuroHubSkillSearchState
import ai.aurotrone.app.GatewayAuroHubSkillSummary
import ai.aurotrone.app.GatewaySkillSummary
import ai.aurotrone.app.MainViewModel
import ai.aurotrone.app.i18n.NativeText
import ai.aurotrone.app.i18n.nativeString
import ai.aurotrone.app.i18n.resolveNativeTextResource
import ai.aurotrone.app.isAuroHubSkillInstalled
import ai.aurotrone.app.isAuroHubSkillOperationActive
import ai.aurotrone.app.ui.design.AuroIconButton
import ai.aurotrone.app.ui.design.AuroListItem
import ai.aurotrone.app.ui.design.AuroListPanel
import ai.aurotrone.app.ui.design.AuroPanel
import ai.aurotrone.app.ui.design.AuroPill
import ai.aurotrone.app.ui.design.AuroSecondaryButton
import ai.aurotrone.app.ui.design.AuroSegmentedControl
import ai.aurotrone.app.ui.design.AuroStatus
import ai.aurotrone.app.ui.design.AuroStatusPill
import ai.aurotrone.app.ui.design.AuroTextBadge
import ai.aurotrone.app.ui.design.AuroTextField
import ai.aurotrone.app.ui.design.AuroTheme
import ai.aurotrone.app.ui.design.badgeInitials
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Search
import androidx.compose.material3.Surface
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp

private enum class SkillsTab {
  Installed,
  Browse,
}

private enum class InstalledSkillFilter {
  All,
  Ready,
  Setup,
  Off,
}

/** Settings screen for gateway skills and their readiness state. */
@Composable
internal fun SkillsSettingsScreen(
  viewModel: MainViewModel,
  onBack: () -> Unit,
) {
  val skillsState by viewModel.skillsState.collectAsState()
  val activeGatewayStableId by viewModel.activeGatewayStableId.collectAsState()
  val skillMutationKeys by viewModel.skillMutationKeys.collectAsState()
  val auroHubState by viewModel.auroHubSkillSearchState.collectAsState()
  val auroHubMethodsAvailable by viewModel.auroHubSkillMethodsAvailable.collectAsState()
  val isConnected by viewModel.isConnected.collectAsState()
  val operatorAdminScopeAvailable by viewModel.operatorAdminScopeAvailable.collectAsState()
  val canManageSkills = isConnected && operatorAdminScopeAvailable
  val skills = skillsState.summary.orEmpty()
  var selectedSkillKey by remember(activeGatewayStableId) { mutableStateOf<String?>(null) }
  var selectedTabName by rememberSaveable { mutableStateOf(SkillsTab.Installed.name) }
  var installedSearch by rememberSaveable { mutableStateOf("") }
  var installedFilterName by rememberSaveable { mutableStateOf(InstalledSkillFilter.All.name) }
  var auroHubQuery by rememberSaveable { mutableStateOf("") }
  val selectedTab = SkillsTab.entries.firstOrNull { it.name == selectedTabName } ?: SkillsTab.Installed
  val installedFilter =
    InstalledSkillFilter.entries.firstOrNull { it.name == installedFilterName }
      ?: InstalledSkillFilter.All
  val visibleSkills =
    remember(skills, installedSearch, installedFilter) {
      filterInstalledSkills(skills, installedSearch, installedFilter)
    }

  SettingsRefreshOnConnect(isConnected) { viewModel.refreshSkills() }

  selectedSkillKey?.let { skillKey ->
    val selectedSkill = skills.firstOrNull { it.skillKey == skillKey }
    SkillDetailSettingsScreen(
      skill = selectedSkill,
      skillKey = skillKey,
      isConnected = isConnected,
      canManageSkills = canManageSkills,
      isMutating = skillKey in skillMutationKeys,
      errorText = skillsState.errorText,
      onSkillEnabledChange = viewModel::setSkillEnabled,
      onBack = { selectedSkillKey = null },
    )
    return
  }

  SettingsDetailFrame(
    subtitle = nativeString("Manage installed skills and add trusted releases from AuroHub."),
    route = SettingsRoute.Skills,
    onBack = onBack,
  ) {
    SettingsRefreshControls(isConnected, skillsState.refreshing, skillsState.errorText, viewModel::refreshSkills)
    val installedTabLabel = nativeString("Installed")
    val browseTabLabel = nativeString("Browse")
    AuroSegmentedControl(
      options = listOf(installedTabLabel, browseTabLabel),
      selected = if (selectedTab == SkillsTab.Installed) installedTabLabel else browseTabLabel,
      onSelect = { selected ->
        selectedTabName =
          if (selected == installedTabLabel) SkillsTab.Installed.name else SkillsTab.Browse.name
      },
      modifier = Modifier.fillMaxWidth(),
    )
    if (isConnected && !operatorAdminScopeAvailable) {
      SettingsMessagePanel(
        text = nativeString("Skill changes require operator.admin. Reconnect with an admin-capable gateway token."),
        color = AuroTheme.colors.warning,
      )
    }
    when (selectedTab) {
      SkillsTab.Installed -> {
        SettingsSummaryContent(skillsState, isConnected, nativeString("Connect the gateway to load skills.")) { summary ->
          SkillsOverviewPanel(summary)
          InstalledSkillsPane(
            skills = skills,
            visibleSkills = visibleSkills,
            query = installedSearch,
            filter = installedFilter,
            canManageSkills = canManageSkills,
            mutatingSkillKeys = skillMutationKeys,
            onQueryChange = { installedSearch = it },
            onFilterChange = { installedFilterName = it.name },
            onSkillClick = { selectedSkillKey = it.skillKey },
            onSkillEnabledChange = viewModel::setSkillEnabled,
          )
        }
      }

      SkillsTab.Browse -> {
        AuroHubSkillSearchPanel(
          state = auroHubState,
          installedSkills = skills,
          query = auroHubQuery,
          isConnected = isConnected,
          methodsAvailable = auroHubMethodsAvailable,
          canManageSkills = canManageSkills,
          onQueryChange = { auroHubQuery = it },
          onSearch = { viewModel.searchAuroHubSkills(auroHubQuery) },
          onReviewInstall = viewModel::reviewAuroHubSkillInstall,
          onClearMessage = viewModel::clearAuroHubSkillMessage,
        )
      }
    }
  }
  auroHubState.installReview?.let { review ->
    AuroHubInstallReviewDialog(
      review = review,
      canInstall = canManageSkills && auroHubMethodsAvailable && review.slug !in auroHubState.installingSlugs,
      onDismiss = viewModel::dismissAuroHubSkillInstallReview,
      onInstall = {
        viewModel.dismissAuroHubSkillInstallReview()
        viewModel.installAuroHubSkill(review.slug, version = review.version)
      },
    )
  }
}

@Composable
private fun SkillDetailSettingsScreen(
  skill: GatewaySkillSummary?,
  skillKey: String,
  isConnected: Boolean,
  canManageSkills: Boolean,
  isMutating: Boolean,
  errorText: NativeText?,
  onSkillEnabledChange: (String, Boolean) -> Unit,
  onBack: () -> Unit,
) {
  BackHandler(onBack = onBack)

  SettingsDetailFrame(
    title = skill?.name ?: skillKey,
    subtitle = nativeString("Inspect and manage installed skill state."),
    route = SettingsRoute.Skills,
    onBack = onBack,
  ) {
    errorText?.let { error ->
      SettingsMessagePanel(text = error.resolveNativeTextResource(), color = AuroTheme.colors.warning)
    }
    skill?.let { summary ->
      SettingsMetricPanel(
        rows =
          listOf(
            SettingsMetric(nativeString("Status"), skillStatusText(summary)),
            SettingsMetric(nativeString("Source"), skillSourceLabel(summary)),
            SettingsMetric(nativeString("Missing"), summary.missingCount.toString()),
          ),
      )
      SkillSwitchPanel(
        skill = summary,
        canManageSkills = canManageSkills,
        isMutating = isMutating,
        onSkillEnabledChange = onSkillEnabledChange,
      )
      SettingsMessagePanel(title = nativeString("Setup"), text = skillConfigurationText(summary), spacing = 6.dp)
    }
    SkillDetailPanel(skill = skill, isConnected = isConnected)
  }
}

private data class SkillReadinessSegment(
  val label: String,
  val count: Int,
  val color: Color,
)

@Composable
private fun SkillsOverviewPanel(skills: List<GatewaySkillSummary>) {
  val segments =
    listOf(
      SkillReadinessSegment(nativeString("Ready"), skills.count(::skillReady), AuroTheme.colors.success),
      SkillReadinessSegment(nativeString("Needs Setup"), skills.count(::skillNeedsSetup), AuroTheme.colors.warning),
      SkillReadinessSegment(nativeString("Off"), skills.count { it.disabled }, AuroTheme.colors.textSubtle),
    )
  AuroPanel(contentPadding = PaddingValues(14.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
    Column(verticalArrangement = Arrangement.spacedBy(1.dp)) {
      Text(text = skills.size.toString(), style = AuroTheme.type.display, color = AuroTheme.colors.text)
      Text(text = nativeString("Installed"), style = AuroTheme.type.caption, color = AuroTheme.colors.textMuted)
    }
    Row(
      modifier =
        Modifier
          .fillMaxWidth()
          .height(6.dp)
          .clip(RoundedCornerShape(AuroTheme.radii.pill))
          .background(AuroTheme.colors.surfacePressed),
    ) {
      segments.forEach { segment ->
        if (segment.count > 0) {
          Box(modifier = Modifier.weight(segment.count.toFloat()).fillMaxHeight().background(segment.color))
        }
      }
    }
    Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
      segments.forEach { segment ->
        Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
          Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            Box(modifier = Modifier.size(6.dp).clip(CircleShape).background(segment.color))
            Text(text = segment.label, style = AuroTheme.type.caption, color = AuroTheme.colors.textMuted, maxLines = 1)
          }
          Text(text = segment.count.toString(), style = AuroTheme.type.section, color = AuroTheme.colors.text)
        }
      }
    }
  }
}

@Composable
private fun InstalledSkillsPane(
  skills: List<GatewaySkillSummary>,
  visibleSkills: List<GatewaySkillSummary>,
  query: String,
  filter: InstalledSkillFilter,
  canManageSkills: Boolean,
  mutatingSkillKeys: Set<String>,
  onQueryChange: (String) -> Unit,
  onFilterChange: (InstalledSkillFilter) -> Unit,
  onSkillClick: (GatewaySkillSummary) -> Unit,
  onSkillEnabledChange: (String, Boolean) -> Unit,
) {
  AuroPanel(verticalArrangement = Arrangement.spacedBy(8.dp)) {
    AuroTextField(value = query, onValueChange = onQueryChange, placeholder = nativeString("Search installed skills"))
    Row(
      modifier = Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()),
      horizontalArrangement = Arrangement.spacedBy(6.dp),
    ) {
      InstalledSkillFilter.entries.forEach { option ->
        AuroPill(
          text = installedSkillFilterLabel(option),
          selected = option == filter,
          onClick = { onFilterChange(option) },
        )
      }
    }
  }
  when {
    skills.isEmpty() -> {
      SettingsMessagePanel(
        title = nativeString("No skills installed."),
        text = nativeString("Skills installed on the gateway will appear here."),
      )
    }

    visibleSkills.isEmpty() -> {
      SettingsMessagePanel(text = nativeString("No installed skills match this search."))
    }

    else -> {
      AuroListPanel(items = visibleSkills) { skill ->
        SkillListRow(
          skill = skill,
          canManageSkills = canManageSkills,
          isMutating = skill.skillKey in mutatingSkillKeys,
          onClick = { onSkillClick(skill) },
          onSkillEnabledChange = onSkillEnabledChange,
        )
      }
    }
  }
}

@Composable
private fun SkillSwitchPanel(
  skill: GatewaySkillSummary,
  canManageSkills: Boolean,
  isMutating: Boolean,
  onSkillEnabledChange: (String, Boolean) -> Unit,
) {
  AuroPanel {
    Row(
      modifier = Modifier.fillMaxWidth(),
      verticalAlignment = Alignment.CenterVertically,
      horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
      Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Text(text = nativeString("Gateway switch"), style = AuroTheme.type.section, color = AuroTheme.colors.text)
        Text(
          text = if (skill.disabled) nativeString("Disabled for all agents.") else nativeString("Enabled for eligible agents."),
          style = AuroTheme.type.body,
          color = AuroTheme.colors.textMuted,
        )
      }
      Switch(
        checked = !skill.disabled,
        onCheckedChange = { onSkillEnabledChange(skill.skillKey, it) },
        enabled = canManageSkills && !isMutating,
        modifier = Modifier.semantics { contentDescription = skill.name },
      )
    }
  }
}

@Composable
private fun SkillDetailPanel(
  skill: GatewaySkillSummary?,
  isConnected: Boolean,
) {
  if (!isConnected) {
    SettingsMessagePanel(text = nativeString("Connect the gateway to load skill details."))
    return
  }
  if (skill == null) {
    SettingsMessagePanel(text = nativeString("Skill detail is not available in the current skills status."))
    return
  }
  SettingsMetricPanel(
    rows =
      listOf(
        SettingsMetric(nativeString("Skill Key"), skill.skillKey),
        SettingsMetric(nativeString("Display"), skill.name),
        SettingsMetric(nativeString("Source"), skillSourceLabel(skill)),
        SettingsMetric(nativeString("Install Options"), skill.installCount.toString()),
      ),
  )
  skill.description?.let { description ->
    SettingsMessagePanel(title = nativeString("Description"), text = description, spacing = 6.dp)
  }
}

@Composable
private fun SkillListRow(
  skill: GatewaySkillSummary,
  canManageSkills: Boolean,
  isMutating: Boolean,
  onClick: () -> Unit,
  onSkillEnabledChange: (String, Boolean) -> Unit,
) {
  AuroListItem(
    title = skill.name,
    subtitle = skillSubtitle(skill),
    modifier = Modifier.clickable(onClickLabel = nativeString("Open skill detail"), onClick = onClick),
    leading = { AuroTextBadge(text = skill.emoji ?: badgeInitials(skill.name, fallback = "S")) },
    trailing = {
      Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        AuroStatusPill(text = skillStatusText(skill), status = skillStatus(skill))
        Switch(
          checked = !skill.disabled,
          onCheckedChange = { onSkillEnabledChange(skill.skillKey, it) },
          enabled = canManageSkills && !isMutating,
          modifier = Modifier.semantics { contentDescription = skill.name },
        )
      }
    },
  )
}

@Composable
private fun AuroHubSkillSearchPanel(
  state: GatewayAuroHubSkillSearchState,
  installedSkills: List<GatewaySkillSummary>,
  query: String,
  isConnected: Boolean,
  methodsAvailable: Boolean,
  canManageSkills: Boolean,
  onQueryChange: (String) -> Unit,
  onSearch: () -> Unit,
  onReviewInstall: (GatewayAuroHubSkillSummary) -> Unit,
  onClearMessage: () -> Unit,
) {
  AuroPanel(verticalArrangement = Arrangement.spacedBy(10.dp)) {
    Text(text = nativeString("Find on AuroHub"), style = AuroTheme.type.section, color = AuroTheme.colors.text)
    Text(
      text = nativeString("Search registry metadata. The Gateway verifies trust again before any download."),
      style = AuroTheme.type.body,
      color = AuroTheme.colors.textMuted,
    )
    if (isConnected && !methodsAvailable) {
      Text(
        text = nativeString(AUROHUB_SKILL_GATEWAY_UNAVAILABLE),
        style = AuroTheme.type.body,
        color = AuroTheme.colors.warning,
      )
    }
    Row(
      modifier = Modifier.fillMaxWidth(),
      verticalAlignment = Alignment.CenterVertically,
      horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
      AuroTextField(
        value = query,
        onValueChange = onQueryChange,
        placeholder = nativeString("Search AuroHub"),
        modifier = Modifier.weight(1f),
      )
      AuroIconButton(
        icon = Icons.Default.Search,
        contentDescription = if (state.searching) nativeString("Searching") else nativeString("Search"),
        onClick = onSearch,
        enabled = isConnected && methodsAvailable && !state.searching,
      )
    }
  }
  if (state.errorText != null || state.messageText != null) {
    AuroHubNoticeCard(
      errorText = state.errorText,
      messageText = state.messageText,
      onDismiss = onClearMessage,
    )
  }
  if (state.results.isNotEmpty()) {
    AuroListPanel(items = state.results) { skill ->
      val installed = isAuroHubSkillInstalled(installedSkills, skill)
      val subtitleParts =
        listOfNotNull(
          skill.summary,
          skill.reference,
          skill.version?.let { nativeString("Version \$it", it) },
          // An install-only row never opens a review dialog, so the warning has to show here.
          nativeString("Not scanned by AuroHub").takeIf { skill.isUnscannedSource },
        )
      AuroListItem(
        title = skill.displayName,
        subtitle = subtitleParts.joinToString(" · "),
        leading = { AuroTextBadge(text = badgeInitials(skill.displayName, fallback = "S")) },
        trailing = {
          val reviewing = state.reviewingSlug == skill.reference
          val installing = isAuroHubSkillOperationActive(state.installingSlugs, skill.reference)
          val canActOnResult =
            isConnected &&
              methodsAvailable &&
              !installed &&
              !reviewing &&
              !installing &&
              (skill.canReadDetails || canManageSkills)
          AuroSecondaryButton(
            text =
              when {
                installed -> nativeString("Installed")

                installing -> nativeString("Installing")

                reviewing -> nativeString("Loading")

                // The Gateway cannot answer detail for install-only sources, so no Review offer.
                skill.canReadDetails -> nativeString("Review")

                else -> nativeString("Install")
              },
            onClick = { onReviewInstall(skill) },
            // Reviewing only needs read access, but an install-only row installs on the first tap,
            // so it stays disabled without admin instead of erroring after the tap.
            enabled = canActOnResult,
          )
        },
      )
    }
  }
}

@Composable
private fun AuroHubNoticeCard(
  errorText: String?,
  messageText: String?,
  onDismiss: () -> Unit,
) {
  val isError = errorText != null
  val rawText = errorText ?: messageText.orEmpty()
  val summary = rawText.substringBefore("\n\n").trim()
  val details = rawText.substringAfter("\n\n", missingDelimiterValue = "").trim().takeIf(String::isNotBlank)
  var detailsExpanded by rememberSaveable(rawText) { mutableStateOf(false) }
  val accent = if (isError) AuroTheme.colors.danger else AuroTheme.colors.success
  val background = if (isError) AuroTheme.colors.dangerSoft else AuroTheme.colors.successSoft
  val title = if (isError) nativeString("Blocked") else nativeString("Installed")

  Surface(
    modifier = Modifier.fillMaxWidth(),
    shape = RoundedCornerShape(AuroTheme.radii.panel),
    color = background,
    border = BorderStroke(1.dp, accent.copy(alpha = 0.45f)),
  ) {
    Column(modifier = Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
      Row(
        modifier = Modifier.fillMaxWidth(),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp),
      ) {
        Box(modifier = Modifier.size(8.dp).clip(CircleShape).background(accent))
        Text(text = title, style = AuroTheme.type.section, color = AuroTheme.colors.text, modifier = Modifier.weight(1f))
      }
      Text(text = summary, style = AuroTheme.type.body, color = AuroTheme.colors.textMuted)
      if (detailsExpanded && details != null) {
        Surface(
          modifier = Modifier.fillMaxWidth(),
          shape = RoundedCornerShape(AuroTheme.radii.control),
          color = AuroTheme.colors.surface.copy(alpha = 0.72f),
        ) {
          Text(
            text = details,
            modifier = Modifier.padding(10.dp),
            style = AuroTheme.type.mono,
            color = AuroTheme.colors.textMuted,
          )
        }
      }
      Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        if (details != null && !detailsExpanded) {
          AuroSecondaryButton(
            text = nativeString("Review"),
            onClick = { detailsExpanded = true },
            modifier = Modifier.weight(1f),
          )
        }
        AuroSecondaryButton(
          text = nativeString("Dismiss"),
          onClick = onDismiss,
          modifier = Modifier.weight(1f),
        )
      }
    }
  }
}

@Composable
private fun AuroHubInstallReviewDialog(
  review: GatewayAuroHubInstallReview,
  canInstall: Boolean,
  onDismiss: () -> Unit,
  onInstall: () -> Unit,
) {
  AppConfirmationDialog(
    title = nativeString("Review AuroHub skill"),
    confirmLabel = nativeString("Verify and install"),
    onConfirm = onInstall,
    onDismiss = onDismiss,
    confirmEnabled = canInstall,
    text = {
      Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text(text = review.displayName, style = AuroTheme.type.section, color = AuroTheme.colors.text)
        review.summary?.let {
          Text(text = it, style = AuroTheme.type.body, color = AuroTheme.colors.textMuted)
        }
        ReviewLine(label = nativeString("Version"), value = review.version)
        ReviewLine(label = nativeString("Publisher"), value = review.author)
        Text(
          text = nativeString("The Gateway verifies this exact release with AuroHub before download. Review findings appear in the install result. Blocked releases or unavailable security verification prevent installation."),
          style = AuroTheme.type.body,
          color = AuroTheme.colors.textMuted,
        )
      }
    },
  )
}

@Composable
private fun ReviewLine(
  label: String,
  value: String,
) {
  Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
    Text(text = label, style = AuroTheme.type.caption, color = AuroTheme.colors.textMuted)
    Text(text = value, style = AuroTheme.type.body, color = AuroTheme.colors.text)
  }
}

private fun filterInstalledSkills(
  skills: List<GatewaySkillSummary>,
  query: String,
  filter: InstalledSkillFilter,
): List<GatewaySkillSummary> {
  val normalizedQuery = query.trim()
  return skills.filter { skill ->
    val matchesQuery =
      normalizedQuery.isEmpty() ||
        skill.name.contains(normalizedQuery, ignoreCase = true) ||
        skill.skillKey.contains(normalizedQuery, ignoreCase = true) ||
        skill.description?.contains(normalizedQuery, ignoreCase = true) == true
    val matchesFilter =
      when (filter) {
        InstalledSkillFilter.All -> true
        InstalledSkillFilter.Ready -> skillReady(skill)
        InstalledSkillFilter.Setup -> skillNeedsSetup(skill)
        InstalledSkillFilter.Off -> skill.disabled
      }
    matchesQuery && matchesFilter
  }
}

private fun installedSkillFilterLabel(filter: InstalledSkillFilter): String =
  when (filter) {
    InstalledSkillFilter.All -> nativeString("All")
    InstalledSkillFilter.Ready -> nativeString("Ready")
    InstalledSkillFilter.Setup -> nativeString("Needs Setup")
    InstalledSkillFilter.Off -> nativeString("Off")
  }

internal fun skillReady(skill: GatewaySkillSummary): Boolean =
  !skill.disabled &&
    skill.eligible &&
    !skill.blockedByAllowlist &&
    !skill.blockedByAgentFilter &&
    skill.missingCount == 0

private fun skillNeedsSetup(skill: GatewaySkillSummary): Boolean =
  !skill.disabled &&
    (skill.blockedByAllowlist || skill.blockedByAgentFilter || !skill.eligible || skill.missingCount > 0)

private fun skillStatusText(skill: GatewaySkillSummary): String =
  when {
    skill.disabled -> nativeString("Off")
    skillNeedsSetup(skill) -> nativeString("Setup")
    else -> nativeString("Ready")
  }

private fun skillStatus(skill: GatewaySkillSummary): AuroStatus =
  when {
    skill.disabled -> AuroStatus.Neutral
    skillNeedsSetup(skill) -> AuroStatus.Warning
    else -> AuroStatus.Success
  }

private fun skillSubtitle(skill: GatewaySkillSummary): String {
  val issue =
    when {
      skill.disabled -> nativeString("Disabled")
      skill.blockedByAllowlist -> nativeString("Blocked")
      skill.blockedByAgentFilter -> nativeString("Not available to this agent")
      skill.missingCount > 0 -> skillMissingItemsText(skill.missingCount)
      !skill.eligible -> nativeString("Needs setup")
      else -> null
    }
  return listOfNotNull(skill.description, skillSourceLabel(skill), issue).joinToString(" · ")
}

private fun skillConfigurationText(skill: GatewaySkillSummary): String =
  when {
    skill.disabled -> nativeString("This skill is disabled on the gateway. Enable it here when the current connection has operator.admin.")
    skill.blockedByAllowlist -> nativeString("This skill is blocked by the gateway allowlist. Allowlist changes stay on desktop or CLI.")
    skill.blockedByAgentFilter -> nativeString("This skill is installed but not available to the current agent. Agent filters stay on desktop or CLI.")
    skill.missingCount > 0 -> skillMissingConfigurationText(skill.missingCount)
    !skill.eligible -> nativeString("This skill is installed but not currently eligible to run. Use desktop or CLI for configuration changes.")
    else -> nativeString("Ready on this gateway. Android can enable or disable it globally; setup and configuration stay on desktop or CLI.")
  }

internal fun skillMissingItemsText(count: Int): String =
  when (count) {
    0 -> nativeString("No missing items")
    1 -> nativeString("1 missing item")
    else -> nativeString("\$count missing items", count)
  }

internal fun skillMissingConfigurationText(count: Int): String =
  when (count) {
    1 -> nativeString("This skill needs 1 setup item. Android shows what is installed; setup/config changes stay on desktop or CLI.")
    else -> nativeString("This skill needs \$count setup items. Android shows what is installed; setup/config changes stay on desktop or CLI.", count)
  }

private fun skillSourceLabel(skill: GatewaySkillSummary): String =
  when (skill.source) {
    "aurotrone-bundled" -> if (skill.bundled) nativeString("Built-in") else nativeString("Bundled")
    "aurotrone-managed" -> nativeString("Installed")
    "aurotrone-workspace" -> nativeString("Workspace")
    "aurotrone-extra" -> nativeString("Extra")
    else -> nativeString("Skill")
  }
