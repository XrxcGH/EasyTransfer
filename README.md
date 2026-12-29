<img src="src/renderer/brand/landing-48.svg" width="48" height="48" alt="">

# Filefall

A Windows and Mac app that copies files and folders out of Google Drive, Dropbox, and IONOS HiDrive. Folder structure stays the same, and Google Docs, Sheets, and Slides are saved as Office files and PDFs.

> **In development.** There is nothing to download yet, and connections to real accounts have not been tested.

## Principles

- Nothing at the source is changed, renamed, or deleted.
- Nothing at the destination is overwritten.
- Every item is either copied or listed with a reason.
- No tracking. Files pass only between the service and your computer.

## Guides

- [Install Filefall](docs/guides/install.md)
- [Connect an account](docs/guides/sign-in.md)
- [Privacy](docs/guides/privacy.md)
- [Changelog](docs/changelog.md)

## Develop

You need Node.js 24.

```sh
npm install
npm run rclone
npm run dev
```

| Command | What it does |
|---|---|
| `npm test` | Unit, screen, and writing tests |
| `npm run e2e` | Whole-app tests |
| `npm run typecheck` | Type checks |
| `npm run lint` | Lint |
| `npm run dist` | Builds the installer for this system |

Connecting to Google Drive or Dropbox needs your own app registration: see [App registrations](docs/guides/app-registration.md). The [design and plan](docs/superpowers/) explain how it is built, under its earlier name.

Copying is done by [rclone](https://rclone.org), a separate MIT-licensed project.

## License

[Apache License 2.0](LICENSE). See [NOTICE](NOTICE) for attribution. Contributions are welcome under the [DCO](CONTRIBUTING.md#sign-your-work-dco).

<p align="center"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/maker-mark-on-dark.svg"><img src="docs/assets/maker-mark-on-light.svg" width="20" height="20" alt="" align="top"></picture> Made by Eric Dean</p>
