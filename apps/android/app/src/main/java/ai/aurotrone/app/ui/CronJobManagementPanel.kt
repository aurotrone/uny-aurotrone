package ai.aurotrone.app.ui

import ai.aurotrone.app.CronEditorDraftState
import ai.aurotrone.app.GatewayCronActionState
import ai.aurotrone.app.GatewayCronJobDetail
import ai.aurotrone.app.GatewayCronJobEdit
import ai.aurotrone.app.GatewayCronNoticeKind
import ai.aurotrone.app.GatewayCronPayloadEdit
import ai.aurotrone.app.GatewayCronRunHistoryState
import ai.aurotrone.app.GatewayCronRunSummary
import ai.aurotrone.app.GatewayCronScheduleEdit
import ai.aurotrone.app.i18n.nativeString
import ai.aurotrone.app.i18n.resolveNativeText
import ai.aurotrone.app.ui.design.AuroIconBadge
import ai.aurotrone.app.ui.design.AuroListItem
import ai.aurotrone.app.ui.design.AuroListPanel
import ai.aurotrone.app.ui.design.AuroPanel
import ai.aurotrone.app.ui.design.AuroPrimaryButton
import ai.aurotrone.app.ui.design.AuroSecondaryButton
import ai.aurotrone.app.ui.design.AuroSegmentedControl
import ai.aurotrone.app.ui.design.AuroStatus
import ai.aurotrone.app.ui.design.AuroStatusPill
import ai.aurotrone.app.ui.design.AuroTextField
import ai.aurotrone.app.ui.design.AuroTheme
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Delete
import androidx.compose.material.icons.filled.Edit
import androidx.compose.material.icons.filled.History
import androidx.compose.material.icons.filled.Lock
import androidx.compose.material.icons.filled.Pause
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material.icons.filled.Save
import androidx.compose.material.icons.filled.Schedule
import androidx.compose.material3.Icon
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp

@Composable
internal fun CronJobManagementPanel(
  job: GatewayCronJobDetail,
  editorDraft: CronEditorDraftState,
  onEditorDraftChange: (CronEditorDraftState) -> Unit,
  historyState: GatewayCronRunHistoryState,
  actionState: GatewayCronActionState,
  runPending: Boolean,
  operatorAdminScopeAvailable: Boolean,
  onRun: () -> Unit,
  onToggleEnabled: () -> Unit,
  onSave: (GatewayCronJobEdit) -> Unit,
  onRefreshHistory: () -> Unit,
  onDelete: () -> Unit,
) {
  val busy = actionState is GatewayCronActionState.Running
  val notice = (actionState as? GatewayCronActionState.Notice)?.takeIf { it.id == job.id }
  var showDeleteConfirmation by remember(job.id) { mutableStateOf(false) }

  if (showDeleteConfirmation) {
    AppConfirmationDialog(
      title = nativeString("Delete automation?"),
      confirmLabel = nativeString("Delete"),
      onConfirm = {
        showDeleteConfirmation = false
        onDelete()
      },
      onDismiss = { showDeleteConfirmation = false },
      text = {
        Column(
          modifier = Modifier.verticalScroll(rememberScrollState()),
          verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
          Text(job.name)
          Text(job.id)
          Text(nativeString("This permanently removes the automation and its schedule from the gateway."))
        }
      },
    )
  }

  notice?.let { value ->
    SettingsMessagePanel(
      text = value.message.resolveNativeText(),
      color =
        when (value.kind) {
          GatewayCronNoticeKind.Success -> AuroTheme.colors.success
          GatewayCronNoticeKind.Warning -> AuroTheme.colors.warning
          GatewayCronNoticeKind.Error -> AuroTheme.colors.danger
        },
    )
  }

  if (!operatorAdminScopeAvailable) CronAdminAccessPanel()
  if (editorDraft.requiresResolution) {
    SettingsMessagePanel(
      text =
        if (editorDraft.hasIncomingConflict) {
          nativeString("This automation changed while you were editing. Revert to the latest gateway version before saving.")
        } else {
          nativeString("Save or revert your edits before running, enabling, disabling, deleting, or refreshing this automation.")
        },
      color = AuroTheme.colors.warning,
    )
  }

  CronActionPanel(
    job = job,
    enabled = operatorAdminScopeAvailable && !busy && !editorDraft.requiresResolution,
    busy = busy,
    runPending = runPending,
    onRun = onRun,
    onToggleEnabled = onToggleEnabled,
    onDelete = { showDeleteConfirmation = true },
  )
  CronEditorPanel(
    job = job,
    draft = editorDraft,
    onDraftChange = onEditorDraftChange,
    enabled =
      operatorAdminScopeAvailable &&
        !busy &&
        !editorDraft.savePending &&
        !editorDraft.saveSucceeded,
    canRevert = !busy && !editorDraft.savePending && !editorDraft.saveSucceeded,
    busy = busy,
    onSave = onSave,
  )
  CronRunHistoryPanel(
    jobId = job.id,
    state = historyState,
    onRefresh = onRefreshHistory,
  )
}

@Composable
private fun CronAdminAccessPanel() {
  AuroPanel(verticalArrangement = Arrangement.spacedBy(7.dp)) {
    CronPanelHeading(title = nativeString("Admin access required"), icon = Icons.Default.Lock)
    Text(
      text =
        nativeString(
          "Cron changes require operator.admin. Setup codes intentionally do not grant it. Reconnect with the gateway's shared token or password to request admin access. If this device still lacks it, approve the pending scope upgrade from an existing admin client.",
        ),
      style = AuroTheme.type.body,
      color = AuroTheme.colors.textMuted,
    )
  }
}

@Composable
private fun CronActionPanel(
  job: GatewayCronJobDetail,
  enabled: Boolean,
  busy: Boolean,
  runPending: Boolean,
  onRun: () -> Unit,
  onToggleEnabled: () -> Unit,
  onDelete: () -> Unit,
) {
  AuroPanel(verticalArrangement = Arrangement.spacedBy(8.dp)) {
    Row(
      modifier = Modifier.fillMaxWidth(),
      horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
      AuroPrimaryButton(
        // Localization: the pending branch is a disabled execution status, not a command.
        text =
          when {
            busy -> nativeString("Working")
            runPending -> nativeString("Run Pending")
            else -> nativeString("Run Now")
          },
        onClick = onRun,
        modifier = Modifier.weight(1f),
        enabled = enabled && !runPending,
        icon = Icons.Default.PlayArrow,
      )
      AuroSecondaryButton(
        text = if (job.enabled) nativeString("Disable") else nativeString("Enable"),
        onClick = onToggleEnabled,
        modifier = Modifier.weight(1f),
        enabled = enabled,
        icon = if (job.enabled) Icons.Default.Pause else Icons.Default.PlayArrow,
      )
    }
    AuroSecondaryButton(
      text = nativeString("Delete Automation"),
      onClick = onDelete,
      modifier = Modifier.fillMaxWidth(),
      enabled = enabled,
      icon = Icons.Default.Delete,
    )
  }
}

@Composable
private fun CronEditorPanel(
  job: GatewayCronJobDetail,
  draft: CronEditorDraftState,
  onDraftChange: (CronEditorDraftState) -> Unit,
  enabled: Boolean,
  canRevert: Boolean,
  busy: Boolean,
  onSave: (GatewayCronJobEdit) -> Unit,
) {
  val edit = draft.edit
  AuroPanel(verticalArrangement = Arrangement.spacedBy(9.dp)) {
    CronPanelHeading(title = nativeString("Edit Automation"), icon = Icons.Default.Edit)
    CronSwitchRow(
      title = nativeString("Enabled"),
      subtitle = nativeString("Allow the scheduler to run this automation."),
      checked = edit.enabled,
      onCheckedChange = { onDraftChange(draft.withEdit(edit.copy(enabled = it))) },
      enabled = enabled,
    )
    if (edit.schedule is GatewayCronScheduleEdit.At) {
      CronSwitchRow(
        title = nativeString("Delete after run"),
        subtitle = nativeString("Remove this automation after a successful one-shot run."),
        checked = edit.deleteAfterRun,
        onCheckedChange = { onDraftChange(draft.withEdit(edit.copy(deleteAfterRun = it))) },
        enabled = enabled,
      )
    }
    AuroTextField(
      value = edit.name,
      onValueChange = { onDraftChange(draft.withEdit(edit.copy(name = it))) },
      placeholder = nativeString("Automation name"),
      label = nativeString("Name"),
      enabled = enabled,
    )
    AuroTextField(
      value = edit.description,
      onValueChange = { onDraftChange(draft.withEdit(edit.copy(description = it))) },
      placeholder = nativeString("Optional description"),
      label = nativeString("Description"),
      enabled = enabled,
      minLines = 2,
    )
    CronScheduleEditor(
      schedule = edit.schedule,
      enabled = enabled,
      onChange = { onDraftChange(draft.withEdit(edit.withSchedule(it))) },
    )
    AuroTextField(
      value = edit.sessionTarget,
      onValueChange = { onDraftChange(draft.withEdit(edit.copy(sessionTarget = it))) },
      placeholder = nativeString("main, isolated, current, or session:<id>"),
      label = nativeString("Session target"),
      enabled = enabled,
    )
    val wakeModeOptions = cronWakeModeOptions()
    AuroSegmentedControl(
      options = wakeModeOptions.map(CronWakeModeOption::label),
      selected = cronWakeModeLabel(edit.wakeMode),
      onSelect = { selectedLabel ->
        wakeModeOptions
          .firstOrNull { it.label == selectedLabel }
          ?.let { onDraftChange(draft.withEdit(edit.copy(wakeMode = it.code))) }
      },
      modifier = Modifier.fillMaxWidth(),
      enabledOptions =
        if (enabled) {
          wakeModeOptions.mapTo(mutableSetOf(), CronWakeModeOption::label)
        } else {
          emptySet()
        },
    )
    CronPayloadEditor(
      payload = edit.payload,
      originalCommandCwd = job.payloadCommandCwd,
      enabled = enabled,
      onChange = { onDraftChange(draft.withEdit(edit.copy(payload = it))) },
    )
    AuroPrimaryButton(
      text = if (busy) nativeString("Working") else nativeString("Save Changes"),
      onClick = {
        onDraftChange(draft.saveStarted())
        onSave(edit)
      },
      modifier = Modifier.fillMaxWidth(),
      enabled = enabled && draft.isDirty && !draft.hasIncomingConflict,
      icon = Icons.Default.Save,
    )
    if (draft.requiresResolution) {
      AuroSecondaryButton(
        text = nativeString("Revert Changes"),
        onClick = { onDraftChange(CronEditorDraftState.from(job)) },
        modifier = Modifier.fillMaxWidth(),
        enabled = canRevert,
      )
    }
  }
}

@Composable
private fun CronSwitchRow(
  title: String,
  subtitle: String,
  checked: Boolean,
  onCheckedChange: (Boolean) -> Unit,
  enabled: Boolean,
) {
  Row(
    modifier = Modifier.fillMaxWidth().heightIn(min = 50.dp),
    verticalAlignment = Alignment.CenterVertically,
    horizontalArrangement = Arrangement.spacedBy(9.dp),
  ) {
    Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(1.dp)) {
      Text(text = title, style = AuroTheme.type.body, color = AuroTheme.colors.text)
      Text(
        text = subtitle,
        style = AuroTheme.type.caption,
        color = AuroTheme.colors.textMuted,
        maxLines = 2,
        overflow = TextOverflow.Ellipsis,
      )
    }
    Switch(
      checked = checked,
      onCheckedChange = onCheckedChange,
      enabled = enabled,
      modifier = Modifier.semantics { contentDescription = title },
    )
  }
}

@Composable
private fun CronScheduleEditor(
  schedule: GatewayCronScheduleEdit,
  enabled: Boolean,
  onChange: (GatewayCronScheduleEdit) -> Unit,
) {
  Text(
    text = nativeString("Schedule · \${cronScheduleKindLabel(schedule)}", cronScheduleKindLabel(schedule)),
    style = AuroTheme.type.caption,
    color = AuroTheme.colors.textMuted,
  )
  when (schedule) {
    is GatewayCronScheduleEdit.At -> {
      AuroTextField(
        value = schedule.at,
        onValueChange = { onChange(schedule.copy(at = it)) },
        placeholder = nativeString("ISO time, e.g. 2026-07-09T09:30:00Z"),
        label = nativeString("Run at"),
        enabled = enabled,
      )
    }

    is GatewayCronScheduleEdit.Every -> {
      AuroTextField(
        value = schedule.everyMs,
        onValueChange = { onChange(schedule.copy(everyMs = it.filter(Char::isDigit))) },
        placeholder = nativeString("Milliseconds"),
        label = nativeString("Interval"),
        enabled = enabled,
      )
      AuroTextField(
        value = schedule.anchorMs,
        onValueChange = { onChange(schedule.copy(anchorMs = it.filter(Char::isDigit))) },
        placeholder = nativeString("Epoch milliseconds (optional)"),
        label = nativeString("Anchor"),
        enabled = enabled,
      )
    }

    is GatewayCronScheduleEdit.Cron -> {
      AuroTextField(
        value = schedule.expression,
        onValueChange = { onChange(schedule.copy(expression = it)) },
        placeholder = nativeString("Cron expression, e.g. 0 9 * * *"),
        label = nativeString("Expression"),
        enabled = enabled,
      )
      Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        AuroTextField(
          value = schedule.timezone,
          onValueChange = { onChange(schedule.copy(timezone = it)) },
          placeholder = nativeString("e.g. America/New_York"),
          label = nativeString("Timezone"),
          enabled = enabled,
          modifier = Modifier.weight(1f),
        )
        AuroTextField(
          value = schedule.staggerMs,
          onValueChange = { onChange(schedule.copy(staggerMs = it.filter(Char::isDigit))) },
          placeholder = nativeString("0 = exact"),
          label = nativeString("Stagger ms"),
          enabled = enabled,
          modifier = Modifier.weight(1f),
        )
      }
    }

    is GatewayCronScheduleEdit.OnExit -> {
      AuroTextField(
        value = schedule.command,
        onValueChange = { onChange(schedule.copy(command = it)) },
        placeholder = nativeString("Command to watch"),
        label = nativeString("Command"),
        enabled = enabled,
      )
      AuroTextField(
        value = schedule.cwd,
        onValueChange = { onChange(schedule.copy(cwd = it)) },
        placeholder = nativeString("Optional path"),
        label = nativeString("Working directory"),
        enabled = enabled,
      )
    }
  }
}

@Composable
private fun CronPayloadEditor(
  payload: GatewayCronPayloadEdit,
  originalCommandCwd: String?,
  enabled: Boolean,
  onChange: (GatewayCronPayloadEdit) -> Unit,
) {
  Text(
    text = nativeString("Payload · \${cronPayloadKindLabel(payload)}", cronPayloadKindLabel(payload)),
    style = AuroTheme.type.caption,
    color = AuroTheme.colors.textMuted,
  )
  when (payload) {
    is GatewayCronPayloadEdit.SystemEvent -> {
      AuroTextField(
        value = payload.text,
        onValueChange = { onChange(payload.copy(text = it)) },
        placeholder = nativeString("System event text"),
        label = nativeString("Event text"),
        enabled = enabled,
        minLines = 3,
      )
    }

    is GatewayCronPayloadEdit.AgentTurn -> {
      AuroTextField(
        value = payload.message,
        onValueChange = { onChange(payload.copy(message = it)) },
        placeholder = nativeString("Agent message"),
        label = nativeString("Message"),
        enabled = enabled,
        minLines = 3,
      )
      Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        AuroTextField(
          value = payload.model,
          onValueChange = { onChange(payload.copy(model = it)) },
          placeholder = nativeString("Optional override"),
          label = nativeString("Model"),
          enabled = enabled,
          modifier = Modifier.weight(1f),
        )
        AuroTextField(
          value = payload.thinking,
          onValueChange = { onChange(payload.copy(thinking = it)) },
          placeholder = nativeString("Optional override"),
          label = nativeString("Thinking"),
          enabled = enabled,
          modifier = Modifier.weight(1f),
        )
      }
    }

    is GatewayCronPayloadEdit.Command -> {
      val commandCwdCanBeCleared = originalCommandCwd == null
      AuroTextField(
        value = payload.argvJson,
        onValueChange = { onChange(payload.copy(argvJson = it)) },
        placeholder = nativeString("Command argv JSON array"),
        label = nativeString("Arguments"),
        enabled = enabled,
        minLines = 2,
      )
      AuroTextField(
        value = payload.cwd,
        onValueChange = { value ->
          if (commandCwdCanBeCleared || value.isNotBlank()) {
            onChange(payload.copy(cwd = value))
          }
        },
        placeholder = nativeString("Optional path"),
        label =
          if (commandCwdCanBeCleared) {
            nativeString("Command working directory")
          } else {
            nativeString("Command working directory · cannot clear")
          },
        enabled = enabled,
      )
      if (!commandCwdCanBeCleared) {
        Text(
          text = nativeString("The gateway can change this path but cannot clear an existing path."),
          style = AuroTheme.type.caption,
          color = AuroTheme.colors.textMuted,
        )
      }
    }

    is GatewayCronPayloadEdit.ReadOnlyScript -> {
      AuroTextField(
        value = payload.script,
        onValueChange = {},
        placeholder = nativeString("Script"),
        label = nativeString("Script · read-only"),
        enabled = false,
        minLines = 4,
      )
      Text(
        text = nativeString("Script payloads are preserved unchanged. Use the CLI to edit this script."),
        style = AuroTheme.type.caption,
        color = AuroTheme.colors.textMuted,
      )
    }
  }
}

@Composable
private fun CronRunHistoryPanel(
  jobId: String,
  state: GatewayCronRunHistoryState,
  onRefresh: () -> Unit,
) {
  val loading = (state as? GatewayCronRunHistoryState.Loading)?.id == jobId
  val runs = (state as? GatewayCronRunHistoryState.Loaded)?.takeIf { it.id == jobId }?.runs.orEmpty()
  val error = (state as? GatewayCronRunHistoryState.Error)?.takeIf { it.id == jobId }?.message
  CronPanelHeading(
    title = nativeString("Recent Runs"),
    icon = Icons.Default.History,
    modifier = Modifier.fillMaxWidth(),
  ) {
    AuroSecondaryButton(
      text = if (loading) nativeString("Loading") else nativeString("Reload"),
      onClick = onRefresh,
      enabled = !loading,
      icon = Icons.Default.Refresh,
    )
  }
  when {
    error != null -> {
      SettingsMessagePanel(text = error, color = AuroTheme.colors.warning)
    }

    runs.isEmpty() -> {
      SettingsMessagePanel(text = if (loading) nativeString("Loading recent runs…") else nativeString("No recent runs yet."))
    }

    else -> {
      AuroListPanel(items = runs) { run ->
        AuroListItem(
          title = formatCronTimestamp(run.ts),
          subtitle = cronRunSubtitle(run),
          leading = { AuroIconBadge(icon = Icons.Default.Schedule) },
          trailing = {
            val (text, status) = cronRunStatus(run.status)
            AuroStatusPill(text = text, status = status)
          },
        )
      }
    }
  }
}

@Composable
private fun CronPanelHeading(
  title: String,
  icon: ImageVector,
  modifier: Modifier = Modifier,
  action: (@Composable () -> Unit)? = null,
) {
  Row(
    modifier = modifier,
    verticalAlignment = Alignment.CenterVertically,
    horizontalArrangement = Arrangement.spacedBy(8.dp),
  ) {
    Icon(imageVector = icon, contentDescription = null, modifier = Modifier.size(17.dp), tint = AuroTheme.colors.text)
    Text(
      text = title,
      style = AuroTheme.type.section,
      color = AuroTheme.colors.text,
      modifier = if (action == null) Modifier else Modifier.weight(1f),
    )
    action?.invoke()
  }
}

private fun cronScheduleKindLabel(schedule: GatewayCronScheduleEdit): String =
  when (schedule) {
    is GatewayCronScheduleEdit.At -> nativeString("One time")
    is GatewayCronScheduleEdit.Every -> nativeString("Interval")
    is GatewayCronScheduleEdit.Cron -> nativeString("Cron")
    is GatewayCronScheduleEdit.OnExit -> nativeString("On command exit")
  }

private fun cronPayloadKindLabel(payload: GatewayCronPayloadEdit): String =
  when (payload) {
    is GatewayCronPayloadEdit.SystemEvent -> nativeString("System event")
    is GatewayCronPayloadEdit.AgentTurn -> nativeString("Agent turn")
    is GatewayCronPayloadEdit.Command -> nativeString("Command")
    is GatewayCronPayloadEdit.ReadOnlyScript -> nativeString("Script · read-only")
  }

internal data class CronWakeModeOption(
  val code: String,
  val label: String,
)

internal fun cronWakeModeOptions(): List<CronWakeModeOption> =
  listOf(
    CronWakeModeOption(code = "next-heartbeat", label = nativeString("Next heartbeat")),
    CronWakeModeOption(code = "now", label = nativeString("Now")),
  )

internal fun cronWakeModeLabel(code: String): String = cronWakeModeOptions().firstOrNull { it.code == code }?.label ?: code

internal fun cronRunSubtitle(run: GatewayCronRunSummary): String =
  listOfNotNull(
    run.durationMs?.let { durationMs -> nativeString("\${durationMs}ms", durationMs) },
    run.deliveryStatus?.let(::cronDeliveryStatusLabel),
    run.model,
    run.error ?: run.summary,
  ).joinToString(" · ").ifBlank { nativeString("No details") }

internal fun cronDeliveryStatusLabel(status: String): String =
  when (status.lowercase()) {
    "delivered" -> nativeString("Delivered")
    "not-delivered" -> nativeString("Not delivered")
    "unknown" -> nativeString("Unknown")
    "not-requested" -> nativeString("Not requested")
    else -> status
  }

private fun cronRunStatus(status: String?): Pair<String, AuroStatus> =
  when (status?.lowercase()) {
    "ok" -> "OK" to AuroStatus.Success
    "error" -> nativeString("Issue") to AuroStatus.Danger
    "skipped" -> nativeString("Skipped") to AuroStatus.Warning
    else -> nativeString("Unknown") to AuroStatus.Neutral
  }
