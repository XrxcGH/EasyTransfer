<img src="src/renderer/brand/icon-48.svg" width="48" height="48" alt="">

# OverEasy

A Windows and Mac app that copies files and folders out of Google Drive, Dropbox, and IONOS HiDrive. Folder structure stays the same, and Google Docs, Sheets, and Slides are saved as Office files and PDFs.

## Get the app

Download it for Windows or Mac from [Releases](https://github.com/XrxcGH/OverEasy/releases/latest), then open it and sign in to your account. There is nothing else to set up. The [install guide](docs/guides/install.md) explains the warnings you may see.

## Principles

- Nothing at the source is changed, renamed, or deleted.
- Nothing at the destination is overwritten.
- Every item is either copied or listed with a reason.
- No tracking. Files pass only between the service and your computer.

## Guides

- [Install OverEasy](docs/guides/install.md)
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

If you build the app yourself, connecting to Google Drive or Dropbox needs your own app registration: see [App registrations](docs/guides/app-registration.md). The [design and plan](docs/superpowers/) explain how it is built, under its earlier name.

Copying is done by [rclone](https://rclone.org), a separate MIT-licensed project.

## License

[Apache License 2.0](LICENSE). See [NOTICE](NOTICE) for attribution. Contributions are welcome under the [DCO](CONTRIBUTING.md#sign-your-work-dco).

<p align="center"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/maker-mark-on-dark.svg"><img src="docs/assets/maker-mark-on-light.svg" width="20" height="20" alt="" align="top"></picture> Made by Eric Dean</p>
