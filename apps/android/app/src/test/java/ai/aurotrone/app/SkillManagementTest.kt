package ai.aurotrone.app

import ai.aurotrone.app.gateway.ErrorShape
import ai.aurotrone.app.gateway.GatewayErrorDetails
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class SkillManagementTest {
  private val json = Json { ignoreUnknownKeys = true }

  @Test
  fun installedStatusPreservesFallbacksCountsAndPrimitiveFlags() {
    assertTrue(parseSkillSummaries(null).isEmpty())
    val skills =
      parseSkillSummaries(
        json
          .parseToJsonElement(
            """
            [null, false, {}, {"name":" "}, {
              "name":" Fixture skill ","skillKey":" ","source":" ",
              "disabled":" true ","eligible":true,"blockedByAllowlist":"TRUE",
              "blockedByAgentFilter":"true","bundled":1,
              "missing":{"bins":["tool",null],"env":{},"config":[false],"os":[]},
              "install":[null,{}],
              "aurohub":{"valid":" true ","slug":" registry-skill ","ownerHandle":" publisher ",
                "installedVersion":" 1.2.3 ","requestedReference":" skills-sh:example/skill "}
            }, {"name":42}]
            """.trimIndent(),
          ).jsonArray,
      )

    assertEquals(listOf("Fixture skill", "42"), skills.map { it.name })
    val skill = skills.first()
    assertEquals("Fixture skill", skill.skillKey)
    assertEquals("unknown", skill.source)
    assertTrue(skill.disabled)
    assertTrue(skill.eligible)
    assertFalse(skill.blockedByAllowlist)
    assertTrue(skill.blockedByAgentFilter)
    assertFalse(skill.bundled)
    assertEquals(3, skill.missingCount)
    assertEquals(2, skill.installCount)
    assertTrue(isAuroHubSkillInstalled(skills, "@publisher/registry-skill", "1.2.3"))
    assertTrue(isAuroHubSkillInstalledByReference(skills, "skills-sh:example/skill"))
  }

  @Test
  fun searchResultsKeepOnlyIdentifiedSkills() {
    val results =
      parseAuroHubSearchResults(
        """{"results":[{"slug":" alpha ","installRef":"@alice/alpha","displayName":"Alpha","summary":"Useful","version":"1.2.3"},{"slug":"missing-name"},{"displayName":"Missing slug"}]}""",
        json,
      )

    assertEquals(
      listOf(
        GatewayAuroHubSkillSummary(
          slug = "alpha",
          installRef = "@alice/alpha",
          installOnly = null,
          trustState = null,
          displayName = "Alpha",
          summary = "Useful",
          version = "1.2.3",
        ),
      ),
      results,
    )
  }

  @Test
  fun sameSlugResultsKeepSeparatePublisherReferences() {
    val results =
      parseAuroHubSearchResults(
        """{"results":[{"slug":"email","installRef":"@alice/email","displayName":"Email"},{"slug":"email","installRef":"@bob/email","displayName":"Email"},{"slug":"orphan","displayName":"Orphan"}]}""",
        json,
      )

    assertEquals(listOf("@alice/email", "@bob/email", "orphan"), results.map { it.reference })
  }

  @Test
  fun installOnlyResultsKeepTheirSourceAndExposeNoDetailAction() {
    val results =
      parseAuroHubSearchResults(
        """{"results":[{"slug":"pdf","installRef":"skills-sh:openai/skills/pdf","installOnly":true,"trustState":"not-scanned-by-aurohub","displayName":"Pdf"},{"slug":"pdf","installRef":"@awspace/pdf","displayName":"Pdf"}]}""",
        json,
      )

    val external = results.first()
    val native = results.last()
    // Rewriting the external reference to @openai/pdf would install a different skill.
    assertEquals("skills-sh:openai/skills/pdf", external.reference)
    assertFalse(external.canReadDetails)
    assertTrue(external.isUnscannedSource)
    assertTrue(native.canReadDetails)

    // Android installs this exact reference directly; it never creates a release review.
    assertEquals("skills-sh:openai/skills/pdf", external.reference)
  }

  @Test
  fun resultsWithoutTheInstallOnlyFlagKeepTheReviewFlow() {
    // A Gateway released before the flag existed omits it from every row.
    val results =
      parseAuroHubSearchResults(
        """{"results":[{"slug":"email","installRef":"@alice/email","displayName":"Email"}]}""",
        json,
      )

    // Treating omission as install-only would bypass the reviewed-version step those Gateways
    // still expect.
    assertTrue(results.first().canReadDetails)
    assertFalse(results.first().isUnscannedSource)
  }

  @Test
  fun installOnlyReadbackMatchesTheRecordedReference() {
    val installed =
      listOf(
        GatewaySkillSummary(
          skillKey = "pdf",
          name = "pdf",
          description = null,
          source = "aurohub",
          emoji = null,
          disabled = false,
          eligible = true,
          blockedByAllowlist = false,
          blockedByAgentFilter = false,
          bundled = false,
          missingCount = 0,
          installCount = 0,
          auroHubSlug = "pdf",
          auroHubValid = true,
          auroHubRequestedReference = "skills-sh:openai/skills/pdf",
        ),
      )

    // The canonical slug is "pdf", so matching by the sent reference is the only readback that
    // identifies this install without colliding with a registry skill of the same slug.
    assertTrue(isAuroHubSkillInstalledByReference(installed, "skills-sh:openai/skills/pdf"))
    assertTrue(
      isAuroHubSkillInstalled(
        installed,
        GatewayAuroHubSkillSummary(
          slug = "pdf",
          installRef = "skills-sh:openai/skills/pdf",
          installOnly = true,
          trustState = "not-scanned-by-aurohub",
          displayName = "Pdf",
          summary = null,
          version = null,
        ),
      ),
    )
    assertFalse(isAuroHubSkillInstalledByReference(installed, "skills-sh:other/skills/pdf"))
  }

  @Test
  fun detailBindsExactVersionAndPublisherIdentity() {
    val review =
      parseAuroHubInstallReview(
        """{"skill":{"displayName":"Alpha Skill","summary":"Reviewed metadata"},"latestVersion":{"version":"2.0.0"},"owner":{"displayName":"Alice","handle":"alice"}}""",
        GatewayAuroHubSkillSummary("alpha", null, null, null, "Alpha", null, null),
        json,
      )

    assertEquals(
      GatewayAuroHubInstallReview(
        slug = "@alice/alpha",
        displayName = "Alpha Skill",
        summary = "Reviewed metadata",
        version = "2.0.0",
        author = "Alice",
      ),
      review,
    )
  }

  @Test
  fun detailVersionWinsWhenSearchResultIsStale() {
    val review =
      parseAuroHubInstallReview(
        """{"skill":{"displayName":"Alpha"},"latestVersion":{"version":"2.0.0"},"owner":{"handle":"alice"}}""",
        GatewayAuroHubSkillSummary("alpha", null, null, null, "Alpha", null, "1.9.0"),
        json,
      )

    assertEquals("2.0.0", review?.version)
  }

  @Test
  fun detailFailsClosedWithoutAnInstallableVersion() {
    val review =
      parseAuroHubInstallReview(
        """{"skill":{"displayName":"Alpha"},"owner":{"handle":"alice"}}""",
        GatewayAuroHubSkillSummary("alpha", null, null, null, "Alpha", null, null),
        json,
      )

    assertNull(review)
  }

  @Test
  fun installParamsKeepRegistryAndTrustPolicyOnGateway() {
    for ((reference, version) in listOf("@alice/alpha" to " 1.2.3 ", "skills-sh:openai/skills/pdf" to null)) {
      val params = json.parseToJsonElement(auroHubInstallParams(reference, version)).jsonObject
      val expectedKeys = setOf("source", "slug", "timeoutMs") + if (version == null) emptySet() else setOf("version")

      assertEquals(expectedKeys, params.keys)
      assertEquals("aurohub", params.getValue("source").jsonPrimitive.content)
      assertEquals(reference, params.getValue("slug").jsonPrimitive.content)
      assertEquals(version?.trim(), params["version"]?.jsonPrimitive?.content)
      assertEquals(120_000, params.getValue("timeoutMs").jsonPrimitive.int)
    }
  }

  @Test
  fun rejectionKeepsGatewayMessageAndWarning() {
    for (message in listOf("review required", "download blocked", "security verification unavailable")) {
      val rejection =
        auroHubInstallRejection(
          ErrorShape(
            code = "UNAVAILABLE",
            message = message,
            details =
              GatewayErrorDetails(
                code = null,
                canRetryWithDeviceToken = false,
                recommendedNextStep = null,
                aurohubWarning = "  AuroHub audit details.\n ",
              ),
          ),
        )

      assertEquals(message, rejection.message)
      assertEquals("AuroHub audit details.", rejection.warning)
      assertEquals("$message\n\nAuroHub audit details.", formatAuroHubInstallMessage(rejection.message, rejection.warning))
    }
  }

  @Test
  fun rejectionFallsBackForBlankMessagesAndOmitsEmptyWarnings() {
    for (warning in listOf(null, "", " \n ")) {
      val rejection =
        auroHubInstallRejection(
          ErrorShape(
            code = "UNAVAILABLE",
            message = " \n ",
            details =
              warning?.let {
                GatewayErrorDetails(
                  code = null,
                  canRetryWithDeviceToken = false,
                  recommendedNextStep = null,
                  aurohubWarning = it,
                )
              },
          ),
        )

      assertEquals("The Gateway rejected this AuroHub install.", rejection.message)
      assertNull(rejection.warning)
      assertEquals(rejection.message, formatAuroHubInstallMessage(rejection.message, rejection.warning))
    }
  }

  @Test
  fun unknownInstallReadbackUsesAuroHubProvenanceSlug() {
    val skill =
      GatewaySkillSummary(
        skillKey = "custom-frontmatter-key",
        name = "Custom display name",
        description = null,
        source = "aurotrone-managed",
        emoji = null,
        disabled = false,
        eligible = true,
        blockedByAllowlist = false,
        blockedByAgentFilter = false,
        bundled = false,
        missingCount = 0,
        installCount = 0,
        auroHubSlug = "registry-slug",
        auroHubValid = true,
        auroHubOwnerHandle = "registry-owner",
        auroHubInstalledVersion = "1.2.3",
      )

    assertTrue(isAuroHubSkillInstalled(listOf(skill), "registry-slug", "1.2.3"))
    assertTrue(isAuroHubSkillInstalled(listOf(skill), "registry-slug"))
    assertTrue(isAuroHubSkillInstalled(listOf(skill), "@registry-owner/registry-slug", "1.2.3"))
    assertFalse(isAuroHubSkillInstalled(listOf(skill), "@other-owner/registry-slug", "1.2.3"))
    assertFalse(isAuroHubSkillInstalled(listOf(skill), "registry-slug", "1.2.4"))
    assertFalse(isAuroHubSkillInstalled(listOf(skill.copy(auroHubValid = false)), "registry-slug", "1.2.3"))
    assertFalse(isAuroHubSkillInstalled(listOf(skill), "custom-frontmatter-key", "1.2.3"))
  }

  @Test
  fun ownerQualifiedInstallStaysActiveForBrowseSlug() {
    assertTrue(isAuroHubSkillOperationActive(setOf("@registry-owner/registry-slug"), "registry-slug"))
    assertTrue(
      isAuroHubSkillOperationActive(
        setOf("@registry-owner/registry-slug"),
        "@registry-owner/registry-slug",
      ),
    )
    assertFalse(
      isAuroHubSkillOperationActive(
        setOf("@other-owner/registry-slug"),
        "@registry-owner/registry-slug",
      ),
    )
  }

  @Test
  fun auroHubManagementRequiresEveryAdvertisedMethod() {
    assertTrue(supportsAuroHubSkillManagement(AUROHUB_SKILL_GATEWAY_METHODS))
    assertFalse(supportsAuroHubSkillManagement(AUROHUB_SKILL_GATEWAY_METHODS - "skills.detail"))
  }
}
