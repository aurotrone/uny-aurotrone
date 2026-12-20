import Foundation

// Stable identifier used for both the macOS LaunchAgent label and Nix-managed defaults suite.
// nix-aurotrone writes app defaults into this suite to survive app bundle identifier churn.
let launchdLabel = "ai.aurotrone.mac"
var gatewayLaunchdLabel: String {
    AppProfile.current.gatewayLaunchAgentLabel
}

let nodeLaunchdLabel = "ai.aurotrone.node"
let onboardingVersionKey = "aurotrone.onboardingVersion"
let onboardingSeenKey = "aurotrone.onboardingSeen"
/// Fingerprint of the config file's `gateway` section at the moment the user chose "Set up later".
/// While it matches the file, the app has no primary Gateway; any other writer's edit retires it.
let primaryGatewayDeferredFingerprintKey = "aurotrone.primaryGatewayDeferredFingerprint"
let onboardingSystemAgentPendingKey = "aurotrone.onboardingSystemAgentPending"
// Pre-rename releases persisted pending activations under the Crestodian key.
let onboardingSystemAgentPendingRetiredKey = "aurotrone.onboardingCrestodianPending"
let currentOnboardingVersion = 8
let pauseDefaultsKey = "aurotrone.pauseEnabled"
let iconAnimationsEnabledKey = "aurotrone.iconAnimationsEnabled"
let swabbleEnabledKey = "aurotrone.swabbleEnabled"
let swabbleTriggersKey = "aurotrone.swabbleTriggers"
let voiceWakeTriggerChimeKey = "aurotrone.voiceWakeTriggerChime"
let voiceWakeSendChimeKey = "aurotrone.voiceWakeSendChime"
let showDockIconKey = "aurotrone.showDockIcon"
let nativeExperienceEnabledKey = "aurotrone.nativeExperienceEnabled"
let appIconStyleKey = "aurotrone.appIconStyle"
let defaultVoiceWakeTriggers = ["aurotrone"]
let voiceWakeMaxWords = 32
let voiceWakeMaxWordLength = 64
let voiceWakeMicKey = "aurotrone.voiceWakeMicID"
let voiceWakeMicNameKey = "aurotrone.voiceWakeMicName"
let voiceWakeLocaleKey = "aurotrone.voiceWakeLocaleID"
let voiceWakeAdditionalLocalesKey = "aurotrone.voiceWakeAdditionalLocaleIDs"
let voicePushToTalkEnabledKey = "aurotrone.voicePushToTalkEnabled"
let voiceWakeTriggersTalkModeKey = "aurotrone.voiceWakeTriggersTalkMode"
let talkEnabledKey = "aurotrone.talkEnabled"
let talkRealtimeRelayEnabledKey = "aurotrone.talkRealtimeRelayEnabled"
let talkPhaseSoundsEnabledKey = "aurotrone.talkPhaseSoundsEnabled"
let talkShiftToStopEnabledKey = "aurotrone.talkShiftToStopEnabled"
let iconOverrideKey = "aurotrone.iconOverride"
let connectionModeKey = "aurotrone.connectionMode"
let hostsLocalGatewayWithRemotePrimaryKey = "aurotrone.localGateway.hostWithRemotePrimary"
let remoteTargetKey = "aurotrone.remoteTarget"
let remoteIdentityKey = "aurotrone.remoteIdentity"
let remoteProjectRootKey = "aurotrone.remoteProjectRoot"
let remoteCliPathKey = "aurotrone.remoteCliPath"
let canvasEnabledKey = "aurotrone.canvasEnabled"
let quickChatEnabledKey = "aurotrone.quickChatEnabled"
let cameraEnabledKey = "aurotrone.cameraEnabled"
let desktopSharingEnabledKey = "aurotrone.desktopSharingEnabled"
let computerControlEnabledKey = "aurotrone.computerControlEnabled"
let computerControlProviderKey = "aurotrone.computerControlProvider"
let cookieSyncEnabledKey = "aurotrone.cookieSyncEnabled"
let cookieSyncIntoProfileKey = "aurotrone.cookieSyncIntoProfile"
let cookieSyncDomainsKey = "aurotrone.cookieSyncDomains"

func isTalkRealtimeRelayEnabled(defaults: UserDefaults = AppDefaults.standard) -> Bool {
    defaults.object(forKey: talkRealtimeRelayEnabledKey) as? Bool ?? false
}

func isComputerControlEnabled(
    defaults: UserDefaults = AppDefaults.standard,
    launchPlan: AppLaunchRuntimePlan = .current) -> Bool
{
    // object(forKey:) preserves an explicit false; bool(forKey:) would conflate it with an unset default.
    let storedValue = defaults.object(forKey: computerControlEnabledKey) as? Bool ?? true
    return launchPlan.resolveComputerControlEnabled(storedValue)
}

let activeComputerPresenceEnabledKey = "aurotrone.activeComputerPresenceEnabled"
let locationModeKey = "aurotrone.locationMode"
let locationPreciseKey = "aurotrone.locationPreciseEnabled"
let peekabooBridgeEnabledKey = "aurotrone.peekabooBridgeEnabled"
let deepLinkKeyKey = "aurotrone.deepLinkKey"
let cliInstallPromptedVersionKey = "aurotrone.cliInstallPromptedVersion"
let cliInstallPolicyKey = "aurotrone.cliInstallPolicy"
let cliManagedRestartPendingKey = "aurotrone.cliManagedRestartPending"
let postAppUpdateReceiptKey = "aurotrone.postAppUpdateReceipt"
let lastLaunchedAppVersionKey = "aurotrone.lastLaunchedAppVersion"
let cliValidatedExecutableKey = "aurotrone.cliValidatedExecutable"
let cliValidatedVersionKey = "aurotrone.cliValidatedVersion"
let macNodeIdentityProfileKey = "aurotrone.macNodeIdentityProfile"
let heartbeatsEnabledKey = "aurotrone.heartbeatsEnabled"
let debugPaneEnabledKey = "aurotrone.debugPaneEnabled"
let debugFileLogEnabledKey = "aurotrone.debug.fileLogEnabled"
let appLogLevelKey = "aurotrone.debug.appLogLevel"

let nativeConversationForcedKey = "aurotrone.chat.useNativeConversation"
