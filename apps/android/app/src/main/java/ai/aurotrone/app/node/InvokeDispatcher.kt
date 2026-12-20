package ai.aurotrone.app.node

import ai.aurotrone.app.gateway.InvokeResult
import ai.aurotrone.app.protocol.AurotroneCalendarCommand
import ai.aurotrone.app.protocol.AurotroneCallLogCommand
import ai.aurotrone.app.protocol.AurotroneCameraCommand
import ai.aurotrone.app.protocol.AurotroneCapability
import ai.aurotrone.app.protocol.AurotroneContactsCommand
import ai.aurotrone.app.protocol.AurotroneDeviceCommand
import ai.aurotrone.app.protocol.AurotroneLocationCommand
import ai.aurotrone.app.protocol.AurotroneMobileUiCommand
import ai.aurotrone.app.protocol.AurotroneMotionCommand
import ai.aurotrone.app.protocol.AurotroneNotificationsCommand
import ai.aurotrone.app.protocol.AurotronePhotosCommand
import ai.aurotrone.app.protocol.AurotroneSmsCommand
import ai.aurotrone.app.protocol.AurotroneSystemCommand
import ai.aurotrone.app.protocol.AurotroneTalkCommand

/** Owns Android command bindings and their live advertised/invoke availability. */
class InvokeDispatcher(
  cameraHandler: CameraHandler,
  locationHandler: LocationHandler,
  deviceHandler: DeviceHandler,
  notificationsHandler: NotificationsHandler,
  systemHandler: SystemHandler,
  talkHandler: TalkHandler,
  photosHandler: PhotosHandler,
  contactsHandler: ContactsHandler,
  calendarHandler: CalendarHandler,
  motionHandler: MotionHandler,
  smsHandler: SmsHandler,
  debugHandler: DebugHandler,
  callLogHandler: CallLogHandler,
  mobileUiHandler: MobileUiHandler,
  private val isForeground: () -> Boolean,
  cameraEnabled: () -> Boolean,
  locationEnabled: () -> Boolean,
  sendSmsAvailable: () -> Boolean,
  private val readSmsAvailable: () -> Boolean,
  smsSearchPossible: () -> Boolean,
  callLogAvailable: () -> Boolean,
  photosAvailable: () -> Boolean,
  installedAppsSharingEnabled: () -> Boolean,
  debugBuild: () -> Boolean,
  motionActivityAvailable: () -> Boolean,
  motionPedometerAvailable: () -> Boolean,
  mobileUiAvailable: () -> Boolean,
  private val voiceWakeAvailable: () -> Boolean,
) {
  private class CommandGate(
    val isAvailable: () -> Boolean,
    val unavailable: InvokeResult,
    val isAdvertised: () -> Boolean = isAvailable,
  )

  private class Command(
    val name: String,
    val invoke: suspend (String?) -> InvokeResult,
    val gate: CommandGate? = null,
    val requiresForeground: Boolean = false,
  )

  private val cameraGate =
    CommandGate(cameraEnabled, nodeInvokeError("CAMERA_DISABLED", "enable Camera in Settings"))
  private val locationGate =
    CommandGate(locationEnabled, nodeInvokeError("LOCATION_DISABLED", "enable Location in Settings"))
  private val motionActivityGate =
    CommandGate(motionActivityAvailable, nodeInvokeError("MOTION_UNAVAILABLE", "accelerometer not available"))
  private val motionPedometerGate =
    CommandGate(motionPedometerAvailable, nodeInvokeError("PEDOMETER_UNAVAILABLE", "step counter not available"))
  private val smsUnavailable = nodeInvokeError("SMS_UNAVAILABLE", "SMS not available on this device")
  private val smsSendGate = CommandGate(sendSmsAvailable, smsUnavailable)
  private val smsSearchGate =
    CommandGate(
      isAvailable = { readSmsAvailable() || smsSearchPossible() },
      unavailable = smsUnavailable,
      // Search is advertised before READ_SMS is granted so its handler can request permission.
      isAdvertised = smsSearchPossible,
    )
  private val callLogGate =
    CommandGate(callLogAvailable, nodeInvokeError("CALL_LOG_UNAVAILABLE", "call log not available on this build"))
  private val photosGate =
    CommandGate(photosAvailable, nodeInvokeError("PHOTOS_UNAVAILABLE", "photos not available on this build"))
  private val installedAppsGate =
    CommandGate(installedAppsSharingEnabled, nodeInvokeError("INSTALLED_APPS_SHARING_DISABLED", "enable Installed Apps in Settings"))
  private val debugGate =
    CommandGate(debugBuild, nodeInvokeError("INVALID_REQUEST", "unknown command"))
  private val mobileUiGate =
    CommandGate(mobileUiAvailable, nodeInvokeError("MOBILE_UI_UNAVAILABLE", "accessibility service is not connected"))

  // Keep protocol ordering stable. The same entries advertise and dispatch each bound handler.
  private val commands =
    listOf(
      Command(AurotroneSystemCommand.Notify.rawValue, systemHandler::handleSystemNotify),
      Command(AurotroneTalkCommand.PttStart.rawValue, talkHandler::handlePttStart),
      Command(AurotroneTalkCommand.PttStop.rawValue, talkHandler::handlePttStop),
      Command(AurotroneTalkCommand.PttCancel.rawValue, talkHandler::handlePttCancel),
      Command(AurotroneTalkCommand.PttOnce.rawValue, talkHandler::handlePttOnce, requiresForeground = true),
      Command(AurotroneCameraCommand.List.rawValue, cameraHandler::handleList, cameraGate, requiresForeground = true),
      Command(AurotroneCameraCommand.Snap.rawValue, cameraHandler::handleSnap, cameraGate, requiresForeground = true),
      Command(AurotroneCameraCommand.Clip.rawValue, cameraHandler::handleClip, cameraGate, requiresForeground = true),
      Command(AurotroneLocationCommand.Get.rawValue, locationHandler::handleLocationGet, locationGate),
      Command(AurotroneDeviceCommand.Status.rawValue, deviceHandler::handleDeviceStatus),
      Command(AurotroneDeviceCommand.Info.rawValue, deviceHandler::handleDeviceInfo),
      Command(AurotroneDeviceCommand.Permissions.rawValue, deviceHandler::handleDevicePermissions),
      Command(AurotroneDeviceCommand.Health.rawValue, deviceHandler::handleDeviceHealth),
      Command(AurotroneDeviceCommand.Apps.rawValue, deviceHandler::handleDeviceApps, installedAppsGate),
      Command(AurotroneNotificationsCommand.List.rawValue, notificationsHandler::handleNotificationsList),
      Command(AurotroneNotificationsCommand.Actions.rawValue, notificationsHandler::handleNotificationsActions),
      Command(AurotronePhotosCommand.Latest.rawValue, photosHandler::handlePhotosLatest, photosGate),
      Command(AurotroneContactsCommand.Search.rawValue, contactsHandler::handleContactsSearch),
      Command(AurotroneContactsCommand.Add.rawValue, contactsHandler::handleContactsAdd),
      Command(AurotroneCalendarCommand.Events.rawValue, calendarHandler::handleCalendarEvents),
      Command(AurotroneCalendarCommand.Add.rawValue, calendarHandler::handleCalendarAdd),
      Command(AurotroneMotionCommand.Activity.rawValue, motionHandler::handleMotionActivity, motionActivityGate),
      Command(AurotroneMotionCommand.Pedometer.rawValue, motionHandler::handleMotionPedometer, motionPedometerGate),
      Command(AurotroneSmsCommand.Send.rawValue, smsHandler::handleSmsSend, smsSendGate),
      Command(AurotroneSmsCommand.Search.rawValue, smsHandler::handleSmsSearch, smsSearchGate),
      Command(AurotroneCallLogCommand.Search.rawValue, callLogHandler::handleCallLogSearch, callLogGate),
      Command(AurotroneMobileUiCommand.Observe.rawValue, mobileUiHandler::handleObserve, mobileUiGate),
      Command(AurotroneMobileUiCommand.Act.rawValue, mobileUiHandler::handleAct, mobileUiGate),
      Command("debug.logs", { debugHandler.handleLogs() }, debugGate),
      Command("debug.ed25519", { debugHandler.handleEd25519() }, debugGate),
    )
  private val commandsByName = commands.associateBy(Command::name)

  suspend fun handleInvoke(
    command: String,
    paramsJson: String?,
  ): InvokeResult {
    val binding = commandsByName[command] ?: return nodeInvokeError("INVALID_REQUEST", "unknown command")
    if (binding.requiresForeground && !isForeground()) {
      return nodeInvokeError("NODE_BACKGROUND_UNAVAILABLE", "command requires foreground")
    }
    val gate = binding.gate
    if (gate != null && !gate.isAvailable()) return gate.unavailable
    return binding.invoke(paramsJson)
  }

  fun buildInvokeCommands(): List<String> = commands.filter { it.gate?.isAdvertised?.invoke() != false }.map(Command::name)

  fun buildCapabilities(): List<String> =
    buildList {
      add(AurotroneCapability.Device.rawValue)
      add(AurotroneCapability.Notifications.rawValue)
      add(AurotroneCapability.System.rawValue)
      if (cameraGate.isAvailable()) add(AurotroneCapability.Camera.rawValue)
      // A promptable search alone does not advertise the SMS capability.
      if (smsSendGate.isAvailable() || readSmsAvailable()) add(AurotroneCapability.Sms.rawValue)
      add(AurotroneCapability.Talk.rawValue)
      if (locationGate.isAvailable()) add(AurotroneCapability.Location.rawValue)
      if (photosGate.isAvailable()) add(AurotroneCapability.Photos.rawValue)
      add(AurotroneCapability.Contacts.rawValue)
      add(AurotroneCapability.Calendar.rawValue)
      if (motionActivityGate.isAvailable() || motionPedometerGate.isAvailable()) add(AurotroneCapability.Motion.rawValue)
      if (callLogGate.isAvailable()) add(AurotroneCapability.CallLog.rawValue)
      if (voiceWakeAvailable()) add(AurotroneCapability.VoiceWake.rawValue)
      if (mobileUiGate.isAvailable()) add(AurotroneCapability.MobileUI.rawValue)
    }
}

/** Talk-mode command adapter implemented by the voice subsystem. */
interface TalkHandler {
  /** Starts a push-to-talk capture session and keeps it open until stop or cancel. */
  suspend fun handlePttStart(paramsJson: String?): InvokeResult

  /** Finishes the active push-to-talk capture and submits recognized speech. */
  suspend fun handlePttStop(paramsJson: String?): InvokeResult

  /** Aborts the active push-to-talk capture without submitting speech. */
  suspend fun handlePttCancel(paramsJson: String?): InvokeResult

  /** Runs a bounded one-shot push-to-talk capture. */
  suspend fun handlePttOnce(paramsJson: String?): InvokeResult
}
