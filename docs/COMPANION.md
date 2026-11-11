# RAR-AI companion — setup, update, stop and uninstall on Windows

Written for T44 (2026-11-08). The companion is the small program on your Windows PC that does
Agent file and web steps after you approve them in the app. It is **not** an installer and is
not signed: you build it from this repository and start it yourself (no installer or code-signing
purchase was approved). Keep this file in sync with docs/04_TRD.md "T44 implementation".

## What it needs

- Windows 11 with a normal (non-administrator) account. The companion refuses to pair or run as
  administrator. It never needs an open port: it only makes outbound HTTPS calls to the app.
- Node.js 24 or newer (your PC has 24.18.0, verified in T28). `node:sqlite` and the Windows
  Credential Manager binding (`@napi-rs/keyring` 2.1.2) are checked by `doctor`.
- Everything below runs in PowerShell in the repository folder, with `npm.cmd`.

## First setup

```
git pull
npm.cmd ci
npm.cmd run companion:build
npm.cmd run companion -- doctor
npm.cmd run companion -- setup --origin https://rar-ai.sunmark.workers.dev --name "Office PC"
npm.cmd run companion -- access-token set
npm.cmd run companion -- folders add --id accounts --label "Accounts" --path "D:\Work\Accounts"
npm.cmd run companion -- web allow https://example.org
npm.cmd run companion -- pair
```

- `doctor` lists every problem in plain words (wrong Windows/Node, missing binding, administrator,
  no setup file, app not reachable). Fix them first.
- `access-token set` (T44a) asks for this PC's **Cloudflare Access service token**: first the
  Client ID, then the Client Secret (typing is hidden). The owner creates one token per PC in
  Zero Trust → Access → Service credentials → Service Tokens; that dashboard step needs the owner's
  separate approval (docs/APPROVAL_REGISTER.md) and is not done yet. The token is stored only in
  Windows Credential Manager (entry "RAR-AI", account `access:<app address>`), never on the
  command line, in a file or in any output; `access-token show` prints only the last four
  characters of the Client ID, `access-token clear` deletes it. `pair` and `run` refuse to start
  without it, and the token is sent only to the app address, never to any other site.
- `folders add` offers one folder. Add only what a task may ever need. Drive roots, `.ssh`,
  `.git`, `AppData`, `.env`, key files, links and junctions are refused. Paths stay on this PC
  and are never sent to the app (only the id and label are).
- `web allow` is optional: the only sites this PC may ever read (https, public, no path).
- `pair` shows a **pairing code** and a **comparison code**. In the signed-in app open
  Settings → Computers, type the pairing code and check the comparison code is identical, then
  confirm. The device key is stored only in Windows Credential Manager (entry "RAR-AI",
  one per app address). It is never printed, logged or written to a file.

## Daily use

```
npm.cmd run companion -- run        (stays open; Ctrl+C stops it after the current step)
npm.cmd run companion -- stop       (local emergency stop: nothing new starts, at once)
npm.cmd run companion -- resume
npm.cmd run companion -- status
```

`stop` works with no network and no app: the running companion reads the flag before every
claim and every step, and tells the app on the next heartbeat. Closing the window or killing the
program is safe: the journal settles any unfinished step on the next start and never repeats a
side effect it cannot prove.

The companion does not start by itself at sign-in (that would need an installer or a scheduled
task you did not approve). Start `run` when you want the PC to accept tasks. A task waits in the
app while the PC is off; the app does not promise a background notification.

## Update

1. Ctrl+C the running companion (or `stop`).
2. `git pull`, `npm.cmd ci`, `npm.cmd run companion:build`. The build prints the file's SHA-256.
3. `npm.cmd run companion -- run`.

Your setup, device key and journal are kept. If the new version changes the tools or folders it
offers, the app asks you to **review the new offer** (Settings → Computers) and nothing runs until
you accept; a new version never widens what you allowed.

## Unpair, remove, uninstall

- `unpair` deletes the device key and the Access service token from this PC. Setup and journal stay. Also remove the computer in
  the app (Settings → Computers): the cloud cannot see that the key was deleted, and removing it in the
  app is what ends its access and its unfinished tasks.
- If you remove the computer in the app first, the next `run` deletes the key itself and says so.
- `uninstall --yes` deletes the device key, the Access service token and the setup file. The journal (your history of what
  ran) is kept unless you add `--delete-journal`; then only the companion's own files are removed
  and the folder is removed if it is empty. It never deletes anything you added or any workspace
  folder. Then delete the repository folder if you no longer want the program.

## Where things are

| What | Where |
| --- | --- |
| Setup (name, app address, folders, web sites) | `%LOCALAPPDATA%\RAR-AI\companion\config.json` |
| Journal (steps, hashes, receipts; no tokens, no file content) | `%LOCALAPPDATA%\RAR-AI\companion\journal.sqlite` |
| Emergency stop flag | `%LOCALAPPDATA%\RAR-AI\companion\stop.flag` |
| Device key | Windows Credential Manager, entry `RAR-AI` (account `device:<app address>`) |
| Access service token (T44a) | Windows Credential Manager, entry `RAR-AI` (account `access:<app address>`) |
| Lost or stolen PC | Delete that PC's service token in Zero Trust (stops it at the edge) **and** remove the computer in the app |

The folder inherits Windows' default permissions for `%LOCALAPPDATA%` (your account, SYSTEM and
administrators); the companion does not change them. `--lang bn` prints Bangla.

## T44 drill (to be run by the owner)

T44's own verification is a manual clean-Windows drill. It has two parts because the app side of
pairing needs the Agent deployment gates: staging migrations 0012–0020 and, since the owner's
decision of 2026-11-10/11, the **Service Auth** application for the three machine paths with one
service token per PC (no Bypass; docs/ACCESS_SERVICE_AUTH_FEASIBILITY.md). Part B waits for them
and for the owner's separate approval of the dashboard step and the deployment.

Part A — local only (can be done now, no app needed). Expected result in brackets.
1. `doctor` (all OK except "Setup file" and, if the app is not deployed, none of the others fail; the
   network line only needs any HTTP answer).
2. `setup`, then `folders add` for a real folder (OK) and for `C:\` and for a folder inside `.ssh`
   (both refused with the plain message).
3. `folders add` for a junction pointing at another folder (refused as a link).
4. `web allow https://example.org`, `web allow http://example.org` (second refused).
5. `stop`, `status` (stop: on), `resume`, `status` (stop: off). Journal line says "none yet".
6. `uninstall` (asks for --yes, nothing changed), `uninstall --yes` (setup removed, journal note shown).

Part B — after the Agent deployment gates (needs the owner's separate deployment authorization).
6b. `access-token set` with this PC's service token; `access-token show` shows only the last four
    characters; `doctor` lists the token as OK. A wrong secret makes `pair` stop with the "refused"
    message (live check G-A2/G-A3 of the Service Auth report).
7. `pair`, confirm in the app; `status` says paired; Credential Manager shows entry `RAR-AI`.
8. `run`; the app shows the computer online within 60 seconds. `stop` → the app shows the local stop.
9. Close the window during a task, `run` again: the journal settles the step, no repeated side effect.
10. Remove the computer in the app: the running companion ends with the "removed" message and the key is gone.
11. `pair` again (new device), `unpair` (key gone, app still lists it until removed), `uninstall --yes`.
12. Run `run` and `pair` once from an **administrator** PowerShell: both refuse.

Record the date, Windows build, Node version and each result in docs/06_Plan.md T44.
