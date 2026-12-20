package ai.aurotrone.app.ui

import ai.aurotrone.app.GatewayAuroHubSkillSearchState
import ai.aurotrone.app.MainViewModel
import ai.aurotrone.app.NodeApp
import ai.aurotrone.app.NodeRuntime
import ai.aurotrone.app.NodeRuntimeGatewayTestFixture
import ai.aurotrone.app.NodeRuntimeMode
import ai.aurotrone.app.SecurePrefs
import ai.aurotrone.app.bindNodeRuntimeTestFixture
import ai.aurotrone.app.closeNodeRuntimeTestFixture
import ai.aurotrone.app.gateway.ErrorShape
import ai.aurotrone.app.gateway.GatewayRequestRejected
import ai.aurotrone.app.ui.design.AuroDesignTheme
import android.content.Context
import androidx.compose.runtime.mutableStateOf
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.assertIsOff
import androidx.compose.ui.test.assertIsOn
import androidx.compose.ui.test.isToggleable
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModelStore
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import java.util.UUID
import java.util.concurrent.ConcurrentLinkedQueue
import java.util.concurrent.atomic.AtomicBoolean

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class SkillsSettingsScreenTest {
  @get:Rule
  val composeRule = createComposeRule()

  @Test
  fun auditDetailsRemainReadableForSuccessAndRejection() {
    val app = RuntimeEnvironment.getApplication() as NodeApp
    val originalRuntime = app.peekRuntime()
    val prefs = SecurePrefs(app, app.getSharedPreferences("skills-settings-${UUID.randomUUID()}", Context.MODE_PRIVATE))
    val runtimeField = NodeApp::class.java.getDeclaredField("runtimeInstance").apply { isAccessible = true }
    val viewModels = ViewModelStore()
    val runtime = NodeRuntime(app, prefs, NodeRuntimeMode.ScreenshotFixture)
    try {
      runtimeField.set(app, runtime)
      val viewModel = MainViewModel(app, prefs, SavedStateHandle()).also { viewModels.put("skills", it) }

      @Suppress("UNCHECKED_CAST")
      val state =
        NodeRuntime::class.java
          .getDeclaredField("_auroHubSkillSearchState")
          .apply { isAccessible = true }
          .get(runtime) as MutableStateFlow<GatewayAuroHubSkillSearchState>

      viewModel.refreshSkills()
      composeRule.setContent {
        AuroDesignTheme { SkillsSettingsScreen(viewModel = viewModel, onBack = {}) }
      }
      composeRule.onNodeWithText("Browse").performClick()

      for (isError in listOf(false, true)) {
        val message = if (isError) "Blocked by AuroHub." else "Installed @alice/alpha."
        composeRule.runOnIdle {
          state.value =
            GatewayAuroHubSkillSearchState(
              errorText = "$message\n\nAuroHub audit details.".takeIf { isError },
              messageText = "$message\n\nAuroHub audit details.".takeUnless { isError },
            )
        }

        composeRule.onNodeWithText(message).performScrollTo().assertIsDisplayed()
        composeRule.onNodeWithText("AuroHub audit details.").assertDoesNotExist()
        composeRule.onNodeWithText("Review").performScrollTo().performClick()
        composeRule.onNodeWithText("AuroHub audit details.").performScrollTo().assertIsDisplayed()
        composeRule.onNodeWithText("Acknowledge Gateway warning and install").assertDoesNotExist()
        composeRule.onNodeWithText("Dismiss").performScrollTo().performClick()
        composeRule.onNodeWithText(message).assertDoesNotExist()
      }
    } finally {
      try {
        viewModels.clear()
      } finally {
        try {
          closeNodeRuntimeTestFixture(runtime)
        } finally {
          runtimeField.set(app, originalRuntime)
        }
      }
    }
  }

  @Test
  fun enableFailureIsVisibleInDetailAndSuccessfulRetryClearsIt() {
    assertDetailMutationFailure(initiallyEnabled = false)
  }

  @Test
  fun disableFailureIsVisibleInDetailAndSuccessfulRetryClearsIt() {
    assertDetailMutationFailure(initiallyEnabled = true)
  }

  private fun assertDetailMutationFailure(initiallyEnabled: Boolean) {
    val app = RuntimeEnvironment.getApplication() as NodeApp
    val originalRuntime = app.peekRuntime()
    val prefs = SecurePrefs(app, app.getSharedPreferences("skill-detail-${UUID.randomUUID()}", Context.MODE_PRIVATE))
    val viewModels = ViewModelStore()
    val runtime = NodeRuntime(app, prefs, NodeRuntimeMode.Live)
    val gateway = NodeRuntimeGatewayTestFixture(runtime)
    val mounted = mutableStateOf(true)
    val enabled = AtomicBoolean(initiallyEnabled)
    val updates = ConcurrentLinkedQueue<JsonObject>()
    val rejectFirstUpdate = CompletableDeferred<Unit>()
    val errorText = if (initiallyEnabled) "Could not disable skill." else "Could not enable skill."
    try {
      bindNodeRuntimeTestFixture(app, runtime)
      gateway.respond = { wire ->
        when (wire.method) {
          "skills.status" -> {
            """{"skills":[{"skillKey":"fixture-skill","name":"Fixture skill","source":"aurotrone-managed","disabled":${!enabled.get()},"eligible":true}]}"""
          }

          "skills.update" -> {
            val request = wire.params
            updates.add(request)
            if (updates.size == 1) {
              rejectFirstUpdate.await()
              throw GatewayRequestRejected(ErrorShape("INVALID_REQUEST", "Synthetic rejected skill update"))
            }
            enabled.set(
              request
                .getValue("enabled")
                .jsonPrimitive.boolean,
            )
            "{}"
          }

          else -> {
            null
          }
        }
      }
      runBlocking { gateway.connect(methods = setOf("agents.list", "skills.status", "skills.update")) }
      val viewModel = MainViewModel(app, prefs, SavedStateHandle()).also { viewModels.put("skills", it) }
      viewModel.refreshSkills()
      composeRule.setContent {
        if (mounted.value) {
          AuroDesignTheme { SkillsSettingsScreen(viewModel = viewModel, onBack = {}) }
        }
      }
      composeRule.waitUntil {
        runtime.skillsState.value.summary
          ?.size == 1 && runtime.operatorAdminScopeAvailable.value
      }
      composeRule.onNodeWithText("Fixture skill").performScrollTo().performClick()
      val toggle = composeRule.onNode(isToggleable())
      toggle.performScrollTo().assertIsEnabled()
      if (initiallyEnabled) toggle.assertIsOn() else toggle.assertIsOff()
      composeRule.onNodeWithText(errorText).assertDoesNotExist()
      toggle.performClick()
      composeRule.waitUntil { updates.size == 1 && "fixture-skill" in runtime.skillMutationKeys.value }
      toggle.assertIsNotEnabled()
      composeRule.onNodeWithText(errorText).assertDoesNotExist()
      rejectFirstUpdate.complete(Unit)
      composeRule.waitUntil { runtime.skillsState.value.errorText != null && runtime.skillMutationKeys.value.isEmpty() }

      // Stay on the real detail screen: the list already renders this runtime-owned error.
      composeRule.onNodeWithText(errorText).performScrollTo().assertIsDisplayed()
      toggle.performScrollTo().assertIsEnabled()
      if (initiallyEnabled) toggle.assertIsOn() else toggle.assertIsOff()
      toggle.performClick()
      composeRule.waitUntil {
        updates.size == 2 &&
          runtime.skillMutationKeys.value.isEmpty() &&
          runtime.skillsState.value.summary
            ?.singleOrNull()
            ?.disabled == initiallyEnabled
      }
      composeRule.onNodeWithText(errorText).assertDoesNotExist()
      if (initiallyEnabled) toggle.assertIsOff() else toggle.assertIsOn()
      val expected = Json.parseToJsonElement("""{"skillKey":"fixture-skill","enabled":${!initiallyEnabled}}""")
      assertEquals(listOf(expected, expected), updates.toList())
    } finally {
      rejectFirstUpdate.cancel()
      try {
        composeRule.runOnIdle { mounted.value = false }
        viewModels.clear()
      } finally {
        try {
          runBlocking { gateway.close() }
        } finally {
          bindNodeRuntimeTestFixture(app, originalRuntime)
        }
      }
    }
  }

  @Test
  fun missingItemCopyHandlesZeroOneAndMany() {
    assertEquals("No missing items", skillMissingItemsText(0))
    assertEquals("1 missing item", skillMissingItemsText(1))
    assertEquals("2 missing items", skillMissingItemsText(2))
  }

  @Test
  fun missingSetupCopyUsesExplicitSingularAndPluralForms() {
    assertEquals(
      "This skill needs 1 setup item. Android shows what is installed; setup/config changes stay on desktop or CLI.",
      skillMissingConfigurationText(1),
    )
    assertEquals(
      "This skill needs 2 setup items. Android shows what is installed; setup/config changes stay on desktop or CLI.",
      skillMissingConfigurationText(2),
    )
  }
}
