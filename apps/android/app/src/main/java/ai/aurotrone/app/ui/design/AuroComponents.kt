package ai.aurotrone.app.ui.design

import ai.aurotrone.app.uppercaseFirstGraphemeOrNull
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsFocusedAsState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp

internal enum class AuroStatus {
  Neutral,
  Success,
  Warning,
  Danger,
}

internal fun AuroColors.statusColors(
  status: AuroStatus,
  neutral: Color = textMuted,
): Pair<Color, Color> =
  when (status) {
    AuroStatus.Neutral -> neutral to surfaceRaised
    AuroStatus.Success -> success to successSoft
    AuroStatus.Warning -> warning to warningSoft
    AuroStatus.Danger -> danger to dangerSoft
  }

@Composable
internal fun AuroScaffold(
  modifier: Modifier = Modifier,
  contentPadding: PaddingValues = PaddingValues(horizontal = AuroTheme.spacing.sm, vertical = AuroTheme.spacing.xxs),
  contentWindowInsets: WindowInsets = WindowInsets.safeDrawing,
  content: @Composable () -> Unit,
) {
  Box(
    modifier =
      modifier
        .fillMaxSize()
        .background(AuroTheme.colors.canvas)
        .windowInsetsPadding(contentWindowInsets)
        .padding(contentPadding),
  ) {
    content()
  }
}

@Composable
internal fun AuroSectionHeader(
  title: String,
  modifier: Modifier = Modifier,
  action: (@Composable () -> Unit)? = null,
) {
  Row(
    modifier = modifier.fillMaxWidth(),
    verticalAlignment = Alignment.CenterVertically,
    horizontalArrangement = Arrangement.SpaceBetween,
  ) {
    Text(
      text = title,
      style = AuroTheme.type.section,
      color = AuroTheme.colors.text,
    )
    action?.invoke()
  }
}

@Composable
internal fun AuroPrimaryButton(
  text: String,
  onClick: () -> Unit,
  modifier: Modifier = Modifier,
  enabled: Boolean = true,
  icon: ImageVector? = null,
  loading: Boolean = false,
  contentPadding: PaddingValues = PaddingValues(horizontal = 14.dp, vertical = 6.dp),
  disabledContentColor: Color = AuroTheme.colors.textSubtle,
) {
  Button(
    onClick = onClick,
    enabled = enabled,
    modifier = modifier.heightIn(min = AuroTheme.spacing.touchTarget),
    shape = RoundedCornerShape(AuroTheme.radii.button),
    colors =
      ButtonDefaults.buttonColors(
        containerColor = AuroTheme.colors.primary,
        contentColor = AuroTheme.colors.primaryText,
        disabledContainerColor = AuroTheme.colors.surfacePressed,
        disabledContentColor = disabledContentColor,
      ),
    contentPadding = contentPadding,
    elevation = ButtonDefaults.buttonElevation(defaultElevation = 0.dp, pressedElevation = 0.dp),
  ) {
    if (loading) {
      CircularProgressIndicator(
        modifier = Modifier.size(18.dp),
        color = AuroTheme.colors.textMuted,
        strokeWidth = 2.dp,
        trackColor = Color.Transparent,
      )
      Spacer(modifier = Modifier.width(8.dp))
    } else if (icon != null) {
      Icon(imageVector = icon, contentDescription = null, modifier = Modifier.size(16.dp))
      Spacer(modifier = Modifier.width(6.dp))
    }
    Text(text = text, style = AuroTheme.type.label)
  }
}

@Composable
internal fun AuroSecondaryButton(
  text: String,
  onClick: () -> Unit,
  modifier: Modifier = Modifier,
  enabled: Boolean = true,
  icon: ImageVector? = null,
) {
  Surface(
    onClick = onClick,
    enabled = enabled,
    modifier = modifier.heightIn(min = AuroTheme.spacing.touchTarget),
    shape = RoundedCornerShape(AuroTheme.radii.button),
    color = if (enabled) AuroTheme.colors.surfaceRaised else AuroTheme.colors.surface,
    contentColor = if (enabled) AuroTheme.colors.text else AuroTheme.colors.textSubtle,
    border = BorderStroke(1.dp, if (enabled) AuroTheme.colors.borderStrong else AuroTheme.colors.border),
  ) {
    Row(
      modifier = Modifier.padding(horizontal = 12.dp, vertical = 6.dp),
      verticalAlignment = Alignment.CenterVertically,
      horizontalArrangement = Arrangement.Center,
    ) {
      if (icon != null) {
        Icon(imageVector = icon, contentDescription = null, modifier = Modifier.size(16.dp))
        Spacer(modifier = Modifier.width(6.dp))
      }
      Text(text = text, style = AuroTheme.type.label)
    }
  }
}

@Composable
internal fun AuroIconButton(
  icon: ImageVector,
  contentDescription: String,
  onClick: () -> Unit,
  modifier: Modifier = Modifier,
  enabled: Boolean = true,
) {
  AuroIconTouchTarget(onClick = onClick, enabled = enabled, modifier = modifier) {
    Box(
      modifier =
        Modifier
          .size(AuroTheme.spacing.iconSlot)
          .background(
            color = if (enabled) AuroTheme.colors.surfaceRaised else AuroTheme.colors.surface,
            shape = CircleShape,
          ).border(width = 1.dp, color = AuroTheme.colors.border, shape = CircleShape),
      contentAlignment = Alignment.Center,
    ) {
      Icon(
        imageVector = icon,
        contentDescription = contentDescription,
        modifier = Modifier.size(AuroTheme.spacing.icon),
        tint = if (enabled) AuroTheme.colors.text else AuroTheme.colors.textSubtle,
      )
    }
  }
}

@Composable
internal fun AuroPlainIconButton(
  icon: ImageVector,
  contentDescription: String,
  onClick: () -> Unit,
  modifier: Modifier = Modifier,
  enabled: Boolean = true,
) {
  AuroIconTouchTarget(onClick = onClick, enabled = enabled, modifier = modifier) {
    Icon(
      imageVector = icon,
      contentDescription = contentDescription,
      modifier = Modifier.size(AuroTheme.spacing.icon),
      tint = if (enabled) AuroTheme.colors.text else AuroTheme.colors.textSubtle,
    )
  }
}

/**
 * Keeps the full touch target while the painted shape stays small: the hit area
 * and ripple fill [AuroSpacing.touchTarget], the content draws at icon scale.
 */
@Composable
private fun AuroIconTouchTarget(
  onClick: () -> Unit,
  enabled: Boolean,
  modifier: Modifier = Modifier,
  content: @Composable () -> Unit,
) {
  Box(
    modifier =
      modifier
        .size(AuroTheme.spacing.touchTarget)
        .clip(CircleShape)
        .clickable(enabled = enabled, role = Role.Button, onClick = onClick),
    contentAlignment = Alignment.Center,
    content = { content() },
  )
}

/** Health and readiness labels flow above their status when both cannot fit beside each other. */
@Composable
internal fun AuroStatusRow(
  title: String,
  value: String,
  healthy: Boolean,
  modifier: Modifier = Modifier,
) {
  FlowRow(
    modifier = modifier.fillMaxWidth().heightIn(min = AuroTheme.spacing.touchTarget).padding(vertical = 6.dp),
    horizontalArrangement = Arrangement.spacedBy(AuroTheme.spacing.xxs, Alignment.End),
    verticalArrangement = Arrangement.spacedBy(AuroTheme.spacing.xxs),
    itemVerticalAlignment = Alignment.CenterVertically,
  ) {
    Text(
      text = title,
      style = AuroTheme.type.body,
      color = AuroTheme.colors.text,
      modifier = Modifier.weight(1f),
    )
    AuroStatusPill(
      text = value,
      status = if (healthy) AuroStatus.Success else AuroStatus.Warning,
    )
  }
}

@Composable
internal fun AuroStatusPill(
  text: String,
  status: AuroStatus,
  modifier: Modifier = Modifier,
) {
  val colors = AuroTheme.colors
  val (accentColor, backgroundColor) = colors.statusColors(status)

  Surface(
    modifier = modifier,
    shape = RoundedCornerShape(AuroTheme.radii.row),
    color = backgroundColor,
    border = BorderStroke(1.dp, if (status == AuroStatus.Neutral) colors.border else accentColor.copy(alpha = 0.35f)),
  ) {
    Row(
      modifier = Modifier.padding(horizontal = 8.dp, vertical = 3.dp),
      verticalAlignment = Alignment.CenterVertically,
      horizontalArrangement = Arrangement.spacedBy(6.dp),
    ) {
      Box(
        modifier =
          Modifier
            .size(5.dp)
            .clip(CircleShape)
            .background(accentColor),
      )
      Text(text = text, style = AuroTheme.type.caption, color = colors.text)
    }
  }
}

@Composable
internal fun AuroPill(
  text: String,
  modifier: Modifier = Modifier,
  selected: Boolean = false,
  onClick: (() -> Unit)? = null,
) {
  val surfaceModifier =
    if (onClick == null) {
      modifier
    } else {
      modifier.selectable(selected = selected, role = Role.Button, onClick = onClick)
    }

  Surface(
    modifier = surfaceModifier,
    shape = RoundedCornerShape(AuroTheme.radii.pill),
    color = if (selected) AuroTheme.colors.accentSoft else AuroTheme.colors.surfaceRaised,
    contentColor = if (selected) AuroTheme.colors.text else AuroTheme.colors.textMuted,
    border = BorderStroke(1.dp, if (selected) AuroTheme.colors.accent.copy(alpha = 0.45f) else AuroTheme.colors.border),
  ) {
    Text(
      text = text,
      modifier = Modifier.padding(horizontal = 10.dp, vertical = 5.dp),
      style = AuroTheme.type.caption,
      maxLines = 1,
      overflow = TextOverflow.Ellipsis,
    )
  }
}

@Composable
internal fun <T> AuroListPanel(
  items: List<T>,
  modifier: Modifier = Modifier,
  contentPadding: PaddingValues = PaddingValues(horizontal = AuroTheme.spacing.xs, vertical = 4.dp),
  dividerColor: Color = AuroTheme.colors.border.copy(alpha = 0.82f),
  row: @Composable (T) -> Unit,
) {
  AuroPanel(modifier = modifier, contentPadding = contentPadding) {
    AuroSeparatedColumn(items = items, dividerColor = dividerColor, row = row)
  }
}

@Composable
internal fun <T> AuroSeparatedColumn(
  items: List<T>,
  modifier: Modifier = Modifier,
  dividerColor: Color = AuroTheme.colors.border.copy(alpha = 0.82f),
  row: @Composable (T) -> Unit,
) {
  Column(modifier = modifier) {
    items.forEachIndexed { index, item ->
      row(item)
      if (index != items.lastIndex) {
        HorizontalDivider(color = dividerColor, thickness = 1.dp)
      }
    }
  }
}

internal fun badgeInitials(
  value: String,
  fallback: String,
): String =
  value
    .split(' ', '-', '_')
    .filter { it.isNotBlank() }
    .take(2)
    .mapNotNull { it.uppercaseFirstGraphemeOrNull() }
    .joinToString("")
    .ifBlank { fallback }

@Composable
internal fun AuroTextBadge(
  text: String,
  modifier: Modifier = Modifier,
) {
  Surface(
    modifier = modifier.size(28.dp),
    shape = CircleShape,
    color = AuroTheme.colors.surfacePressed,
    border = BorderStroke(1.dp, AuroTheme.colors.border),
    contentColor = AuroTheme.colors.text,
  ) {
    Box(contentAlignment = Alignment.Center) {
      Text(text = text, style = AuroTheme.type.label, color = AuroTheme.colors.text, maxLines = 1)
    }
  }
}

@Composable
internal fun AuroIconBadge(
  icon: ImageVector,
  modifier: Modifier = Modifier,
  size: Dp = 28.dp,
  iconSize: Dp = 14.dp,
  color: Color = AuroTheme.colors.surfacePressed,
  borderColor: Color = AuroTheme.colors.border,
) {
  Surface(
    modifier = modifier.size(size),
    shape = CircleShape,
    color = color,
    border = BorderStroke(1.dp, borderColor),
    contentColor = AuroTheme.colors.text,
  ) {
    Box(contentAlignment = Alignment.Center) {
      Icon(imageVector = icon, contentDescription = null, modifier = Modifier.size(iconSize), tint = AuroTheme.colors.text)
    }
  }
}

/** Keeps labels together and flows controls below when their intrinsic widths cannot fit. */
@Composable
internal fun AuroListItem(
  title: String,
  modifier: Modifier = Modifier,
  subtitle: String? = null,
  metadata: String? = null,
  maxLines: Int = Int.MAX_VALUE,
  leading: (@Composable () -> Unit)? = null,
  trailing: (@Composable () -> Unit)? = null,
  onClick: (() -> Unit)? = null,
) {
  val rowModifier =
    if (onClick == null) {
      modifier
    } else {
      modifier.clickable(onClick = onClick)
    }

  FlowRow(
    modifier =
      rowModifier
        .fillMaxWidth()
        .heightIn(min = AuroTheme.spacing.touchTarget)
        .clip(RoundedCornerShape(AuroTheme.radii.row))
        .padding(vertical = 6.dp),
    horizontalArrangement = Arrangement.spacedBy(AuroTheme.spacing.xxs, Alignment.End),
    verticalArrangement = Arrangement.spacedBy(AuroTheme.spacing.xxs),
    itemVerticalAlignment = Alignment.CenterVertically,
  ) {
    Row(
      modifier = Modifier.weight(1f),
      verticalAlignment = Alignment.CenterVertically,
      horizontalArrangement = Arrangement.spacedBy(AuroTheme.spacing.xxs),
    ) {
      leading?.invoke()
      Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
        Text(
          text = title,
          style = AuroTheme.type.body,
          color = AuroTheme.colors.text,
          maxLines = maxLines,
          overflow = TextOverflow.Ellipsis,
        )
        listOfNotNull(subtitle, metadata).forEach { detail ->
          Text(
            text = detail,
            style = AuroTheme.type.caption,
            color = AuroTheme.colors.textMuted,
            maxLines = maxLines,
            overflow = TextOverflow.Ellipsis,
          )
        }
      }
    }
    trailing?.invoke()
  }
}

/** Keeps segmented options on one row unless a caller explicitly opts into wrapping. */
internal fun <T> segmentedControlRows(
  options: List<T>,
  maxOptionsPerRow: Int? = null,
): List<List<T>> {
  if (options.isEmpty()) return emptyList()
  if (maxOptionsPerRow == null || options.size <= maxOptionsPerRow) return listOf(options)
  require(maxOptionsPerRow > 0) { "maxOptionsPerRow must be positive" }

  val rowCount = (options.size + maxOptionsPerRow - 1) / maxOptionsPerRow
  val minimumRowSize = options.size / rowCount
  val largerRowCount = options.size % rowCount
  return List(rowCount) { rowIndex ->
    val startIndex = rowIndex * minimumRowSize + minOf(rowIndex, largerRowCount)
    val rowSize = minimumRowSize + if (rowIndex < largerRowCount) 1 else 0
    options.subList(startIndex, startIndex + rowSize).toList()
  }
}

@Composable
internal fun <T> AuroSegmentedControl(
  options: List<T>,
  selected: T,
  onSelect: (T) -> Unit,
  modifier: Modifier = Modifier,
  enabledOptions: Set<T> = options.toSet(),
  maxOptionsPerRow: Int? = null,
  optionLabel: (T) -> String = { it.toString() },
) {
  val textMeasurer = rememberTextMeasurer()
  val density = LocalDensity.current
  BoxWithConstraints(modifier = modifier) {
    val rowLimit =
      maxOptionsPerRow?.let { limit ->
        val labelWidth = options.maxOfOrNull { textMeasurer.measure(optionLabel(it), AuroTheme.type.caption, softWrap = false).size.width } ?: 0
        // Include the control inset, label padding, and gap before choosing equal-width rows.
        val available = constraints.maxWidth - with(density) { 2.dp.roundToPx() }
        val optionWidth = labelWidth + with(density) { 18.dp.roundToPx() }
        minOf(limit, (available / optionWidth).coerceAtLeast(1))
      }
    Column(
      modifier =
        Modifier
          .selectableGroup()
          .clip(RoundedCornerShape(AuroTheme.radii.control))
          .background(AuroTheme.colors.surface)
          .border(1.dp, AuroTheme.colors.border, RoundedCornerShape(AuroTheme.radii.control))
          .padding(2.dp),
      verticalArrangement = Arrangement.spacedBy(2.dp),
    ) {
      segmentedControlRows(options, rowLimit).forEach { rowOptions ->
        Row(
          modifier = Modifier.fillMaxWidth(),
          horizontalArrangement = Arrangement.spacedBy(2.dp),
        ) {
          rowOptions.forEach { option ->
            val active = option == selected
            val enabled = option in enabledOptions
            Box(
              modifier =
                Modifier
                  .weight(1f)
                  .heightIn(min = AuroTheme.spacing.control)
                  .clip(RoundedCornerShape(AuroTheme.radii.row))
                  .background(if (active) AuroTheme.colors.surfacePressed else Color.Transparent)
                  .selectable(selected = active, enabled = enabled, role = Role.RadioButton) { onSelect(option) }
                  .padding(horizontal = 8.dp, vertical = 6.dp),
              contentAlignment = Alignment.Center,
            ) {
              Text(
                text = optionLabel(option),
                style = AuroTheme.type.caption,
                color =
                  when {
                    active -> AuroTheme.colors.text
                    enabled -> AuroTheme.colors.textMuted
                    else -> AuroTheme.colors.textSubtle
                  },
              )
            }
          }
        }
      }
    }
  }
}

@Composable
internal fun AuroTextField(
  value: String,
  onValueChange: (String) -> Unit,
  placeholder: String,
  modifier: Modifier = Modifier,
  minLines: Int = 1,
  label: String? = null,
  enabled: Boolean = true,
  secret: Boolean = false,
  maxLines: Int = Int.MAX_VALUE,
  keyboardOptions: KeyboardOptions? = null,
) {
  // Compose 1.12's String editor retains its initial password semantics.
  // Recreate it when sensitivity changes; the caller still owns the text.
  key(secret) {
    val fieldModifier =
      if (label == null) modifier else modifier.semantics { contentDescription = label }
    val interactionSource = remember { MutableInteractionSource() }
    val focused by interactionSource.collectIsFocusedAsState()
    BasicTextField(
      value = value,
      onValueChange = onValueChange,
      enabled = enabled,
      interactionSource = interactionSource,
      modifier =
        fieldModifier
          .fillMaxWidth()
          .heightIn(min = AuroTheme.spacing.touchTarget)
          .clip(RoundedCornerShape(AuroTheme.radii.control))
          .background(AuroTheme.colors.surface)
          .border(
            1.dp,
            if (focused) AuroTheme.colors.accent else AuroTheme.colors.border,
            RoundedCornerShape(AuroTheme.radii.control),
          ).padding(horizontal = AuroTheme.spacing.xs, vertical = AuroTheme.spacing.xxs),
      textStyle =
        AuroTheme.type.body.copy(
          color = if (enabled) AuroTheme.colors.text else AuroTheme.colors.textSubtle,
        ),
      cursorBrush = SolidColor(AuroTheme.colors.text),
      keyboardOptions =
        keyboardOptions ?: if (secret) KeyboardOptions(keyboardType = KeyboardType.Password, autoCorrectEnabled = false) else KeyboardOptions.Default,
      visualTransformation = if (secret) PasswordVisualTransformation() else VisualTransformation.None,
      minLines = minLines,
      maxLines = maxLines,
      decorationBox = { innerTextField ->
        Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
          label?.let {
            Text(text = it, style = AuroTheme.type.caption, color = AuroTheme.colors.textMuted)
          }
          Box(modifier = Modifier.fillMaxWidth()) {
            if (value.isEmpty()) {
              Text(text = placeholder, style = AuroTheme.type.body, color = AuroTheme.colors.textSubtle)
            }
            innerTextField()
          }
        }
      },
    )
  }
}

@Composable
internal fun AuroComponentShowcase(modifier: Modifier = Modifier) {
  var selected by rememberSaveable { mutableStateOf("Chat") }
  var prompt by rememberSaveable { mutableStateOf("") }

  AuroScaffold(modifier = modifier) {
    Column(verticalArrangement = Arrangement.spacedBy(AuroTheme.spacing.sm)) {
      Row(
        modifier = Modifier.fillMaxWidth(),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.SpaceBetween,
      ) {
        Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
          Text(text = "Aurotrone", style = AuroTheme.type.display, color = AuroTheme.colors.text)
          Text(text = "Design system prototype", style = AuroTheme.type.body, color = AuroTheme.colors.textMuted)
        }
        AuroStatusPill(text = "Connected", status = AuroStatus.Success)
      }

      AuroSegmentedControl(
        options = listOf("Chat", "Voice", "Threads"),
        selected = selected,
        onSelect = { selected = it },
        modifier = Modifier.fillMaxWidth(),
      )

      Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
        AuroSectionHeader(title = "Threads")
        AuroListItem(
          title = "Testing testing 1 2 3",
          subtitle = "14 messages · Android",
          metadata = "now",
        )
        AuroListItem(
          title = "Provider setup",
          subtitle = "Aurotrone gateway",
          metadata = "8m",
        )
      }

      AuroTextField(value = prompt, onValueChange = { prompt = it }, placeholder = "Ask Aurotrone anything", minLines = 3)

      Row(horizontalArrangement = Arrangement.spacedBy(AuroTheme.spacing.xxs)) {
        AuroPrimaryButton(text = "Start Chat", onClick = {}, modifier = Modifier.weight(1f))
        AuroSecondaryButton(text = "Voice", onClick = {}, modifier = Modifier.weight(1f))
      }

      Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        AuroPill(text = "Realtime", selected = true)
        AuroPill(text = "Dictation")
        AuroPill(text = "Screen")
      }

      AuroEmptyState(
        title = "Nothing needs your attention",
        body = "Aurotrone will surface approvals, failed jobs, and channel issues here.",
      )
    }
  }
}
