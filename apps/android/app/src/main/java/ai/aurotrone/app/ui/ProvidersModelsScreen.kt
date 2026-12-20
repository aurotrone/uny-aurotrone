package ai.aurotrone.app.ui

import ai.aurotrone.app.GatewayModelProviderSummary
import ai.aurotrone.app.GatewayModelSummary
import ai.aurotrone.app.MainViewModel
import ai.aurotrone.app.i18n.NativeText
import ai.aurotrone.app.i18n.nativeString
import ai.aurotrone.app.i18n.nativeText
import ai.aurotrone.app.i18n.resolveNativeText
import ai.aurotrone.app.providerDisplayName
import ai.aurotrone.app.ui.design.AuroEmptyState
import ai.aurotrone.app.ui.design.AuroPanel
import ai.aurotrone.app.ui.design.AuroScaffold
import ai.aurotrone.app.ui.design.AuroSecondaryButton
import ai.aurotrone.app.ui.design.AuroTheme
import ai.aurotrone.app.ui.design.badgeInitials
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material3.Icon
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp

/** Android provider readiness screen backed by the configured gateway model view. */
@Composable
internal fun ProvidersModelsScreen(
  viewModel: MainViewModel,
  onBack: () -> Unit,
) {
  val isConnected by viewModel.isConnected.collectAsState()
  val models by viewModel.providerModelCatalog.collectAsState()
  val providers by viewModel.modelAuthProviders.collectAsState()
  val refreshing by viewModel.providerModelCatalogRefreshing.collectAsState()
  val errorText by viewModel.providerModelCatalogErrorText.collectAsState()
  val providerRows = providerRows(providers = providers, models = models)

  SettingsRefreshOnConnect(isConnected) { viewModel.refreshProviderModels() }

  AuroScaffold(
    contentPadding =
      PaddingValues(
        start = AuroTheme.spacing.sm,
        top = AuroTheme.spacing.xxs,
        end = AuroTheme.spacing.sm,
        bottom = AuroTheme.spacing.xxxs,
      ),
  ) {
    LazyColumn(
      modifier = Modifier.fillMaxSize(),
      verticalArrangement = Arrangement.spacedBy(AuroTheme.spacing.xxs),
      contentPadding = PaddingValues(bottom = AuroTheme.spacing.xxxs),
    ) {
      item {
        Column(verticalArrangement = Arrangement.spacedBy(AuroTheme.spacing.xxs)) {
          Row(
            modifier = Modifier.fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.SpaceBetween,
          ) {
            Surface(
              onClick = onBack,
              modifier = Modifier.size(AuroTheme.spacing.touchTarget),
              shape = CircleShape,
              color = Color.Transparent,
              contentColor = AuroTheme.colors.text,
              border = BorderStroke(1.dp, AuroTheme.colors.borderStrong),
            ) {
              Box(contentAlignment = Alignment.Center) {
                Icon(imageVector = Icons.AutoMirrored.Filled.ArrowBack, contentDescription = nativeString("Back"), modifier = Modifier.size(17.dp))
              }
            }
          }
          Column(verticalArrangement = Arrangement.spacedBy(AuroTheme.spacing.xxxs)) {
            Text(text = nativeString("Providers & Models"), style = AuroTheme.type.display, color = AuroTheme.colors.text)
            Text(
              text = nativeString("Review provider readiness\nand configured models."),
              style = AuroTheme.type.caption,
              color = AuroTheme.colors.textMuted,
            )
          }
        }
      }

      item {
        ProviderOverviewPanel(
          isConnected = isConnected,
          providerRows = providerRows,
          modelCount = models.size,
          onRefresh = { viewModel.refreshProviderModels(refresh = true) },
          refreshing = refreshing,
        )
      }

      item {
        UppercaseSectionLabel(title = nativeString("Providers and configured models"))
      }

      if (!isConnected && providerRows.isEmpty()) {
        item {
          AuroEmptyState(title = nativeString("Gateway offline"), body = nativeString("Connect your Gateway to load provider readiness."))
        }
      } else {
        providerListItems(rows = providerRows, refreshing = refreshing)
      }

      errorText?.let { message ->
        item {
          SettingsMessagePanel(text = message)
        }
      }
    }
  }
}

internal data class ProviderRow(
  val id: String,
  val name: String,
  val status: String,
  val availability: ProviderAvailability,
  val models: List<GatewayModelSummary> = emptyList(),
) {
  val modelCount: Int get() = models.size

  val ready: Boolean
    get() = availability == ProviderAvailability.Available
}

internal enum class ProviderAvailability(
  val label: NativeText,
  val modelLabel: NativeText,
) {
  Available(nativeText("Ready"), nativeText("Available")),
  Unavailable(nativeText("Needs attention"), nativeText("Unavailable")),
  Unknown(nativeText("Unknown"), nativeText("Unknown")),
}

/** Combines gateway auth-provider readiness with configured model providers. */
internal fun providerRows(
  providers: List<GatewayModelProviderSummary>,
  models: List<GatewayModelSummary>,
): List<ProviderRow> {
  val providersById = providers.associateBy { it.id.normalizedProviderId() }
  val modelsByProvider =
    models
      .groupBy { it.provider.normalizedProviderId() }
      .mapValues { (_, providerModels) -> providerModels.sortedWith(modelComparator) }
  val providerIds = providersById.keys + modelsByProvider.keys
  return providerIds
    .map { providerId ->
      val providerModels = modelsByProvider[providerId].orEmpty()
      val authProvider = providersById[providerId]
      val availability = providerAvailability(authProvider = authProvider, models = providerModels)
      val displayId = providerModels.firstOrNull()?.provider?.takeIf { it.isNotBlank() } ?: authProvider?.id ?: providerId
      ProviderRow(
        id = displayId,
        name = authProvider?.displayName ?: providerDisplayName(displayId),
        status = availability.label.resolveNativeText(),
        availability = availability,
        models = providerModels,
      )
    }.sortedWith(compareBy({ providerPriority(it.id) }, { it.name.lowercase() }))
}

private fun providerAvailability(
  authProvider: GatewayModelProviderSummary?,
  models: List<GatewayModelSummary>,
): ProviderAvailability {
  if (models.any { it.available == true }) return ProviderAvailability.Available
  if (models.isNotEmpty()) {
    return if (models.all { it.available == false }) ProviderAvailability.Unavailable else ProviderAvailability.Unknown
  }
  return if (authProvider != null && modelProviderReady(authProvider.status)) {
    ProviderAvailability.Available
  } else {
    ProviderAvailability.Unavailable
  }
}

private fun String.normalizedProviderId(): String = trim().lowercase()

/** Normalizes gateway provider status strings into a ready/not-ready boolean. */
internal fun modelProviderReady(status: String): Boolean =
  when (status.trim().lowercase()) {
    "ok", "ready", "healthy", "configured", "static" -> true
    else -> false
  }

private val modelComparator = compareBy<GatewayModelSummary>({ it.name.lowercase() }, { it.id.lowercase() })

private fun providerPriority(provider: String): Int =
  when (provider.trim().lowercase()) {
    "openai" -> 0
    "anthropic" -> 1
    "google" -> 2
    "openrouter" -> 3
    "ollama", "ollama-local" -> 4
    "codex" -> 5
    else -> 100
  }

private fun LazyListScope.providerListItems(
  rows: List<ProviderRow>,
  refreshing: Boolean,
) {
  if (rows.isEmpty()) {
    item(key = "provider-catalog-empty") {
      ProviderListRow(
        row =
          ProviderRow(
            id = "loading",
            name = nativeString("Provider catalog"),
            status = if (refreshing) nativeString("Loading") else nativeString("No providers"),
            availability = ProviderAvailability.Unknown,
          ),
      )
    }
    return
  }
  rows.forEach { row ->
    item(key = "provider:${row.id}") {
      ProviderListRow(row = row)
    }
    items(
      count = row.models.size,
      key = { index -> "model:${row.id}:$index:${row.models[index].id}" },
    ) { index ->
      Box(modifier = Modifier.padding(horizontal = AuroTheme.spacing.xs)) {
        ProviderModelRow(model = row.models[index])
      }
    }
  }
}

@Composable
private fun ProviderOverviewPanel(
  isConnected: Boolean,
  providerRows: List<ProviderRow>,
  modelCount: Int,
  refreshing: Boolean,
  onRefresh: () -> Unit,
) {
  val readyCount = providerRows.count { it.ready }
  val needsSetupCount = providerRows.count { it.availability == ProviderAvailability.Unavailable }
  val unknownCount = providerRows.count { it.availability == ProviderAvailability.Unknown }
  AuroPanel(contentPadding = PaddingValues(horizontal = AuroTheme.spacing.xs, vertical = AuroTheme.spacing.xs)) {
    Column(verticalArrangement = Arrangement.spacedBy(AuroTheme.spacing.xs)) {
      Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(AuroTheme.spacing.xxs)) {
        ProviderMetricTile(label = nativeString("Ready"), value = readyCount.toString(), modifier = Modifier.weight(1f))
        ProviderMetricTile(label = nativeString("Needs"), value = needsSetupCount.toString(), modifier = Modifier.weight(1f))
        ProviderMetricTile(label = nativeString("Unknown"), value = unknownCount.toString(), modifier = Modifier.weight(1f))
      }
      Text(
        text = if (isConnected) configuredModelsOverviewText(modelCount) else nativeString("Connect your Gateway to view provider readiness."),
        style = AuroTheme.type.body,
        color = AuroTheme.colors.textMuted,
      )
      AuroSecondaryButton(text = if (refreshing) nativeString("Refreshing") else nativeString("Refresh"), onClick = onRefresh, enabled = isConnected && !refreshing, modifier = Modifier.fillMaxWidth())
    }
  }
}

@Composable
private fun ProviderMetricTile(
  label: String,
  value: String,
  modifier: Modifier = Modifier,
) {
  Surface(
    modifier = modifier,
    shape = RoundedCornerShape(AuroTheme.radii.panel),
    color = AuroTheme.colors.surface,
    border = BorderStroke(1.dp, AuroTheme.colors.border),
    contentColor = AuroTheme.colors.text,
  ) {
    Column(modifier = Modifier.padding(horizontal = AuroTheme.spacing.xxs, vertical = AuroTheme.spacing.xxs), verticalArrangement = Arrangement.spacedBy(AuroTheme.spacing.xxxs)) {
      Text(text = value, style = AuroTheme.type.title, color = AuroTheme.colors.text, maxLines = 1)
      Text(text = label, style = AuroTheme.type.caption, color = AuroTheme.colors.textMuted, maxLines = 1)
    }
  }
}

@Composable
private fun ProviderListRow(row: ProviderRow) {
  AuroPanel(contentPadding = PaddingValues(horizontal = AuroTheme.spacing.xs, vertical = AuroTheme.spacing.xxs)) {
    Row(modifier = Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(AuroTheme.spacing.xs)) {
      ProviderBadge(text = row.name)
      Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(AuroTheme.spacing.xxxs)) {
        Text(text = row.name, style = AuroTheme.type.body, color = AuroTheme.colors.text, maxLines = 1, overflow = TextOverflow.Ellipsis)
        Text(text = configuredModelsCountText(row.modelCount), style = AuroTheme.type.caption, color = AuroTheme.colors.textMuted, maxLines = 1)
      }
      AvailabilityPill(availability = row.availability, label = row.status)
    }
  }
}

internal fun configuredModelsOverviewText(count: Int): String =
  when (count) {
    0 -> nativeString("No configured models. Refresh to recheck availability.")
    1 -> nativeString("1 configured model. Refresh to recheck availability.")
    else -> nativeString("\$count configured models. Refresh to recheck availability.", count)
  }

internal fun configuredModelsCountText(count: Int): String =
  when (count) {
    0 -> nativeString("No configured models")
    1 -> nativeString("1 configured model")
    else -> nativeString("\$count configured models", count)
  }

@Composable
private fun ProviderModelRow(model: GatewayModelSummary) {
  Surface(shape = RoundedCornerShape(AuroTheme.radii.row), color = AuroTheme.colors.surface, border = BorderStroke(1.dp, AuroTheme.colors.border)) {
    Column(modifier = Modifier.fillMaxWidth().padding(horizontal = AuroTheme.spacing.xxs, vertical = AuroTheme.spacing.xxs), verticalArrangement = Arrangement.spacedBy(AuroTheme.spacing.xxs)) {
      Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(AuroTheme.spacing.xxs), verticalAlignment = Alignment.Top) {
        Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(AuroTheme.spacing.xxxs)) {
          Text(text = model.name, style = AuroTheme.type.body, color = AuroTheme.colors.text, maxLines = 1, overflow = TextOverflow.Ellipsis)
          Text(text = model.id, style = AuroTheme.type.caption, color = AuroTheme.colors.textMuted, maxLines = 2, overflow = TextOverflow.Ellipsis)
        }
        val availability = model.available.toProviderAvailability()
        AvailabilityPill(availability = availability, label = availability.modelLabel.resolveNativeText())
      }
      modelCapabilities(model).takeIf { it.isNotEmpty() }?.let { capabilities ->
        Text(text = capabilities, style = AuroTheme.type.caption, color = AuroTheme.colors.textSubtle, maxLines = 2, overflow = TextOverflow.Ellipsis)
      }
    }
  }
}

@Composable
private fun AvailabilityPill(
  availability: ProviderAvailability,
  label: String,
) {
  Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(AuroTheme.spacing.xxxs)) {
    Box(modifier = Modifier.size(4.5.dp).clip(CircleShape).background(availability.color()))
    Text(text = label, style = AuroTheme.type.caption, color = AuroTheme.colors.textMuted, maxLines = 1)
  }
}

@Composable
private fun ProviderAvailability.color(): Color =
  when (this) {
    ProviderAvailability.Available -> AuroTheme.colors.success
    ProviderAvailability.Unavailable -> AuroTheme.colors.warning
    ProviderAvailability.Unknown -> AuroTheme.colors.textSubtle
  }

private fun Boolean?.toProviderAvailability(): ProviderAvailability =
  when (this) {
    true -> ProviderAvailability.Available
    false -> ProviderAvailability.Unavailable
    null -> ProviderAvailability.Unknown
  }

internal fun modelCapabilities(model: GatewayModelSummary): String =
  buildList {
    if (model.supportsReasoning) add(nativeString("reasoning"))
    if (model.supportsVision) add(nativeString("image"))
    if (model.supportsAudio) add(nativeString("audio"))
    if (model.supportsVideo) add(nativeString("video"))
    if (model.supportsDocuments) add(nativeString("document"))
    model.contextTokens?.let { add(nativeString("\$context context", formatContextTokens(it))) }
  }.joinToString(" / ")

private fun formatContextTokens(tokens: Long): String = if (tokens >= 1_000) "${tokens / 1_000}k" else tokens.toString()

@Composable
private fun ProviderBadge(text: String) {
  Surface(modifier = Modifier.size(30.dp), shape = RoundedCornerShape(AuroTheme.radii.row), color = AuroTheme.colors.surfacePressed, border = BorderStroke(1.dp, AuroTheme.colors.border)) {
    Box(contentAlignment = Alignment.Center) {
      Text(text = badgeInitials(text, fallback = "AI"), style = AuroTheme.type.label, color = AuroTheme.colors.text, textAlign = TextAlign.Center)
    }
  }
}
