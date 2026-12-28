# EasyTransfer design

Status: approved 2026-12-27. "EasyTransfer" is a working name; keep it in one place in the code so it can change.

Items marked **[call]** were chosen by the designer, not requested by the owner.

## Intent

A Mac and Windows desktop app that lets a small team copy its own files and folders out of Google Drive, Dropbox, and IONOS HiDrive. Folder structure stays the same and documents stay usable. Files go to a computer first, and later directly to another cloud account.

The owner hasn't said what prompted the project. The working assumption is backing up and consolidating files spread across personal and community accounts.

## Decided by the owner

- Users: the owner's team, moving the team's own files.
- Google accounts: a mix of personal accounts and community Workspaces, so the app is "external" to Google.
- IONOS means HiDrive only.
- Destinations: both computer and cloud, with computer built first.
- Google Docs, Sheets, and Slides are saved as both Office files and PDFs when they leave Google. Copied from one Google Drive to another, they stay as Google files.
- A large transfer is 10 to 500 GB.
- Repeat copies into the same folder add only what changed. Edited files are saved as new numbered copies, and nothing is overwritten.
- Dropbox accounts are business or team accounts, including shared team folders.
- A teammate has a Mac for testing. The owner develops on Windows.
- If HiDrive can't be made to work early on, Google Drive and Dropbox ship first without it.
- Our own simple app, with rclone doing the copying.

## Goals

1. A non-technical team member can connect an account and finish a copy without help or a terminal.
2. The folder tree at the destination matches the source, including empty folders.
3. Ordinary files (including .docx, .xlsx, and PDF) arrive with identical contents.
4. Every selected item ends up either copied or listed in the report with a reason. Nothing is missed silently.
5. A transfer survives network loss, sleep, quitting, and restarting.
6. Repeating a copy adds new and edited files without duplicating unchanged ones.

## Non-goals

- Continuous sync, scheduled copies (repeats are started by hand), or moving and deleting originals.
- Carrying over sharing permissions, comments, or version history. The app says so before a copy starts.
- Public release, payments, or in-app updates.
- OneDrive, Box, SFTP, and WebDAV as user-facing choices in the first versions. The design must not block adding them.

## Anti-goals

- Changing, renaming, or deleting anything at the source.
- Overwriting a different file that already exists at the destination.
- Reporting success when something was skipped, altered, or not verified.
- Showing rclone terms or raw errors as the main message.

## Approaches considered

| Approach | Trade-off |
|---|---|
| **A. Own app on rclone (chosen)** | Simple interface with a proven copying engine. A half-copied file generally restarts, and we work within rclone's behavior. |
| B. Everything from scratch | Full control, including mid-file resume, but far more work and permanent upkeep for each service. |
| C. rclone with an existing interface | Almost no work, but too technical for the team, and Office plus PDF needs manual setup. |

The owner chose A for its simplicity and reliability at 10 to 500 GB.

## What the user sees

```
+-----------------------------------------------------------+
| EasyTransfer                          Accounts   History  |
+-----------------------------------------------------------+
| FROM                         | TO                         |
| [Google Drive - Pat       v] | [This computer          v] |
|                              |                            |
| > My Drive                   | D:\Backups\                |
|   [x] Photos        42.1 GB  | [Choose folder...]         |
|   [-] Projects               |                            |
|       [x] 2025       3.0 GB  | Google files become:       |
|       [ ] Old                |   [x] Office  [x] PDF      |
| > Shared with me             |                            |
| > Shared drives              |                            |
+-----------------------------------------------------------+
| 2 folders selected                         [Review copy]  |
+-----------------------------------------------------------+
```

1. **Accounts:** choose a service, sign in through the normal browser, and name the account. Several accounts per service are allowed. Accounts can be reconnected or removed.
2. **Choose:** browse the source and tick files or folders. Folder sizes load in the background and never block browsing. Google sources include My Drive, Shared with me, and Shared drives **[call]**. Dropbox sources include the member's own folder and the team folders they can open.
3. **Review:** the app scans the selection and shows file count, known size, free space, and anything that will be converted, renamed, impossible to copy, or in need of sharing first (see Drive to Drive). Google files have no known size before export, so the total is labeled as an estimate.
4. **Copy:** overall progress, speed, current files, and Pause, Resume, and Cancel. Cancel keeps completed files. One transfer runs at a time **[call]**. The computer is kept awake while copying.
5. **Report:** copied, converted, renamed, skipped, and failed counts, with details, "Retry failed" and CSV export. Past reports stay in History, each with a "Copy again" button that repeats the same selection into the same folder.

## Copying rules

**Destination.** A first copy creates a new folder named after the source account and date, containing the selected paths **[call]**. The user can instead choose an existing folder.

**Repeat copies.** The app keeps a lasting record for each destination: the source account and item ID, its modified date and checksum where available, and the name and size of each file it wrote. On a repeat:

| Situation | Result |
|---|---|
| Source item unchanged, earlier copy still there | Skipped |
| Source item edited | Saved as a new numbered copy: `Plan (2).docx`. The earlier copy stays. |
| New source item | Copied |
| Earlier copy missing or changed at the destination | Copied again, numbered if the name is taken |
| Source item deleted | Earlier copy stays |
| Source item renamed or moved | Copied to its new path; the earlier copy stays **[call]** |
| A file the app has no record of has the same name | Skipped if checksums match, otherwise the new file is numbered **[call]** |

- Google files are compared by item ID and modified date, never by exported contents. When exporting, an edited Google file gets a new Office and PDF pair sharing one number.
- The record is stored on the computer that ran the copy **[call]**. A different computer has no record, so Google files would be copied again as numbered copies. Review warns when the chosen folder contains files the app has no record of.

**Google files leaving Google** (to a computer, Dropbox, or HiDrive).
- Docs, Sheets, and Slides become `.docx`, `.xlsx`, or `.pptx` plus a `.pdf`, side by side in the same folder. Drawings become `.svg` plus `.pdf` **[call]**.
- Both formats are on by default. Either can be turned off for a transfer, but not both.
- Google's documented export limit is 10 MB. If one format fails, keep the other and report the missing one with a link to the original.
- Forms, Sites, and other types that can't be exported are listed with links.
- Office conversion can shift complex layouts. The PDF is the visual reference.

**Drive to Drive.**
- Docs, Sheets, Slides, and Drawings are copied by Google itself and stay as Google files. Nothing is exported, so the 10 MB export limit doesn't apply. The Office and PDF options are hidden **[call]**.
- Forms and other Google types are copied the same way where Google allows it, and otherwise listed with links.
- Google makes the copy as the destination account, so that account must be able to open the original. The app never changes sharing itself, because that would alter the source.
- Review checks access and lists Google files the destination account can't open or isn't allowed to copy. The user can share them in Google Drive and press "Check again", save those files as Office and PDF instead, or skip them **[call]**. The app never converts them without asking.
- Ordinary files don't need sharing. If Google can't copy one directly, it passes through the user's computer.
- An edited Google file is saved on a repeat copy as a new numbered Google file.
- Links inside documents still point to the originals. Review says so.

**Dropbox Paper** files are exported using a format rclone supports (HTML by default) and reported as converted **[call]**.

**Names.**
- Google Drive allows several items with the same name in one folder. All must be copied, with later ones numbered: `Budget (2).xlsx`. A plain rclone folder copy doesn't guarantee this, so the scan must detect duplicates and handle them by file ID.
- The same numbering applies when a converted file would collide with an ordinary file, or when names differ only by capitalization and the destination can't hold both.
- Characters or lengths the destination can't store are changed as little as possible, and each change is reported.

**Dates.** Modified dates are kept where the destination supports them.

**Google shortcuts** are followed and copied as the files they point to. Loops and broken shortcuts are reported **[call]**.

## Checking the copy

A file counts as copied only after a check, and the report names which one:

- **Verified:** source and destination checksums match.
- **Size matched:** the two services share no checksum type, so only size was compared. This is common for cloud to cloud. An optional "Full check" re-downloads and compares contents, with a warning that it takes much longer.
- **Exported:** converted Google files have no original to compare. Check that the file is non-empty and opens as a valid Office archive or PDF.
- **Copied by Google:** for native Google files there is no checksum or size to compare. Check that Google reported success and that the new file exists with the right name, type, and folder.

## Interruptions and errors

- The app saves its list of planned items and their results to disk as it goes. Resume uses this list, skips finished items, and restarts half-copied files.
- Exported Google files may not be byte-identical between exports, so resume relies on the saved list rather than comparing them again.
- Temporary failures and rate limits are retried automatically with increasing waits.
- An expired sign-in pauses the transfer and offers "Sign in again". HiDrive sign-ins expire after 60 days without use.
- A full disk, full cloud account, or daily limit pauses the transfer with an explanation. Google uploads are limited to about 750 GB a day (undocumented).
- One bad file never stops the rest.
- Changes made at the source after the scan are not guaranteed to be included. A file that vanished is reported.

## Structure

- **Interface:** Electron, TypeScript, and React **[call]**. One codebase covers both systems, at the cost of a larger download.
- **Engine:** a pinned rclone version bundled with the app, run as a background process and controlled through its local remote-control interface. It listens on the local machine only, with a random password for each launch. The app shuts it down on exit.
- **Parts, each testable alone:** account manager, source browser, scanner/planner, transfer runner, checker, copy record, and history/report store. Only one module talks to rclone or the services.
- **Provider definitions:** service-specific behavior sits behind a common description so more services can be added.
- rclone's completed-transfer list returns only the last 100 entries, so it can't be the source of the report. The app keeps its own record for every item.
- Native Drive-to-Drive copying uses rclone's server-side copy between accounts, which is off by default because it doesn't always work. If it proves unreliable, call Google's copy function directly, inside the module that talks to rclone. Shortcuts need rclone's option to copy the target's contents.
- rclone picks one export format per run, so Office and PDF need separate passes.

## Accounts and security

- Sign-in happens in the system browser. The app never sees passwords.
- Tokens are encrypted, with the key held in macOS Keychain or protected by Windows. They are never written to logs or reports.
- Google accounts connect read-only by default. Write access is requested only when an account is first used as a destination **[call]**. Other services do the same if they support it.
- Nothing is sent to us: no telemetry and no server. Files pass only between the services and the user's computer.
- The owner creates the team's Google and Dropbox app registrations, using a step-by-step guide written during the first build step. rclone's shared Google registration is being retired during 2026 and must not be used.
- Registration details are supplied at build time and kept out of source control.

## Constraints and risks

| Risk | Handling |
|---|---|
| In Google's "Testing" mode, sign-ins expire after 7 days. | Use "In production", unverified. Google documents the 7-day expiry only for Testing. Confirm with a real account held for more than 7 days. |
| Native Drive-to-Drive copying fails if the destination account can't open the original, or if a Workspace blocks sharing or copying. | Test personal to Workspace and Workspace to personal before building cloud to cloud. Offer the choices under Drive to Drive. |
| An unverified Google app shows a warning and has a lifetime cap of 100 new users. | Fine for a small team. Include a short sign-in guide. |
| Community Workspace admins may block the app. | Explain the error and provide text to send to the admin. |
| rclone's HiDrive support uses STRATO's service. STRATO's developer pages don't confirm that IONOS accounts work. | Test a real IONOS account **before building the interface**. If sign-in fails, try WebDAV, subject to the plan allowing it. If both fail, ship Google Drive and Dropbox first and keep HiDrive as a separate track. |
| Dropbox team folders can sit outside a member's own folder and be missed. | Test with a real team account first. The browser must show both areas, or say clearly that it can't. |
| A Dropbox team admin may need to approve the app. | Explain the error and provide text to send to the admin. |
| Development is on Windows, and only a teammate has a Mac. | Build the Mac version for Apple silicon and Intel through a hosted service **[call]**. The teammate follows a written test checklist. Setting up the hosted service needs the owner's approval. |
| Unsigned installers trigger security warnings, and macOS may block the first launch. | Acceptable for early testing with written install steps. Decide on paid signing before wider team use. |

## Build order

1. **Risk checks:** throwaway tests of HiDrive with an IONOS account, Dropbox team folders, Google sign-in, both Google exports, a file above the export limit, native copying between two Google accounts, and duplicate names. Needs the app registrations plus an account on each service, including both a personal Google account and a community Workspace with a shared drive. The 7-day Google check runs alongside later work.
2. **Cloud to computer:** the full flow for Google Drive, Dropbox, and (if it passed step 1) HiDrive. Includes resume, repeat copies, checks, and reports. This is the first usable release.
3. **Cloud to cloud:** any supported service to any other, passing data through the user's computer when no direct copy is available. Nothing is stored there permanently. Includes native Drive-to-Drive copying.

## Done means

For the first release, on both Windows and Mac:

- A test folder with nested and empty folders, ordinary files, Google files, duplicates, awkward names, and an unexportable item arrives as described above, with every item accounted for.
- A 10 GB copy completes after the network is cut and the app is force-quit partway through, without recopying finished files.
- Repeating that copy after editing one ordinary file and one Google file adds only those edits, as numbered copies, and leaves everything else untouched.
- One transfer of at least 100 GB completes with stable memory use.
- The source is unchanged afterward.
- A team member who hasn't seen the app completes a copy without help, once it is installed.

For cloud to cloud, also:

- Docs, Sheets, and Slides copied between two Google accounts open as editable Google files in the same folder layout.
- A Google file the destination account can't open is flagged before copying, and its sharing is left unchanged.

Automated tests use local folders and simulated service responses. Real-account tests are run separately, using test accounts.

## Left to the builder

Visual styling, libraries, storage format for history, number of simultaneous files, retry timing, installer tooling, and how duplicates are fetched by ID.
