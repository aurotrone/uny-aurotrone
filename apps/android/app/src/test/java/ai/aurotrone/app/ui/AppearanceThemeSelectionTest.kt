package ai.aurotrone.app.ui

import ai.aurotrone.app.AppearanceThemeFamily
import ai.aurotrone.app.MainViewModel
import ai.aurotrone.app.NodeApp
import ai.aurotrone.app.SecurePrefs
import ai.aurotrone.app.ui.design.AuroDesignTheme
import android.content.Context
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assert
import androidx.compose.ui.test.assertIsNotSelected
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModelStore
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import java.util.UUID

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "w1000dp-h1000dp-mdpi")
class AppearanceThemeSelectionTest {
  @get:Rule
  val composeRule = createComposeRule()

  @Test
  fun themeCardsExposeExclusiveSelectionAndFollowSavedPreference() {
    val app = RuntimeEnvironment.getApplication() as NodeApp
    val storage =
      app.getSharedPreferences("theme-selection-${UUID.randomUUID()}", Context.MODE_PRIVATE)
    val prefs = SecurePrefs(app, storage)
    prefs.setAppearanceThemeFamily(AppearanceThemeFamily.Auro)
    val viewModel = MainViewModel(app, prefs, SavedStateHandle())
    val models = ViewModelStore()
    models.put("appearance", viewModel)
    try {
      composeRule.setContent {
        AuroDesignTheme {
          SettingsDetailScreen(viewModel, SettingsRoute.Appearance, onBack = {})
        }
      }
      val auro = composeRule.onNode(hasText("Auro") and hasClickAction())
      val tide = composeRule.onNode(hasText("Tide") and hasClickAction())
      val radio = SemanticsMatcher.expectValue(SemanticsProperties.Role, Role.RadioButton)
      val noDecorativeLabel = SemanticsMatcher.keyNotDefined(SemanticsProperties.ContentDescription)

      auro.performScrollTo()
      auro.assertIsSelected()
      auro.assert(radio)
      auro.assert(noDecorativeLabel)
      tide.performScrollTo()
      tide.assertIsNotSelected()
      tide.assert(radio)
      tide.performClick()
      composeRule.waitForIdle()
      assertEquals(AppearanceThemeFamily.Tide, prefs.appearanceThemeFamily.value)
      tide.assertIsSelected().assert(noDecorativeLabel)
      auro.performScrollTo().assertIsNotSelected().performClick()
      composeRule.waitForIdle()
      assertEquals(AppearanceThemeFamily.Auro, prefs.appearanceThemeFamily.value)
      auro.assertIsSelected().assert(noDecorativeLabel)
      tide.assertIsNotSelected()
    } finally {
      models.clear()
    }
  }
}
