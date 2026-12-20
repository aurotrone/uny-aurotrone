package ai.aurotrone.app.ui

import ai.aurotrone.app.NodeRuntime
import ai.aurotrone.app.R
import ai.aurotrone.app.gateway.formatGatewayAuthority
import ai.aurotrone.app.gateway.normalizeGatewayTlsFingerprintInput
import ai.aurotrone.app.i18n.nativeString
import ai.aurotrone.app.ui.design.AuroTheme
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp

@Composable
internal fun GatewayTrustDialog(
  prompt: NodeRuntime.GatewayTrustPrompt,
  confirmLabel: String,
  cancelLabel: String,
  onAccept: (String?) -> Unit,
  onUseSystemTrust: () -> Unit,
  onDecline: () -> Unit,
) {
  val manualEntry = prompt.fingerprintSha256 == null
  var manualFingerprint by
    rememberSaveable(prompt.endpoint.stableId, prompt.probeFailure) {
      mutableStateOf("")
    }
  val normalizedManualFingerprint = normalizeGatewayTlsFingerprintInput(manualFingerprint)
  val message =
    when {
      manualEntry -> {
        nativeString(
          "The gateway certificate could not be read automatically. Paste the SHA-256 fingerprint obtained on the gateway host.",
        )
      }

      prompt.systemTrustLost -> {
        val fingerprint = prompt.fingerprintSha256.orEmpty()
        nativeString(
          "This saved Gateway now presents a certificate this device does not trust. The connection may be intercepted. Continue only after verifying the new fingerprint on the Gateway host.\n\nNew SHA-256:\n$fingerprint",
        )
      }

      prompt.previousFingerprintSha256.isNullOrBlank() -> {
        stringResource(R.string.gateway_trust_first_seen, prompt.fingerprintSha256)
      }

      else -> {
        stringResource(
          R.string.gateway_trust_changed,
          prompt.previousFingerprintSha256,
          prompt.fingerprintSha256,
        )
      }
    }

  FoldAwarePrompt(
    onDismissRequest = onDecline,
    containerColor = AuroTheme.colors.surfaceRaised,
    title = stringResource(R.string.trust_this_gateway),
    text = {
      Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Text(
          text =
            formatGatewayAuthority(prompt.endpoint.host, prompt.endpoint.port) +
              prompt.endpoint.contextPath,
          style = AuroTheme.type.body,
          color = AuroTheme.colors.text,
        )
        Text(message, style = AuroTheme.type.body, color = AuroTheme.colors.textMuted)
        if (prompt.systemTrustAvailable) {
          Text(
            nativeString("This gateway now presents a certificate trusted by this device."),
            style = AuroTheme.type.body,
            color = AuroTheme.colors.textMuted,
          )
        }
        if (manualEntry) {
          OutlinedTextField(
            value = manualFingerprint,
            onValueChange = { manualFingerprint = it },
            modifier = Modifier.fillMaxWidth(),
            label = { Text(nativeString("SHA-256 fingerprint")) },
            singleLine = true,
          )
        }
      }
    },
    actions = {
      if (prompt.systemTrustAvailable) {
        TextButton(onClick = onUseSystemTrust) {
          Text(nativeString("Use system trust"))
        }
      }
      TextButton(onClick = onDecline) {
        Text(cancelLabel)
      }
      TextButton(
        onClick = { onAccept(if (manualEntry) normalizedManualFingerprint else null) },
        enabled = !manualEntry || normalizedManualFingerprint != null,
      ) {
        Text(confirmLabel)
      }
    },
  )
}
