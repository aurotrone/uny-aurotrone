import type { TranslationMap } from "../lib/types.ts";
import { en } from "./en.ts";

const enAurotroneIdDialogs = {
  aurotroneId: {
    enrollmentEmpty:
      "No device is waiting for approval. Once the new device shows a code, refresh to check again.",
    enrollmentScope: "Owner access",
    enrollmentMemberScope: "Member access · {account}",
    enrollmentMemberCompare:
      "Check the account and compare the code with the new device before approving.",
    enrollmentCompare: "Only approve a device you’re setting up. Never share this code.",
    enrollmentConfirm: "Both devices show the same code.",
    enrollmentApprove: "Approve device",
    enrollmentDeny: "Deny device",
    enrollmentDenied: "Device request denied.",
    enrollmentApproved: "Device approved. Continue on the new device.",
    enrollmentReadError: "Couldn’t check for a device. Refresh to try again.",
    enrollmentApprovalError: "Couldn’t confirm approval. Check the new device before trying again.",
    resetLoading: "Checking remote access…",
    resetImpact:
      "All Aurotrone ID devices, including yours, will lose access. Memberships, recovery kits, invites, pending approvals, nodes and Aurotrone ID sessions will no longer be valid.",
    resetWork:
      "Scheduled work that relies on those permissions will stop. Your auro keeps its address, data and local access.",
    resetMembers: "Members",
    resetOwnerDevices: "Owner devices",
    resetMemberDevices: "Member devices",
    resetNodes: "Nodes",
    resetInvites: "Open invites",
    resetApprovals: "Pending approvals",
    resetSuspended: "Schedules stopped",
    resetRetained: "Schedules kept",
    resetUnknown: "unknown",
    resetConfirm: "I understand that everyone will need to set up remote access again.",
    resetStart: "Start reset",
    resetCancel: "Cancel reset",
    resetWaiting: "Waiting for the owner",
    resetInstructions:
      "On another device, sign in with the owner’s Aurotrone ID. Scan the QR code or open this address, enter the code and save the new recovery kit there. Then approve the reset.",
    resetQr: "Open the approval page on another device",
    resetCopyUrl: "Copy address",
    resetExpires: "Code expires at {time}",
    resetKeys: "Preparing the reset for approval…",
    resetPlanned: "Approve the reset on the other device.",
    resetApproved: "Reset approved. Waiting for the Gateway…",
    resetApplying: "Applying the reset…",
    resetPending: "Reset complete locally, publication pending",
    resetClosed:
      "Remote access stays closed until publication is confirmed. You can close this window and check back later.",
    resetDone: "Remote access reset",
    resetEnroll:
      "Set up a device again with your new recovery kit. Then invite members and approve devices and nodes again.",
    automationRecreate: "Recreate this automation",
    automationsRetryVerification: "Retry automation verification",
    automationUnverified: "Couldn’t verify this automation. Retry to check it again.",
    automationAdminRequired:
      "Sign in with the original profile and administrator access to restore this automation.",
    automationsRestoreEligible: "Restore eligible automations",
    automationWasOn: "Previously on",
    automationWasOff: "Previously off",
    automationsRestore: "Turn all back on",
    automationsConfirm: "Restore your automations?",
    automationsExplain:
      "Only automations that were on before the reset will run again. Those that were off will stay off.",
    automationsResult: "Turned on: {enabled}. Kept off: {disabled}. Skipped: {skipped}.",
    automationsSkipped: {
      changed: "Changed since you reviewed it. Review it again.",
      running: "Still running. Try again when it finishes.",
      unavailable: "No longer available to you.",
      "approval-required": "Needs separate approval.",
    },
    automationsLoadError: "Couldn’t check which automations the reset paused.",
    automationsRestoreError:
      "Couldn’t confirm the result. Review the remaining automations before trying again.",
    resetExpired: "The reset request expired.",
    resetCancelled: "The reset was cancelled.",
    resetFailed: "The reset failed.",
    resetError: "Couldn’t confirm the reset status. Check again before starting another reset.",
    resetNew: "Review another reset",
    resetCheck: "Check status",
    approvalWaiting: "Waiting for the other device’s verification number…",
    approvalCompare:
      "Compare the verification number on both screens. Approve only a device you are setting up, and only if the numbers match. Never read the number to anyone.",
    approvalRunsTools:
      "{device} will also be able to run tools for {auro}: {surface}. Its own permissions still apply.",
    approvalNoTools: "no commands yet",
    approveNewDeviceFor: "Approve a new device for {auro}",
    yourAuro: "your auro",
    runsTools: "Runs tools",
    revokeNode: "Its node goes too: {device} stops running tools for your auro.",
    approvalDeny: "They do not match",
    approvalMemberRequest: "They are asking to add a browser to their access.",
    approvalMemberApprove: "Approve browser",
    approvalMemberDeny: "Deny request",
    approvalMemberCompare:
      "Approve only if {member} reads you the code over a channel you trust. If you were not expecting this, deny.",
    approvalDenyUnconfirmed:
      "Could not confirm that the request was denied. Check its status before trying again.",
    approvalMemberUncertain:
      "Couldn’t confirm access for the requested browser. Check {member}’s devices in Access. If that browser is listed, use Remove device before the member starts a new request.",
    approvalMemberDevices: "Member devices in Access",
    approvalMemberCode: "Enter the code the member reads to you",
    approvalReportedLocation: "Location reported by Aurotrone ID: {location}",
    approvalApprove: "The numbers match",
    approvalEmpty:
      "No new devices are waiting for approval. Start “Approve from another device” on the new device.",
    approvalRequiresKey: "Use your recovery kit or another approved owner device",
    yourDevicesBody: "Browsers and Macs that can manage this auro as you.",
    deviceLocal: "On this computer",
    deviceRemote: "Remote access",
    approvedByKit: "Approved with the recovery kit",
    approvedByDevice: "Approved by {device}",
    approvedByRemoved: "Approved by a device that was removed",
    revoke: "Remove access",
    revokeConfirm: "Remove access for {device}",
    revokeOne:
      "{device} disconnects now. To use it again, approve it from another device or use your recovery kit.",
    revokeCascade:
      "{device} loses access now, and so do the devices it approved: {devices}. To restore access, approve them from another device or use your recovery kit.",
    recoveryKitLine:
      "Keep your recovery kit safe. You need it if you lose access to all your devices.",
    signedInLinkCode: "Signed in as {account}.",
    welcomeTitle: "Welcome to {name}.",
    welcomeTitlePlain: "Welcome.",
    welcomeInvitedBy: "{inviter} invited you.",
    welcomeAccount: "You are signed in as {account}.",
    welcomeAskName: "What should people here call you?",
    welcomeName: "Your name",
    welcomeSkip: "Skip for now",
    welcomeNameFailed:
      "Aurotrone couldn’t confirm that it saved your name. Select Continue to try again, or choose Skip for now.",
    welcomeAskPhoto: "Nice to meet you, {name}. Want to add a photo?",
    welcomePhoto: "Upload photo",
    welcomePhotoSkip: "Not now",
    welcomePhotoFailed:
      "Aurotrone couldn’t confirm that it saved your photo. Choose Upload photo to try again, or select Not now.",
    welcomePhotoInvalid:
      "Aurotrone couldn’t prepare that photo. Choose a different PNG, JPEG, or WebP image.",
    welcomePhotoSourceTooLarge: "Choose an image that is 10 MB or smaller.",
    welcomePhotoTooLarge: "That image is still too large after resizing. Choose a simpler image.",
    welcomeDone: "People here see you as {name}. You can change this in Profile.",
    dialogTitle: "Turn on remote access",
    dialogDescription: "Open this auro from your other devices.",
    enrollmentCode: "Link code",
    enrollmentCodeHint: "Paste the code from the Add a auro page.",
    getLinkCode: "Get a link code",
    auroName: "Auro name",
    auroNameHint:
      "Use lowercase letters, numbers, and single hyphens. Start with a letter and end with a letter or number.",
    nameAvailable: "Available: https://{host}",
    nameTaken: "https://{host} is taken. Choose another name.",
    continue: "Continue",
    ownerKeyTitle: "Protect your access",
    kitTitle: "Save your recovery kit",
    kitBody:
      "Save this kit somewhere safe. You need it to recover this auro if you lose your devices. It appears only once.",
    kitOwnerFingerprint: "Recovery kit ID",
    kitAuro: "First auro",
    kitCreated: "Created",
    kitWarning:
      "Anyone with this kit can control the auros it protects. Never share it or read it to anyone.",
    downloadKit: "Download as text file",
    printKit: "Print or save as PDF",
    kitAccount: "Account",
    kitAccountFallback: "Aurotrone recovery kit · {name}",
    kitRecoveryCode: "Recovery code",
    kitShowCode: "Show",
    kitHideCode: "Hide",
    kitPasswordManagerHint: "Your password manager can save this kit.",
    kitOtherPasswordManagers: "Other ways to save your kit are below.",
    kitOnePasswordNotes:
      "Auro address: {url}\nRecovery kit ID: {id}\nTo restore access, choose Set up this browser on the Auros site, then use your recovery kit. Paste the saved password as the recovery code.",
    kitActionUnavailable:
      "Couldn’t save the recovery kit that way. Choose another option, such as Download as text file.",
    kitSaved: "I've saved my recovery kit somewhere safe",
    thisBrowser: "This browser",
    linkingTitle: "Turning on remote access for {name}",
    step_sign: "Securing {name}",
    step_pin: "Setting up your access",
    step_reserve: "Setting up {host}",
    step_relay: "Connecting {name}",
    stepRelayOffline:
      "Aurotrone hasn’t confirmed that remote access is connected. This dialog will keep checking while it’s open.",
    stepProfileNotLinked: "Your Aurotrone ID isn't linked to your profile yet.",
    stepProfileLinkSteps:
      "Your Aurotrone ID isn’t linked to your profile. Automatic linking requires a verified Aurotrone ID email that matches your current sign-in. Ask a Auro owner to open Remote access in an approved browser. Under Invite someone, have them enter your Aurotrone ID email and select your profile under Existing person on this auro. Have them set Role to your current role and choose Create invite link. If prompted, have them choose Confirm administrator invite. Ask the owner to send you the invite link privately. Open the link and sign in with this Aurotrone ID. Ask the Auro owner to choose Approve under People.",
    profileLinkSignIn:
      "Aurotrone can’t use your previous sign-in to link this profile. Choose Link your profile to sign in again.",
    linkProfile: "Link your profile",
    doneBody: "Your auro address is https://{host}. Keep your recovery kit safe.",
    publicationPending: "Setup is still in progress.",
    doneNeedsLinkCode:
      "A link code is needed to finish setup. Ask the person who manages this auro to complete registration.",
    done: "Done",
    setupRetrying: "This auro will keep trying to finish remote access setup.",
    publicationStopped:
      "Aurotrone couldn’t publish this Auro’s address. Check the remote access settings on the computer running Aurotrone.",
    securityDetails: "Security details",
    moveKeysBody:
      "This computer gets new keys for {host}. Signed-in devices, people, nodes and invites stay. Connected devices disconnect for a moment and reconnect by themselves.",
    moveKeysKit: "Recovery code",
    moveKeysKitHint: "The code from your recovery kit. It stays in this browser.",
    moveKeysCheck: "Check",
    moveKeysConfirm: "Confirm the new keys",
    moveKeysRoot: "Owner key",
    moveKeysRootMatches: "matches your recovery kit",
    moveKeysEndpoint: "Endpoint key",
    moveKeysGateway: "Gateway key",
    moveKeysBinding: "Binding",
    moveKeysMove: "Move to new keys",
    moveKeysWrongKit:
      "This recovery kit is for another auro (owner key {fp}). Use the kit made for {host}.",
    moveKeysUnverifiable:
      "The keys Aurotrone ID lists for this auro don't match your recovery kit, so nothing was signed. Ask Aurotrone ID support for help.",
    moveKeysUnavailable:
      "Aurotrone couldn’t verify the keys for this Auro. Select Check to try again.",
    moveKeysBadKit:
      "Aurotrone couldn’t read that recovery code. Paste the full code from your recovery kit and select Check.",
    moveKeysDone: "This auro now uses new keys.",
    moveKeysFollowUpFailed:
      "Aurotrone couldn’t restart remote access with the new keys. Run {command} on the computer running Aurotrone. Don’t move to new keys again.",
    unlinkTitle: "Unlink {host} from Aurotrone ID?",
    unlinkLoading: "Checking who has access…",
    unlinkLosesAccess:
      "{people} and {devices} lose access now. Every member is removed; linking again starts with no one.",
    unlinkPeopleOne: "1 person",
    unlinkPeopleMany: "{count} people",
    unlinkDevicesOne: "1 device",
    unlinkDevicesMany: "{count} devices",
    unlinkAddressStops: "https://{host} stops working at once.",
    unlinkNameRetired:
      "The name “{name}” can never be used again, by any account, including yours.",
    unlinkLocalStays:
      "Conversations and everything else on this computer stay. You can link it again later as a new auro.",
    unlinkConfirm: "Unlink",
    unlinkDone: "{host} is unlinked from Aurotrone ID.",
    unlinkLocalOnly: "Aurotrone ID never registered this auro, so it had no address to retire.",
    unlinkPending:
      "Aurotrone ID hasn’t confirmed the unlink. This computer retries automatically while Aurotrone ID is enabled.",
    unlinkRefused:
      "Aurotrone ID refused to retire the address. It may still be listed, but this computer no longer accepts connections through it.",
    unlinkFollowUpFailed:
      "The auro is unlinked. Restart the Gateway to finish closing remote sessions.",
    regenExpiry: "End this device's owner access after (days)",
    regenExpiryHint: "Leave empty for no expiry.",
    deviceSignInTitle: "Sign in with Aurotrone ID",
    deviceSignInBody: "Open Aurotrone ID, sign in, and confirm this code:",
    deviceSignInOpen: "Open Aurotrone ID",
    deviceSignInWaiting: "Waiting for you to confirm…",
  },
} satisfies TranslationMap;

export const registerAurotroneIdDialogsEnglish = Object.assign(
  () => Object.assign(en.aurotroneId, enAurotroneIdDialogs.aurotroneId),
  { catalog: enAurotroneIdDialogs },
);
