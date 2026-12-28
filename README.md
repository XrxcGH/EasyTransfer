# EasyTransfer

A Windows and Mac app that copies files and folders out of Google Drive, Dropbox and IONOS HiDrive. Folder structure stays the same, and Google Docs, Sheets and Slides are saved as Office files and PDFs.

**Status:** in development. There's nothing to download yet, and connections to real accounts haven't been tested.

## Principles

- Nothing at the source is changed, renamed or deleted.
- Nothing at the destination is overwritten.
- Every item is either copied or listed with a reason.
- No tracking. Files pass only between the service and your computer.

## Develop

Needs Node 24.

```
npm install
npm run rclone
npm run dev
```

| Command | What it does |
|---|---|
| `npm test` | Unit tests |
| `npm run e2e` | Whole-app tests |
| `npm run typecheck` | Type checks |
| `npm run lint` | Lint |

Connecting to Google Drive or Dropbox needs your own app registration: see [docs/guides/app-registration.md](docs/guides/app-registration.md).

Copying is done by [rclone](https://rclone.org), which is MIT licensed. See the [design](docs/superpowers/specs/2026-12-27-easytransfer-design.md) and [plan](docs/superpowers/plans/2026-12-27-easytransfer-first-release.md).
