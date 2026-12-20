package ai.aurotrone.app.ui.design

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.dp

/**
 * Standard inset panel for grouped Android app content.
 *
 * Structure comes from a hairline border on a flat surface, not from shadow. Nested
 * panels would otherwise stack elevation and turn a dense screen into a card pile.
 */
@Composable
internal fun AuroPanel(
  modifier: Modifier = Modifier,
  contentPadding: PaddingValues = PaddingValues(horizontal = 12.dp, vertical = 10.dp),
  verticalArrangement: Arrangement.Vertical = Arrangement.Top,
  color: Color = AuroTheme.colors.surface,
  content: @Composable () -> Unit,
) {
  Surface(
    modifier = modifier.fillMaxWidth(),
    shape = RoundedCornerShape(AuroTheme.radii.panel),
    color = color,
    contentColor = AuroTheme.colors.text,
    border = BorderStroke(1.dp, AuroTheme.colors.border),
  ) {
    Column(modifier = Modifier.padding(contentPadding), verticalArrangement = verticalArrangement) {
      content()
    }
  }
}

@Composable
internal fun AuroEmptyState(
  title: String,
  body: String,
  modifier: Modifier = Modifier,
  action: (@Composable () -> Unit)? = null,
) {
  AuroPanel(modifier = modifier) {
    Column(
      modifier = Modifier.fillMaxWidth().padding(vertical = 10.dp),
      horizontalAlignment = Alignment.CenterHorizontally,
      verticalArrangement = Arrangement.spacedBy(6.dp),
    ) {
      Text(text = title, style = AuroTheme.type.section, color = AuroTheme.colors.text)
      Text(text = body, style = AuroTheme.type.body, color = AuroTheme.colors.textMuted)
      action?.invoke()
    }
  }
}

@Composable
internal fun AuroLoadingState(
  title: String,
  modifier: Modifier = Modifier,
) {
  AuroPanel(modifier = modifier) {
    Column(
      modifier = Modifier.fillMaxWidth().padding(vertical = 12.dp),
      horizontalAlignment = Alignment.CenterHorizontally,
      verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
      CircularProgressIndicator(color = AuroTheme.colors.primary, strokeWidth = 2.dp)
      Text(text = title, style = AuroTheme.type.body, color = AuroTheme.colors.textMuted)
    }
  }
}
