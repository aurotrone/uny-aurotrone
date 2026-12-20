package ai.aurotrone.app.ui

import ai.aurotrone.app.MainViewModel
import ai.aurotrone.app.MainViewModel.GatewayAdditionRequest
import ai.aurotrone.app.gateway.GatewayEndpoint
import ai.aurotrone.app.gateway.GatewayProxySaveResult
import ai.aurotrone.app.gateway.formatGatewayAuthority
import ai.aurotrone.app.hasPermission
import ai.aurotrone.app.i18n.nativeString
import ai.aurotrone.app.ui.design.AuroPrimaryButton
import ai.aurotrone.app.ui.design.AuroSecondaryButton
import ai.aurotrone.app.ui.design.AuroTextField
import ai.aurotrone.app.ui.design.AuroTheme
import android.Manifest
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import com.google.mlkit.vision.common.InputImage
import java.util.concurrent.atomic.AtomicBoolean

private sealed interface GatewayAdditionStep {
  data object Scan : GatewayAdditionStep

  data class ScanError(
    val message: String,
  ) : GatewayAdditionStep

  data class Code(
    val error: String? = null,
  ) : GatewayAdditionStep

  data class Manual(
    val error: String? = null,
  ) : GatewayAdditionStep

  class ReadingImage : GatewayAdditionStep

  class Review(
    val config: GatewayConnectConfig,
    val previous: GatewayAdditionStep,
  ) : GatewayAdditionStep
}

/** Heap-only input lives above the existing shell; nothing is applied until Connect is admitted. */
@Composable
internal fun GatewayAdditionDialog(
  viewModel: MainViewModel,
  request: GatewayAdditionRequest,
) {
  val context = LocalContext.current
  val active = remember(request) { AtomicBoolean(true) }
  var step by remember(request) { mutableStateOf<GatewayAdditionStep>(GatewayAdditionStep.Scan) }
  var setupCode by remember(request) { mutableStateOf("") }
  var address by remember(request) { mutableStateOf("") }
  var token by remember(request) { mutableStateOf("") }
  var password by remember(request) { mutableStateOf("") }
  var cameraAllowed by remember {
    mutableStateOf(context.hasPermission(Manifest.permission.CAMERA))
  }
  val scanner = remember(request) { createSetupBarcodeScanner() }
  val handoff by viewModel.gatewayConnectionHandoff.collectAsState()
  val proxySaveFailure by request.proxySaveFailure.collectAsState()
  val savingProxy = handoff.pending && proxySaveFailure == null
  val gateways by viewModel.pairedGateways.collectAsState()

  fun isCurrent() = active.get() && viewModel.gatewayAdditionRequest.value === request

  fun cancel() {
    if (!savingProxy) viewModel.dismissGatewayAddition(request)
  }

  fun back() {
    if (savingProxy) return
    step =
      when (val current = step) {
        is GatewayAdditionStep.Review -> {
          current.previous
        }

        GatewayAdditionStep.Scan, is GatewayAdditionStep.ScanError -> {
          cancel()
          return
        }

        else -> {
          GatewayAdditionStep.Scan
        }
      }
  }
  DisposableEffect(request, scanner) {
    onDispose {
      active.set(false)
      scanner.close()
      setupCode = ""
      token = ""
      password = ""
      step = GatewayAdditionStep.Scan
    }
  }
  val permission =
    rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
      if (isCurrent()) cameraAllowed = granted
    }

  fun stageCode(
    decoded: GatewayScannedSetupCodeResult,
    previous: GatewayAdditionStep,
  ) {
    if (!isCurrent()) return
    val config =
      decoded.setupCode?.let { code ->
        resolveGatewayConnectConfig(true, code, "", "", false, "", "", "")
      }
    step =
      if (config != null) {
        GatewayAdditionStep.Review(config, previous)
      } else {
        val source = if (previous is GatewayAdditionStep.Code) GatewayEndpointInputSource.SETUP_CODE else GatewayEndpointInputSource.QR_SCAN
        val message = gatewayEndpointValidationMessage(decoded.error ?: GatewayEndpointValidationError.INVALID_URL, source)
        if (previous is GatewayAdditionStep.Code) GatewayAdditionStep.Code(message) else GatewayAdditionStep.ScanError(message)
      }
  }
  val gallery =
    rememberLauncherForActivityResult(ActivityResultContracts.GetContent()) { uri ->
      val reading = step as? GatewayAdditionStep.ReadingImage ?: return@rememberLauncherForActivityResult
      if (!isCurrent()) return@rememberLauncherForActivityResult
      if (uri == null) {
        step = GatewayAdditionStep.Scan
        return@rememberLauncherForActivityResult
      }
      val image =
        try {
          InputImage.fromFilePath(context, uri)
        } catch (_: Exception) {
          step = GatewayAdditionStep.ScanError(nativeString("Could not read the selected image."))
          return@rememberLauncherForActivityResult
        }
      scanner
        .process(image)
        .addOnSuccessListener { barcodes ->
          if (!isCurrent() || step !== reading) return@addOnSuccessListener
          val scanned = resolveScannedSetupCodeResult(barcodes.asSequence().map { it.rawValue })
          if (scanned == null) {
            step = GatewayAdditionStep.ScanError(nativeString("No QR code found in the selected image."))
          } else {
            stageCode(scanned, GatewayAdditionStep.Scan)
          }
        }.addOnFailureListener {
          if (isCurrent() && step === reading) step = GatewayAdditionStep.ScanError(nativeString("Could not read the QR code from this image."))
        }
    }

  fun stageManual() {
    if (!isCurrent()) return
    if (manualTokenLooksLikeSetupCode(token)) {
      step = GatewayAdditionStep.Manual(nativeString("Use Enter setup code to paste a setup code."))
      return
    }
    val config = resolveGatewayConnectConfig(false, "", address, "", true, "", token, password)
    step =
      if (config != null) {
        GatewayAdditionStep.Review(config, GatewayAdditionStep.Manual())
      } else {
        val error = composeGatewayManualUrl(address, "", true)?.let(::parseGatewayEndpointResult)?.error ?: GatewayEndpointValidationError.INVALID_URL
        GatewayAdditionStep.Manual(gatewayEndpointValidationMessage(error, GatewayEndpointInputSource.MANUAL))
      }
  }
  FoldAwareDialog(onDismissRequest = ::back, title = nativeString("Add Gateway")) {
    Surface(
      modifier = Modifier.fillMaxWidth().testTag("gateway-addition"),
      shape = RoundedCornerShape(AuroTheme.radii.sheet),
      color = AuroTheme.colors.surface,
      contentColor = AuroTheme.colors.text,
    ) {
      Column(
        modifier = Modifier.heightIn(max = 680.dp).verticalScroll(rememberScrollState()).padding(20.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
      ) {
        Row(verticalAlignment = Alignment.CenterVertically) {
          IconButton(onClick = ::back, enabled = !savingProxy) { Icon(Icons.AutoMirrored.Filled.ArrowBack, nativeString("Back")) }
          Text(nativeString("Add Gateway"), style = AuroTheme.type.title)
        }
        when (val current = step) {
          GatewayAdditionStep.Scan, is GatewayAdditionStep.ScanError -> {
            (current as? GatewayAdditionStep.ScanError)?.let { Text(it.message, color = AuroTheme.colors.warning) }
            SetupQrScanner(
              scannerActive = current == GatewayAdditionStep.Scan,
              cameraPermissionGranted = cameraAllowed,
              scanner = scanner,
              onClick = { step = GatewayAdditionStep.Scan },
              onClose = ::cancel,
              onRequestCameraPermission = { permission.launch(Manifest.permission.CAMERA) },
              onCodeScanned = { raw -> if (step == GatewayAdditionStep.Scan) stageCode(resolveScannedSetupCodeResult(raw), GatewayAdditionStep.Scan) },
              onCameraError = { if (isCurrent() && step == GatewayAdditionStep.Scan) step = GatewayAdditionStep.ScanError(nativeString("Could not start the camera.")) },
            )
            AuroSecondaryButton(text = nativeString("Enter setup code"), onClick = { step = GatewayAdditionStep.Code() }, modifier = Modifier.fillMaxWidth())
            AuroSecondaryButton(text = nativeString("Choose from gallery"), onClick = {
              step = GatewayAdditionStep.ReadingImage()
              gallery.launch("image/*")
            }, modifier = Modifier.fillMaxWidth())
            TextButton(onClick = { step = GatewayAdditionStep.Manual() }) { Text(nativeString("Set up manually")) }
          }

          is GatewayAdditionStep.ReadingImage -> {
            CircularProgressIndicator()
            Text(nativeString("Reading QR code…"))
          }

          is GatewayAdditionStep.Code -> {
            AuroTextField(
              value = setupCode,
              onValueChange = {
                setupCode = it
                step = GatewayAdditionStep.Code()
              },
              placeholder = "",
              label = nativeString("Setup code"),
              secret = true,
              modifier = Modifier.testTag("gateway-add-code"),
            )
            current.error?.let { Text(it, color = AuroTheme.colors.warning) }
            AuroPrimaryButton(text = nativeString("Continue"), onClick = { stageCode(resolveScannedSetupCodeResult(setupCode), GatewayAdditionStep.Code()) }, modifier = Modifier.fillMaxWidth())
          }

          is GatewayAdditionStep.Manual -> {
            AuroTextField(
              value = address,
              onValueChange = {
                address = it
                step = GatewayAdditionStep.Manual()
              },
              placeholder = "",
              label = nativeString("Gateway URL"),
              modifier = Modifier.testTag("gateway-add-address"),
            )
            AuroTextField(
              value = token,
              onValueChange = {
                token = it
                step = GatewayAdditionStep.Manual()
              },
              placeholder = "",
              label = nativeString("Token (optional)"),
              secret = true,
            )
            AuroTextField(
              value = password,
              onValueChange = {
                password = it
                step = GatewayAdditionStep.Manual()
              },
              placeholder = "",
              label = nativeString("Password (optional)"),
              secret = true,
            )
            current.error?.let { Text(it, color = AuroTheme.colors.warning) }
            AuroPrimaryButton(text = nativeString("Continue"), onClick = ::stageManual, modifier = Modifier.fillMaxWidth())
          }

          is GatewayAdditionStep.Review -> {
            val config = current.config
            val endpoint = GatewayEndpoint.manual(config.host, config.port, config.tls, config.contextPath)
            var proxyAction by remember(config) { mutableStateOf<GatewayProxyAuthAction>(GatewayProxyAuthAction.Keep) }
            GatewayProxyAuthentication(endpoint, viewModel.gatewayProxyPrincipal(endpoint.stableId), proxyAction, { proxyAction = it }, viewModel.hasGatewayProxyCredentials(endpoint.stableId), enabled = !handoff.pending)
            Text(nativeString("Connect to this gateway?"), style = AuroTheme.type.section)
            Text((if (config.tls) "wss://" else "ws://") + formatGatewayAuthority(config.host, config.port) + config.contextPath, modifier = Modifier.testTag("gateway-add-preview"))
            Text(nativeString("Your current connection stays unchanged until you choose Connect."), style = AuroTheme.type.body)
            if (gateways.any { it.stableId == endpoint.stableId }) {
              Text(nativeString("Already saved. Your saved connection settings will be used."), style = AuroTheme.type.caption)
            }
            proxySaveFailure?.let { failure ->
              Text(
                if (failure == GatewayProxySaveResult.ACCOUNT_LOCKED) gatewayProxyAccountLockedMessage() else nativeString("Could not save proxy login. Try again."),
                color = AuroTheme.colors.warning,
                modifier = Modifier.testTag("gateway-add-proxy-error"),
              )
            }
            AuroPrimaryButton(
              text = if (proxySaveFailure == null) nativeString("Connect") else nativeString("Retry connection"),
              enabled = !handoff.pending,
              onClick = { if (isCurrent()) viewModel.saveGatewayConfigAndConnect(GatewayConnectPlan(config, GatewaySavedAuthAction.REPLACE_SETUP, proxyAction), request) },
              modifier = Modifier.fillMaxWidth().testTag("gateway-add-connect"),
            )
          }
        }
        TextButton(onClick = ::cancel, enabled = !savingProxy, modifier = Modifier.fillMaxWidth()) { Text(nativeString("Cancel")) }
      }
    }
  }
}
