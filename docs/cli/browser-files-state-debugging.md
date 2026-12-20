---
summary: "CLI reference for `aurotrone browser` file uploads, downloads, dialogs, state emulation, cookies, storage, and debugging"
read_when:
  - You upload or download files or answer dialogs with `aurotrone browser`
  - You emulate viewport, device, locale, or network state, or edit cookies and storage
  - You debug a failing browser action
title: "Browser files, state, and debugging"
sidebarTitle: "Browser files and state"
---

# `aurotrone browser`: files, state, and debugging

File, dialog, state, and debugging commands for [`aurotrone browser`](/cli/browser). Actions take a `ref` from `aurotrone browser snapshot`.

## Files and dialogs

```bash
aurotrone browser upload /tmp/aurotrone/uploads/file.pdf --ref <ref>
aurotrone browser upload job-a/report.pdf --ref <ref>
aurotrone browser upload media://inbound/file.pdf --ref <ref>
aurotrone browser waitfordownload
aurotrone browser download <ref> report.pdf
aurotrone browser dialog --accept
aurotrone browser dialog --dismiss --dialog-id d1
```

Managed Chrome profiles save ordinary click-triggered downloads into the Aurotrone downloads directory (`/tmp/aurotrone/downloads` by default, or the configured temp root). Use `waitfordownload` or `download` when the agent needs to wait for a specific file and return its path. Those explicit waiters own the next download. Uploads accept files from the Aurotrone temp uploads root and Aurotrone-managed inbound media, including `media://inbound/<id>`, sandbox-relative `media/inbound/<id>`, or a resolved path inside the managed inbound media directory. Nested media refs, traversal, and arbitrary local paths are rejected. Upload waiters belong to the selected tab; a new upload on that tab replaces its previous waiter. Cancelling a pending locator click, typing, or upload leaves other tabs connected.

Pass the trigger `--ref` with `upload` so Aurotrone arms the chooser and clicks
in one request. Paths-only `upload` still works when a later trigger is
intentional. Use `--input-ref` or `--element` to set a file input directly; these
honor the upload timeout. For generated files with the same name, create a job
folder under the uploads root (for example `job-a/report.pdf` and
`job-b/report.pdf`) and pass the relative path. Copy or generate regular files
there instead of linking them; symlinks, hardlinks, and job folders under
`media/inbound` are rejected. Download and trace paths stay inside
`/tmp/aurotrone{,/downloads}` (fallback: `${os.tmpdir()}/aurotrone/...`).

`dialog` is an arming call: run it before the click or press that opens the
dialog. Dialog prompt text preserves whitespace and empty strings exactly.

For remote browser nodes, Aurotrone stages private copies and normalizes filenames for portability, including Windows device names and trailing dots or spaces. File bytes remain unchanged.

File-chooser uploads measure their completion timeout using elapsed time.
Adjusting the Gateway host's wall clock does not shorten or extend that budget;
the existing timeout and cancellation still apply.

Explicit download paths and `trace stop --out` preserve filename whitespace where the filesystem supports it. Quote these paths, for example `aurotrone browser download <ref> " report.pdf "`. Output paths must stay inside their managed download or trace directory.

If saving a download fails, Aurotrone requests cancellation of the transfer and reports the original save error. Correct the output path or filesystem problem before starting a new download.

If a page closes before its next download starts, the pending download wait rejects
immediately. Accepted downloads keep their existing save and cancellation behavior.

When an action opens a modal dialog, text output reports the block and pending dialog IDs. The JSON response returns `blockedByDialog` with `browserState.dialogs.pending`. Pass `--dialog-id` to answer it directly. Dialogs handled outside Aurotrone appear under `browserState.dialogs.recent`.

## State and storage

Viewport + emulation:

```bash
aurotrone browser resize 1280 720
aurotrone browser set viewport 1280 720
aurotrone browser set offline on
aurotrone browser set media dark
aurotrone browser set timezone Europe/London
aurotrone browser set locale en-GB
aurotrone browser set geo 51.5074 -0.1278 --accuracy 25
aurotrone browser set device "iPhone 14"
aurotrone browser set headers '{"x-test":"1"}'
aurotrone browser set headers --headers-json '{"X-Debug":"1"}'
aurotrone browser set credentials myuser mypass   # --clear to remove
aurotrone browser set geo 37.7749 -122.4194 --origin "https://example.com"   # --clear to remove
```

`set media` accepts `dark`, `light`, `no-preference`, or `none`. `set device`
uses Playwright device presets.

Cookies + storage:

```bash
aurotrone browser cookies
aurotrone browser cookies set session abc123 --url https://example.com
aurotrone browser cookies clear
aurotrone browser storage local get
aurotrone browser storage local set token abc123
aurotrone browser storage session clear
```

Reading all local or session storage preserves empty keys and keys such as
`__proto__`. Storage keys preserve surrounding whitespace. Quote the key in shell commands,
for example `aurotrone browser storage local get " account "`. Setting that key
does not overwrite the separate `account` entry. Empty or whitespace-only keys
remain invalid for `set`; omitting the key in `get` lists all entries.

## Debugging

```bash
aurotrone browser console --level error
aurotrone browser pdf
aurotrone browser responsebody "**/api"
aurotrone browser highlight <ref>
aurotrone browser errors --clear
aurotrone browser requests --filter api
aurotrone browser trace start
aurotrone browser trace stop --out trace.zip
```

When an action fails (for example "not visible", "strict mode violation", or
"covered"):

1. Run `snapshot --interactive` and retry with a role ref.
2. Run `highlight <ref>` to see what Playwright is targeting.
3. Check `errors --clear` and `requests --filter api --clear` if the page behaves oddly.
4. Record a trace with `trace start`, reproduce the issue, then `trace stop` (prints `TRACE:<path>`).

`responsebody` writes the bounded response prefix to stdout and warns on stderr
when it is truncated. `--json` includes the response metadata and `truncated`
flag without a separate warning. Use `--max-chars` to select the prefix limit.

## Related

- [`aurotrone browser`](/cli/browser)
- [Browser](/tools/browser)
