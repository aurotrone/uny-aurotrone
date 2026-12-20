import type { TranslationMap } from "../lib/types.ts";
import { en } from "./en.ts";

const enAurotroneId = {
  aurotroneId: {
    errorApprovalSignIn: "Sign in with Aurotrone ID to approve another browser.",
    errorApprovalBrowser:
      "This browser cannot approve another browser. Use a different approved owner browser or your recovery kit.",
    errorApprovalTab:
      "Another tab is handling access requests. Use that tab, or close it and try again here.",
    errorApprovalExpired:
      "This access request expired or was canceled. Start a new request on the device that asked for access.",
    errorApprovalWait:
      "Wait for the verification number on both screens. Approve only if the numbers match.",
    technicalDetails: "Technical details",
    errorRegistrationUnsettled:
      "This auro's registration with Aurotrone ID isn't finished. Publish it first, then move to new keys.",
    errorNotPrepared:
      "Aurotrone hasn’t prepared this Auro for remote access. Close this dialog and start setup again.",
    errorAlreadyLinked:
      "This Auro is already linked to Aurotrone ID. Close this dialog and check remote access in the account menu.",
    errorBindingUnpublished:
      "Aurotrone ID doesn't have this auro's new keys yet. Publish them from the account menu, then unlink.",
    errorAuroChanged: "Aurotrone stopped this action because the Auro’s remote-access link changed.",
    errorUnlinkAuroChanged:
      "Aurotrone stopped the unlink because the Auro’s remote-access link changed. Select Cancel, then reopen Unlink from Aurotrone ID to review the current link.",
    errorNotLinked: "Aurotrone couldn’t find a remote-access link for this Auro.",
    errorIssuerUnavailable: "Could not reach Aurotrone ID. Try again shortly.",
    errorIssuerInvalid:
      "Aurotrone couldn’t verify the sign-in information from Aurotrone ID. Ask the person who manages this Auro to check its setup.",
    errorAccountInvalid: "Aurotrone couldn’t verify your Aurotrone ID account. Start sign-in again.",
    errorSignInExpired: "This sign-in expired or was already used. Start sign-in again.",
    errorSignedOut:
      "Aurotrone can’t use your Aurotrone ID sign-in. In the account menu, sign out if that option is available, then sign in again.",
    errorTokenExchange: "Could not finish signing in. Start again.",
    errorVerification:
      "This change stopped because the auro or access request could not be verified. Review its details before trying again.",
    errorAddressMismatch:
      "Aurotrone ID returned an address that doesn’t match this Auro’s setup. Ask the person who manages this Auro to check it.",
    errorRegistrationMismatch:
      "Aurotrone couldn’t match this Auro to its registration in Aurotrone ID. Ask the person who manages this Auro to check its setup.",
    errorNotOwner: "Use a browser that’s approved to manage access to this Auro.",
    errorCapsEscalation:
      "This browser can't give another device more owner permissions than it has. Use your recovery kit to grant them.",
    errorLimitReached:
      "This auro has reached its limit for owner devices or people. Remove one to add another.",
    errorExpired:
      "This access approval expired. Use an approved owner browser or your recovery kit.",
    errorNotYetValid:
      "Aurotrone found a timestamp that appears to be in the future. Check that the date and time are correct before trying again.",
    errorConcurrentChange:
      "Access changed before Aurotrone could finish this update. Review the device list before trying again.",
    errorNotPending: "This request is no longer waiting for approval. Refresh to see its status.",
    errorNameTaken: "This auro name is taken. Choose another name.",
    errorRemoteNotReady: "Remote access is not ready yet. Try again shortly.",
    errorConflict:
      "The saved setup or access details conflict with this request. Refresh and review them before trying again.",
    errorRequest: "The request could not be accepted. Check the details you entered and try again.",
    errorSignInLocal:
      "Sign-in can’t finish from this address. Open the Control UI at localhost on the computer running Aurotrone and sign in there.",
    errorLinkCodeUnavailable: "Could not get a link code. Try again shortly.",
    errorUnavailable: "Could not finish remote access setup. Try again shortly.",
    error_setup:
      "Could not confirm that setup finished. Check remote access in the account menu before trying again.",
    error_signIn: "Sign-in with Aurotrone ID didn’t finish. You can start sign-in again.",
    error_linkCode:
      "Could not prepare setup automatically. Get a link code from Add a auro and paste it below.",
    error_devices:
      "Aurotrone couldn’t load your signed-in devices. Close and reopen Signed-in devices to try again.",
    error_remove:
      "Aurotrone couldn’t confirm that access was removed. Check whether the device still appears in Signed-in devices before trying again.",
    error_approval:
      "Could not confirm the approval. Check Signed-in devices. If the new browser has access, remove its access before starting a new request.",
    error_saveKit:
      "Aurotrone couldn’t save the recovery kit this way. Choose one of the other options.",
    error_signOut: "Could not sign out of Aurotrone ID. Reload this page and try again.",
    error_open: "Could not open this. Try again.",
    menuTitle: "Aurotrone ID",
    approveNewDevice: "Approve a new device",
    approveAnotherDevice: "Approve another device",
    approvalNotice: "A new device is asking for owner access",
    approvalMemberClaim: "This request says it’s from {member}.",
    browserRequestClaim: "Browser request from {name}",
    browserRequestUnverified: "Unverified request",
    browserRequestContext: "{browser} · {time} left",
    browserRequestMember: "a member",
    browserRequestLocation: "Location reported by Aurotrone ID: {location}",
    memberDeviceAddedNotice: "A member added a device",
    memberDeviceAddedNoticeBody:
      "It has the member’s existing role. Review or remove member devices in Remote access.",
    memberKitUsedNotice: "{name} used their recovery kit",
    memberKitUsedNoticeBody: "{device} was added. Review it in Remote access.",
    kitUsedNotice: "Your recovery kit was used to add {device}",
    kitUsedNoticeUnknown: "Your recovery kit was used to add a device",
    kitUsedNoticeBody:
      "If this wasn’t you, remove it in Signed-in devices. Your recovery kit can still add devices: to stop it, relink this auro as a new auro on the computer that runs it.",
    signIn: "Sign in with Aurotrone ID",
    signInLocalOnly:
      "Sign in through Tailscale or another personal sign-in, or on the computer that runs this auro.",
    errorSignInCancelled: "Sign-in was cancelled in Aurotrone ID.",
    errorDeviceSignInUnsupported:
      "Aurotrone ID doesn’t offer this kind of sign-in. On the computer running Aurotrone, open the Control UI at its localhost address and sign in there.",
    signInUnconfigured:
      "Aurotrone ID is not set up for this auro. Ask the person who manages it to finish setup.",
    signedIn: "Signed in to Aurotrone ID as {account}",
    signOut: "Sign out of Aurotrone ID",
    signOutReachability: "This auro stays reachable for you and the people you've invited.",
    localOperator: "Local access",
    thisComputer: "This computer",
    accountFallback: "Aurotrone ID account",
    ownerRole: "Owner",
    memberRoleOnAuro: "{role} on {auro}",
    thisAuro: "this auro",
    encryptedConnection: "End-to-end encrypted",
    thisDevice: "{label} · this device",
    unnamedDevice: "Approved browser",
    invitedBy: "Invited by {owner}",
    remoteAccessOn: "Remote access on",
    online: "Online",
    offline: "Offline",
    copyRemoteLink: "Copy auro link",
    remoteLinkCopied: "Auro link copied",
    remoteLinkCopyFailed:
      "Aurotrone couldn’t copy the Auro link. Try copying it again from the account menu.",
    yourDevices: "Signed-in devices",
    reachOffer: "Signed in as {account}. Reach this auro from anywhere?",
    makeReachableLocalOnly:
      "To turn on remote access, sign in as an admin through Tailscale or another personal sign-in, or open Aurotrone on the computer that runs this auro.",
    makeReachableAdminOnly: "Only an admin can turn on remote access for this auro.",
    needsLoaderDomain:
      "Remote access is not set up for this auro. Ask the person who manages it to finish setup.",
    makeReachable: "Turn on remote access",
    roleOperator: "Operator",
    roleViewer: "Viewer",
    moveToNewKeys: "Move to new keys",
    resetRemoteAccess: "Reset remote access",
    unlinkFromAurotroneId: "Unlink from Aurotrone ID",
    keyRecoverySignIn: "Sign in with Aurotrone ID from the account menu, then move to new keys.",
    keysMissing: "Remote access is off: a key file is missing",
    keysMismatch: "Remote access is off: a key file has the wrong key",
    keysRefusedDetail:
      "If you have the original key files, restore them on the computer running Aurotrone and restart the Gateway. Or use your recovery kit to move to new keys on that computer.",
    standbyHeldElsewhere: "Another copy of this auro is running",
    standbyHeldElsewhereDetail:
      "Another Gateway is serving {hostname} right now, so remote access is off on this one.\nTwo running copies of one auro drift apart: chats, schedules and settings change in one and not the other, and scheduled work can run twice.\nStop the copy you don't want. If you moved this auro here, stop the Gateway on the old computer. This copy takes over automatically. If the old Gateway stopped without releasing its registration, you may need to wait up to 5 minutes.",
    standbyStale: "This copy of the auro is out of date",
    standbyStaleDetail:
      "Another copy of {hostname} has changes this one doesn't, usually because this copy was restored from an older backup.\nRemote access stays off here so people and devices removed since then can't get back in.\nStop this Gateway and keep using the current copy.",
    standbyUnreachable: "Remote access is paused: Aurotrone ID can't be reached",
    standbyUnreachableDetail:
      "This Gateway turns remote access off when it can't confirm it is the only running copy of {hostname}.\nIt retries automatically. Check this computer's internet connection.",
    standbyChecking: "Starting remote access",
    standbyCheckingDetail: "Confirming this is the running copy of {hostname}.",
    bindingSuperseded: "Newer keys are in use for this auro",
    bindingSupersededDetail:
      "Moving the Auro or restoring a backup can leave its keys out of sync with Aurotrone ID. If you didn’t move the keys, use your recovery kit to move to new keys on the computer running the Auro.",
    needsLinkCode: "New keys aren't published yet",
    needsLinkCodeDetail: "Publish them so your devices can reach this auro.",
    publishNewKeys: "Publish new keys",
    newKeysPublished: "New keys published",
    memberAskedToJoin: "{name} asked to join",
    nodeAskedToJoin: "{name} asked to join as a node",
    joinRequestDetail: "Review this request in Remote access.",
    joinRequestTimeLeft: "{time} left to decide",
    joinRequestMore: "{count} more waiting",
    joinRequestLater: "Later",
    joinRequestReview: "Review",
    memberUsedRecoveryKit: "{name} used a recovery kit",
    memberRecoveryUseDetail: "{browser} was added. Review access in Access → People.",
  },
} satisfies TranslationMap;

export const registerAurotroneIdEnglish = Object.assign(
  () => Object.assign(en.aurotroneId, enAurotroneId.aurotroneId),
  { catalog: enAurotroneId },
);
