---
summary: "CLI reference for `aurotrone id` (Aurotrone ID remote access status, moving a auro to new keys, unlinking, publishing)"
read_when:
  - Aurotrone ID remote access is off because a key file is missing or replaced
  - You want to move a auro to new connection keys with its recovery kit
  - You want to take a auro off Aurotrone ID for good
title: "Aurotrone ID"
---

# `aurotrone id`

Aurotrone ID remote access of the Gateway on this machine (an experimental Lab, see
[Remote access with Aurotrone ID](/concepts/experimental-features#make-a-auro-reachable)).
Run these commands on the computer that runs the auro: the Gateway accepts `rebind`, `reset` and
`unlink` only from a direct-loopback client, never over the tunnel or another network.

## Common options

- `--url <url>`: Gateway WebSocket URL. It must be this machine's Gateway.
- `--token <token>`: Gateway token, if required.
- `--timeout <ms>`: RPC timeout in milliseconds; defaults to `60000`.
- `--json`: Print the result as JSON.

## Status

```bash
aurotrone id status
```

Shows whether remote access is on, the auro's hostname, its binding number with the one
Discovery has, the connection keys (endpoint key and Gateway key) as short fingerprints,
and the last publication.

If another copy of this auro is serving remote access, stop the Gateway on the old
computer. This copy takes over automatically. If the old Gateway stopped without
releasing its registration, the wait can be up to 5 minutes.

When a key file is missing or holds a different key, status says so:

- `keys_missing`: "Remote access is off: this auro's connection keys are missing from this
  computer, so your devices can't reach it."
- `key_mismatch`: "Remote access is off: the connection key on this computer isn't the one
  your devices trust."

The Gateway keeps running for everything on this computer. Only remote access is off, and
no new key is created on its own: restore the original files under
`<state dir>/aurotrone-id/`, or move the auro to new keys.

## Reset all remote access

On a v2 auro, use **Reset remote access** in the local Control UI account menu or run:

```bash
aurotrone id reset
aurotrone id reset --status
aurotrone id reset --cancel
```

Review the impact and type the hostname. `--yes` skips typing the hostname, not owner
approval. On another device, open the displayed URL, sign in with the owner's Aurotrone ID,
enter the code and compare the counts with the local preview before you save the new
recovery kit and approve the reset. The approval page estimates how many active jobs
will pause or continue. **Unknown** means the Gateway couldn't count them. The reset
signature doesn't cover these estimates.

All Aurotrone ID devices lose access, including yours. Memberships, old kits, invites,
pending approvals, nodes and ID sessions become invalid. Scheduled work that relies on
those permissions stops. The address, data and local access stay in place.

`--status` checks once. Running `reset` again follows an active request. You can cancel
only before the Gateway starts applying the reset. While publication is pending, remote
access stays closed. After publication, set up a device again with the new kit.

In the local Control UI or on your new device, open **Automations** and review the list
of automations the reset paused. Choose **Turn all back on** and confirm. Automations
that were off stay off. The result lists any automations Aurotrone skipped, including
ones that changed while you reviewed them. Each member must rejoin and review their own
automations.

The command exits with `0` on completion, `1` on failure or `2` on expiration or
cancellation. With `--json`, starting requires `--yes` and each update is one JSON line.

## Move to new keys

```bash
aurotrone id rebind
aurotrone id rebind --code <link-code> --kit-stdin --yes < kit.txt
aurotrone id rebind --cancel
```

Moves this auro to a new endpoint key and Gateway key with its recovery kit (`OCK1-…`).
Use it when a key file was lost or may have leaked, after a move to a new computer without
the key files, or to rotate keys. In the Control UI on this computer the same action is
**Move to new keys** in the account menu, once you're signed in with Aurotrone ID: it takes the
link code from your account, you type the recovery code in the browser, which signs the binding
and checks Discovery's in place of the CLI, and you confirm the same fingerprints. The account
menu also warns when a key file is missing or doesn't match, when Discovery lists newer keys
(`binding_superseded`), and when new keys still need publishing (`needs_link_code`, with
**Publish new keys**).

1. You give a link code from your Aurotrone ID account (the **Add a auro** page at
   `https://auros.<loaderDomain>/link`), at the prompt or with `--code`. Discovery moves a auro
   to new keys only with a code from the owner's account.
2. The Gateway prepares two new keys next to the current ones and reads the auro's published
   binding from Discovery with the code.
3. You type the recovery kit at a hidden prompt (or pipe it with `--kit-stdin`). The kit is
   never accepted as an argument. The CLI derives the owner root key from it, checks that the
   kit belongs to this auro, verifies Discovery's binding with it, shows the old and new key
   fingerprints and asks you to confirm.
4. The owner root key signs a new server binding for the new keys, numbered above both this
   computer's binding and Discovery's (so a computer restored from an older backup moves
   ahead too). The Gateway stores it,
   restarts remote access on the new keys and publishes them to Discovery.

Your owner devices, people, nodes, invites and device sign-ins all stay. Connected devices
disconnect for a moment and reconnect by themselves. Owners get a notice that the auro moved
to new keys.

A kit for another auro is refused: "This recovery kit is for another auro (`XXXXX-XXXXX-…`).
Use the kit made for `<hostname>`." Without the kit, the auro cannot be moved.

If Discovery can't be read, or what it publishes does not verify under your kit, nothing is
signed. You can then pass `--binding-seq <n>` with a number above every binding you know of;
a number at or below a verified binding is refused.

If the Gateway restarts before Discovery confirmed the new keys, or the code expires (codes
last ten minutes), `aurotrone id status` says the new keys wait for a link code; run
`aurotrone id publish --code <link-code>`.

`--yes` skips the confirmation and needs `--kit-stdin` and `--code`.

If the Gateway stored the new binding but restarting remote access fails, the command
reports `moved: true`, `published: null`, `followUpError`, and `nextStep: "aurotrone id status"`,
with warning exit code **2**. Check status and follow its recovery advice; do not repeat
`rebind`, because the keys have already moved.

If the Gateway accepted the move but the CLI cannot read publication status, the command
prints that the move **committed** and exits normally with warning code **2**, rather than
throwing an error. With `--json`, it reports `moved: true`, the committed `bindingSeq`,
`published: null` (unknown), `publicationError`, and `nextStep: "aurotrone id status"`.
Run `aurotrone id status` to check the result; do not automatically repeat `rebind`.
Repeating the whole command after a committed move prepares another rotation, not a replay
of the previous commit. A refused commit still reports an error, not `moved: true`.

If `aurotrone id status` says Discovery lists newer keys for this auro that this computer
doesn't have, either this computer was restored from an older backup, or someone with your
recovery kit moved the auro. Either way, run `aurotrone id rebind`: it signs above the binding
Discovery publishes. If you didn't restore a backup, do it now. If that fails because your
account is also compromised, relink this auro as a new auro from this computer. `--cancel` deletes the keys staged
by a move you did not finish; running `rebind` again reuses them. If the Gateway stops after
the move was stored but before it switched keys, it finishes the switch at its next start.

A move does not review who has access. If you think a key leaked, also check **Your
devices** and **People**.

## Unlink

On v2, choose **Unlink** in your Aurotrone ID account. Sign in again and confirm the
auro's address. This works even if the computer is offline or you lost both the computer
and kit. The local **Unlink from Aurotrone ID** menu item opens the same account page.
`aurotrone id unlink` prints the link. `--yes` cannot bypass account confirmation.

The old auro ID is retired. When the Gateway next checks its registration, it stops the
tunnel and forgets remote access. Local data, settings and automations stay on the
computer. Work that needed remote access loses that access. The same account can use
normal setup to reuse the address with a new auro ID. Old devices and invitations no
longer work. Invite people and pair nodes again.

### Unlink a v1 auro

```bash
aurotrone id unlink
aurotrone id unlink --yes
```

Ends this auro's link to Aurotrone ID for good. Before anything changes, the command shows
what you lose and asks you to confirm (`--yes` skips the question):

- how many people and devices lose access now (owner devices, member devices and nodes).
  Every member is removed; linking again later starts with no one;
- that the auro's address stops working at once;
- that the auro's name can never be used again, by any account, including yours;
- that conversations and everything else on this computer stay.

The Gateway signs the unlink with this computer's Gateway key, removes every owner device,
member, member device, node and invite, closes every remote session, revokes the device
tokens issued over the tunnel, stops the tunnel and clears the link. Local access keeps
working. Then it sends the unlink to Discovery, which retires the address and the name,
drops the auro from everyone's auro list and stops relaying to it. A browser that opens the
auro's address afterwards shows "This auro was unlinked by its owner."

If Discovery can't be reached, the auro is still unlinked on this computer. The Gateway keeps
the signed unlink and sends it as soon as Discovery answers, also after a restart;
`aurotrone id status` shows `Unlink pending` until then, also after you link this computer
again. Until Discovery has it, the address may still be listed, but this computer no longer
accepts anyone through it. If Discovery refuses the unlink for good, status shows
`Unlink refused` with Discovery's reason and the Gateway does not send it again.

A auro that never sent its registration to Discovery (for example because Discovery couldn't be
reached when it was linked) has no address to retire. Its unlink is complete on this computer:
nothing stays pending, the command exits 0 and reports `discovery: "local_only"`. Once a
registration has been sent, Discovery may hold the auro even if this computer never got its
answer, so the unlink is sent and waits for Discovery as above.

In the Control UI on this computer the same action is **Unlink from Aurotrone ID** in the
account menu, with the same warning. It needs no Aurotrone ID sign-in, so it stays available
when the account session has expired. Neither is offered over the tunnel, and the Gateway
refuses an unlink that arrives over it (`not_local_operator`). An unlink is refused with
`binding_unpublished` while a move to new keys is not yet published: publish it first
(`aurotrone id publish --code <link-code>`). With `--json` the command needs `--yes`, and
reports `discovery: "confirmed"`, `"local_only"`, `"pending"`, `"refused"` or `"unconfigured"` with the counts it
removed. If another unlink or link changes the auro while the warning is open, the unlink is
refused with `auro_changed`; run it again to see the new warning.

To link this computer again, use **Turn on remote access** with a new name: it becomes a new
auro.

## Publish

```bash
aurotrone id publish
aurotrone id publish --code <link-code>
```

Publishes the auro's descriptor and membership to Discovery now. The Gateway also retries on
its own. A link code from `https://auros.<loaderDomain>/link` is needed when the auro is not
registered at Discovery yet, or its replacement binding has not been published. If a restart
loses the held code or the code expires, use a fresh code from the same owner account.
